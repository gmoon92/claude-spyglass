/**
 * update/decide.ts — 업데이트 판정 단일 출처: 입력(버전·채널·tap·실행 기록) → UpdateInfo(@spyglass/types update.ts).
 *
 * 왜 서버 한 곳인가: 웹 배지·설정 한 장·상태 한 줄·데스크톱 앱이 같은 말을 해야 한다(update-flow-plan 8절 1단계).
 *   순수 함수라 M1~M7 을 단위 테스트로 고정한다(__tests__/decide.test.ts). 입력 모으기는 update/inputs.ts.
 *
 * 판정 순서:
 *   1) 실행 기록 — 진행 중이면 installing, 실패면 failed. 이미 목표 버전 이상으로 떠 있으면 끝난 것(done).
 *   2) 더 새 릴리스가 있고 설치할 수 있으면(tap 이 앎) → available · 끝까지(install-restart / 앱).
 *   3) 디스크가 실행 중보다 앞서면(M1~M4) → available · 다시 시작만(pending installed).
 *   4) 마이그레이션이 밀렸으면(M6) → available · 다시 시작만(pending migration).
 *   5) 아니면 none. 설치할 수 없는 새 릴리스(M7)는 blocked 로만 남긴다.
 */
import type { UpdateAction, UpdateInfo, UpdatePending } from '@spyglass/types';
import type { UpdateChannel } from '../runtime/install-layout';
import type { UpdateRunRecord } from './run-state';

/** 다시 시작을 시작한 뒤 새 버전이 뜰 때까지 기다리는 시간 — 넘으면 restart-timeout(기획 5-4). */
export const RESTART_TIMEOUT_MS = 90_000;
/** 내려받기·설치 단계가 이만큼 소식이 없으면 실행기가 죽은 것으로 본다(brew 내려받기는 수 분 걸릴 수 있다). */
export const STALE_RUN_MS = 15 * 60_000;
/** 완료 기록을 보여 주는 시간 — 다시 시작 뒤 첫 화면의 "업데이트했습니다" 띠 근거. */
export const DONE_VISIBLE_MS = 24 * 60 * 60_000;

const RELEASE_PAGE = 'https://github.com/gmoon92/claude-spyglass/releases/tag/';

export interface DecideInputs {
  channel: UpdateChannel;
  /** 이 서버 프로세스가 돌리는 버전. */
  running: string;
  /** 디스크에 설치된 버전 — git: package.json, brew: opt 링크의 keg, packaged: 실행 중과 같음(앱이 따로 안다). */
  installed: string;
  /** GitHub 최신 릴리스 태그(확인 전·실패면 마지막으로 알던 값 또는 null). */
  latestTag: string | null;
  /** brew·packaged: tap 이 아는 버전(Formula·Cask). 모르면(조회 전·실패) null — 막지 않는다. git 은 무시. */
  tapVersion: string | null;
  migrationLag: boolean;
  run: UpdateRunRecord | null;
  activeSessions: number;
  now: number;
}

