/**
 * server-update.js — 앱이 붙은 brew services 서버를 새 버전으로: 서버에 맡기고(POST /api/update) 새 버전이 뜰 때까지 기다린다.
 *
 * 왜 서버에 맡기나: 4.17.0 서버는 brew 채널도 [지금 업데이트] 를 스스로 끝까지 한다(서버 routes/version.ts handlePostUpdate →
 *   update/brew-self-update.ts: brew upgrade + services restart). 진행·실패·다시 시작 시한(90초)도 서버가 /api/version 의
 *   update(계약 packages/types/src/update.ts)로 알린다. 앱이 같은 일을 brew 로 따로 하면 진행 상태가 둘로 갈린다.
 * 예비 경로: 서버 맞추기가 필요한 것은 붙은 서버가 옛 버전일 때다. 4.17.0 전 서버는 brew 채널 POST 를
 *   409 not_git_channel 로 거절한다 — 그때와 서버 주소를 모를 때만 앱이 brew 로 직접 한다(brewFallback).
 *
 * 책임: POST(확인을 받은 요청이라 ?confirm-active-sessions=1) → 2초 간격 GET /api/version →
 *       runningVersion 이 목표 이상이면 성공 / update.state 'failed' 면 그 이유·출력 / 시한을 넘으면 restart-timeout.
 *       서버가 내려간 동안(다시 시작)의 요청 실패는 기다린다.
 * 의존성: 전역 fetch(테스트는 fetchImpl), update-retry.js compareSemver.
 * 호출 흐름: auto-updater.js applyUpdate(plan.formula) → upgradeAttachedServer(serverOrigin, target, { onPhase, brewFallback })
 */

import { compareSemver } from './update-retry.js';

/** 상태를 다시 보는 간격 — 기획 5-4 "2초 간격으로 /api/version". */
const POLL_MS = 2000;
/** 전체 시한 — brew 내려받기는 수 분 걸릴 수 있다. 서버의 STALE_RUN_MS(update/decide.ts)와 같은 15분. 다시 시작 90초 시한은 서버가 판정한다. */
const TIMEOUT_MS = 15 * 60_000;
/** 요청 하나의 시간 제한. */
const REQUEST_TIMEOUT_MS = 3000;

/** @typedef {{ ok: true, via: 'server' | 'brew' } | { ok: false, via: 'server' | 'brew', reason: string, log: string[] }} ServerUpdateResult */

const tail = (output) => String(output ?? '').split('\n').filter((l) => l.trim() !== '').slice(-40);

/**
 * @param {string | null} origin 붙은 서버 origin
 * @param {string} target 목표 버전('v' 없음)
 * @param {{
 *   fetchImpl?: typeof fetch, onPhase?: (phase: string) => void,
 *   brewFallback?: () => Promise<{ ok: boolean, output: string }>,
 *   pollMs?: number, timeoutMs?: number, sleep?: (ms: number) => Promise<void>, now?: () => number,
 * }} [opts]
 * @returns {Promise<ServerUpdateResult>}
 */
export async function upgradeAttachedServer(origin, target, opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const viaBrew = async () => {
    const r = opts.brewFallback ? await opts.brewFallback() : { ok: false, output: 'brew fallback unavailable' };
    return r.ok ? { ok: true, via: 'brew' } : { ok: false, via: 'brew', reason: 'brew-failed', log: tail(r.output) };
  };
  if (!origin) return viaBrew();

  let status = 0;
  let body = null;
  try {
    const res = await fetchImpl(`${origin}/api/update?confirm-active-sessions=1`, { method: 'POST', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    status = res.status;
    body = await res.json().catch(() => null);
  } catch (err) {
    return { ok: false, via: 'server', reason: 'other', log: [`POST /api/update ${err?.message ?? err}`] };
  }
  if (status === 409 && body?.error === 'not_git_channel') return viaBrew(); // 4.17.0 전 서버
  if (status !== 202) {
    const f = body?.data?.update?.failure;
    return f ? { ok: false, via: 'server', reason: f.reason, log: f.log ?? [] }
      : { ok: false, via: 'server', reason: 'other', log: [`POST /api/update ${status} ${body?.error ?? ''}`.trim()] };
  }
  return waitForVersion(origin, target, { ...opts, fetchImpl });
}

/** 새 버전이 뜰 때까지 /api/version 을 본다. */
async function waitForVersion(origin, target, opts) {
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const pollMs = opts.pollMs ?? POLL_MS;
  const deadline = now() + (opts.timeoutMs ?? TIMEOUT_MS);
  while (now() < deadline) {
    try {
      const res = await opts.fetchImpl(`${origin}/api/version`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      const d = (await res.json())?.data ?? {};
      const running = typeof d.runningVersion === 'string' ? d.runningVersion : d.currentVersion;
      if (typeof running === 'string' && (compareSemver(running, target) ?? -1) >= 0) return { ok: true, via: 'server' };
      const u = d.update;
      if (u?.state === 'failed') return { ok: false, via: 'server', reason: u.failure?.reason ?? 'other', log: u.failure?.log ?? [] };
      if (u?.phase) opts.onPhase?.(u.phase);
    } catch { /* 다시 시작하는 동안 서버가 내려가 있다 — 계속 기다린다 */ }
    await sleep(pollMs);
  }
  return { ok: false, via: 'server', reason: 'restart-timeout', log: [] };
}