/** 숫자·점만 남긴 정수 배열 — 'v4.16.2'·'4.16.2_1'(brew revision) 모두 [4,16,2]. */
function parts(v: string): number[] {
  return v.replace(/^v/, '').split(/[_+-]/)[0].split('.').map((x) => Number(x.replace(/\D/g, '')) || 0);
}
/** a < b 인가. */
export function isOlder(a: string, b: string): boolean {
  const av = parts(a), bv = parts(b);
  for (let i = 0; i < Math.max(av.length, bv.length); i++) {
    const x = av[i] ?? 0, y = bv[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}
function maxVersion(a: string, b: string): string {
  return isOlder(a, b) ? b : a;
}
/** 태그 모양 'v4.16.2'. */
export function asTag(v: string): string {
  return `v${parts(v).join('.')}`;
}

/** [지금 업데이트] 가 하는 일. */
function actionFor(channel: UpdateChannel, restartOnly: boolean): UpdateAction {
  if (channel === 'packaged') return 'app';
  return restartOnly ? 'restart' : 'install-restart';
}

/** 같은 일을 터미널에서 하는 한 줄 — 복사용. */
function commandFor(channel: UpdateChannel, restartOnly: boolean): string {
  if (channel === 'packaged') return 'brew upgrade --cask spyglass-app';
  if (channel === 'brew') return restartOnly ? 'brew services restart spyglass' : 'brew upgrade spyglass && brew services restart spyglass';
  // git: pull 할 것이 없으면 그대로 지나간다 — 다시 시작만 남은 경우에도 같은 명령이 맞다.
  return 'git pull --ff-only && bun install && bun run dev';
}

interface Offer {
  version: string;
  pending: UpdatePending | null;
}

export function decideUpdate(i: DecideInputs): UpdateInfo {
  const current = asTag(i.running);
  const base: UpdateInfo = {
    state: 'none',
    version: null,
    current,
    action: null,
    command: null,
    downloadUrl: null,
    pending: null,
    blocked: null,
    activeSessions: i.activeSessions,
    phase: null,
    failure: null,
    done: null,
    releaseUrl: null,
  };

  // ── 할 수 있는 업데이트 ────────────────────────────────────────────────
  const onDisk = maxVersion(i.running, i.installed);
  const latestNewer = i.latestTag !== null && isOlder(onDisk, i.latestTag);
  const tapReady = i.channel === 'git' || i.tapVersion === null || !isOlder(i.tapVersion, i.latestTag ?? '0');
  const blocked = latestNewer && !tapReady ? 'tap-not-ready' as const : null;
  let offer: Offer | null = null;
  if (latestNewer && tapReady) offer = { version: i.latestTag!, pending: null };
  else if (isOlder(i.running, i.installed)) offer = { version: i.installed, pending: 'installed' };
  else if (i.migrationLag) offer = { version: i.running, pending: 'migration' };

  const withOffer = (o: Offer): UpdateInfo => {
    const restartOnly = o.pending !== null;
    return {
      ...base,
      state: 'available',
      version: asTag(o.version),
      action: actionFor(i.channel, restartOnly),
      command: commandFor(i.channel, restartOnly),
      pending: o.pending,
      blocked,
      releaseUrl: o.pending === 'migration' ? null : RELEASE_PAGE + asTag(o.version),
    };
  };

  // ── 실행 기록 ─────────────────────────────────────────────────────────
  const r = i.run;
  if (r) {
    const reached = !isOlder(i.running, r.target);
    if (reached) {
      // 목표 버전으로 떠 있다 — 진행 중이었든 실패였든 끝난 것. 완료 띠는 24시간.
      // 같은 버전으로 다시 시작만 한 경우(git 에 받을 것이 없었음·마이그레이션)는 "업데이트했습니다" 가 아니다.
      if (r.phase !== 'failed' && isOlder(r.from, r.target) && i.now - r.updatedAt <= DONE_VISIBLE_MS) {
        base.done = { from: asTag(r.from), to: asTag(r.target), at: r.updatedAt };
      }
    } else if (r.phase === 'failed') {
      const o = offer ?? { version: r.target, pending: null };
      return { ...withOffer(o), state: 'failed', version: asTag(r.target), failure: r.failure ?? { reason: 'other', log: [] } };
    } else if (r.phase !== 'done') {
      const quiet = i.now - r.updatedAt;
      const timedOut = r.phase === 'restart' ? quiet > RESTART_TIMEOUT_MS : quiet > STALE_RUN_MS;
      const o = offer ?? { version: r.target, pending: null };
      if (timedOut) {
        const reason = r.phase === 'restart' ? 'restart-timeout' as const : 'other' as const;
        return { ...withOffer(o), state: 'failed', version: asTag(r.target), failure: { reason, log: [] } };
      }
      return { ...withOffer(o), state: 'installing', version: asTag(r.target), phase: r.phase };
    }
  }

  if (offer) return { ...withOffer(offer), done: base.done };
  return { ...base, blocked };
}
