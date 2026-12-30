/**
 * runtime/usage-snapshot.ts — 상태 줄이 남긴 구독 사용률을 읽어 프록시 관측과 합친다 (5.3.3)
 *
 * 왜 있나: 프록시를 거치지 않는 세션만 돌면 새 한도 헤더가 오지 않아 사용률이 옛 값에 멈춘다(실제 80%, 화면 38%).
 *   Claude Code 가 상태 줄에 넘기는 값은 헤더와 같고, claude-hud(display.externalUsageWritePath)가 그것을 파일로 쓴다.
 *
 * 입력: `~/.spyglass/usage-snapshot.json` = { updated_at, five_hour: { used_percentage, resets_at }, seven_day: { … } } (시각은 ISO).
 *   쓰는 쪽(claude-hud 설정)이 홈 기준 한 자리만 알므로 SPYGLASS_HOME 을 따르지 않는다. 없거나 읽을 수 없으면 프록시 값만 쓴다.
 *   서버를 켤 때 받은 경로만 읽는다 — 켜지 않은 곳(시험·CLI)은 읽지 않는다.
 *
 * 규칙:
 *   - 마지막에 쓴 값을 믿지 않는다. 쉬는 세션은 자기가 받은 옛 값을 새 updated_at 으로 다시 쓴다. 창 안에서 사용률은 줄지 않으므로
 *     같은 창(resets_at 차이 1분 안)이면 큰 값, resets_at 이 더 뒤면 새 창, 이미 지난 resets_at 은 버린다.
 *   - observed_at 은 그 값이 처음 보인 시각이다 — 같은 값을 다시 써도 새 관측으로 치지 않는다.
 *   - 프록시 값과도 같은 규칙으로 합친다. 상태 줄 값은 정수로 반올림돼 있어 0.5 까지는 같은 값으로 보고 프록시 쪽을 쓴다.
 *
 *   - 다 쓰는 시각(five_hour_full_at)은 프록시 값으로만 낸다. 5시간 창을 상태 줄 값으로 보이면 예고를 뺀다 — 서버를 켠 직후 옛 값에서
 *     지금 값으로 뛰면 속도를 잘못 재고, 두 출처의 값이 크게 다를 때가 있다.
 *
 * 한계: 파일에 계정 표시가 없다. 계정 둘을 번갈아 쓰면 리셋이 더 뒤인 쪽(같으면 큰 쪽) 값이 보인다.
 *   기억은 메모리에만 있다 — 서버를 다시 켠 직후 파일에 옛 값이 있으면 다음에 큰 값이 쓰일 때까지 그 값이 보인다.
 *
 * 의존성: @spyglass/storage UsageLimits. 메인 스레드에만 둔다(기억이 한 곳에 있어야 한다).
 * 호출 흐름: lifecycle(startUsageSnapshot, 30초마다) · api.ts(/api/usage/limits) · status/collect.ts → refreshUsageSnapshot → mergeUsageLimits
 */
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { USAGE_STALE_MS, type UsageLimits, type UsageLimitWindow } from '@spyglass/storage';

type WindowKey = 'five_hour' | 'seven_day';
export type UsageSource = 'statusline' | 'proxy';
interface Reading { used_percentage: number; resets_at: number }
interface SeenWindow extends Reading { observed_at: number }
export type SeenUsage = Record<WindowKey, SeenWindow | null>;
export type SourceReading = { observed_at: number } & Record<WindowKey, Reading | null>;
export type MergedUsageLimits = UsageLimits & {
  /** observed_at 을 준 출처. 관측이 없으면 null. */
  source: UsageSource | null;
  /** 출처마다의 값 — 리셋이 지난 창은 null, 값이 없는 출처는 null. */
  sources: Record<UsageSource, SourceReading | null>;
};

const SAME_WINDOW_MS = 60_000;
const ROUNDING = 0.5;
const NOTHING_SEEN: SeenUsage = { five_hour: null, seven_day: null };
const NO_PROXY: UsageLimits = {
  state: 'unknown', observed_at: null, stale: false, status: null, representative_claim: null,
  five_hour: null, seven_day: null, window_state: null, refilled_at: null, five_hour_full_at: null,
};

const sameWindow = (a: Reading, b: Reading): boolean => Math.abs(a.resets_at - b.resets_at) <= SAME_WINDOW_MS;

/** next 가 held 를 대신하는가 — 더 뒤의 창이거나, 같은 창에서 margin 을 넘게 크다. */
function supersedes(next: Reading, held: Reading, margin = 0): boolean {
  return sameWindow(next, held) ? next.used_percentage > held.used_percentage + margin : next.resets_at > held.resets_at;
}

/** 파일 한 번 읽은 것을 기억에 더한다. 모양이 틀리면 기억을 그대로 둔다. */
export function rememberSnapshot(seen: SeenUsage, text: string, now: number): SeenUsage {
  const raw = JSON.parse(text) as { updated_at?: string } & Partial<Record<WindowKey, { used_percentage?: unknown; resets_at?: string | null }>> | null;
  const observedAt = Math.min(Date.parse(raw?.updated_at ?? ''), now);
  if (Number.isNaN(observedAt)) return seen;
  const next = (key: WindowKey): SeenWindow | null => {
    const held = seen[key];
    const pct = raw?.[key]?.used_percentage;
    const resetsAt = Date.parse(raw?.[key]?.resets_at ?? '');
    if (typeof pct !== 'number' || !(resetsAt > now)) return held;
    const w = { used_percentage: pct, resets_at: resetsAt, observed_at: observedAt };
    return !held || supersedes(w, held) ? w : held;
  };
  return { five_hour: next('five_hour'), seven_day: next('seven_day') };
}

let file: { path: string; mtimeMs: number; seen: SeenUsage } | null = null;

/** 파일이 바뀌었으면 읽고, 지금까지 본 값을 준다. 던지지 않는다 — 읽지 못하면(없음·반쯤 쓰임) 다음에 다시 읽는다. */
export async function refreshUsageSnapshot(now: number = Date.now()): Promise<SeenUsage> {
  const mine = file;
  if (!mine) return NOTHING_SEEN;
  try {
    const { mtimeMs } = await stat(mine.path);
    if (mtimeMs !== mine.mtimeMs) {
      const text = await readFile(mine.path, 'utf8');
      mine.seen = rememberSnapshot(mine.seen, text, now);
      mine.mtimeMs = mtimeMs;
    }
  } catch {
    // 프록시 값만으로 답한다
  }
  return mine.seen;
}

const REFRESH_MS = 30_000;
let timer: ReturnType<typeof setInterval> | null = null;

/** 읽기 시작 — 화면이 닫혀 있는 동안 지나간 큰 값도 보게 30초마다 읽는다. */
export function startUsageSnapshot(path: string = join(homedir(), '.spyglass', 'usage-snapshot.json')): void {
  stopUsageSnapshot();
  file = { path, mtimeMs: -1, seen: NOTHING_SEEN };
  timer = setInterval(() => { void refreshUsageSnapshot(); }, REFRESH_MS);
  timer.unref?.();
}

export function stopUsageSnapshot(): void {
  if (timer) clearInterval(timer);
  timer = null;
  file = null;
}

/** 프록시 관측(storage getUsageLimits)과 상태 줄에서 본 값을 창마다 합친다. */
export function mergeUsageLimits(proxyLimits: UsageLimits | null, seen: SeenUsage, now: number): MergedUsageLimits {
  const proxy = proxyLimits ?? NO_PROXY;
  const live = (key: WindowKey): SeenWindow | null => (seen[key] && seen[key].resets_at > now ? seen[key] : null);
  const reading = (w: Reading | null): Reading | null => (w ? { used_percentage: w.used_percentage, resets_at: w.resets_at } : null);
  const seenAt = Math.max(seen.five_hour?.observed_at ?? 0, seen.seven_day?.observed_at ?? 0);
  const sources: MergedUsageLimits['sources'] = {
    statusline: live('five_hour') || live('seven_day')
      ? { observed_at: seenAt, five_hour: reading(live('five_hour')), seven_day: reading(live('seven_day')) } : null,
    proxy: proxy.state === 'ok'
      ? { observed_at: proxy.observed_at!, five_hour: reading(proxy.five_hour), seven_day: reading(proxy.seven_day) } : null,
  };
  if (!seen.five_hour && !seen.seven_day) return { ...proxy, source: sources.proxy ? 'proxy' : null, sources };

  let observedAt = 0;
  let source: UsageSource | null = null;
  const observe = (at: number, from: UsageSource): void => { if (at > observedAt) { observedAt = at; source = from; } };
  const pick = (key: WindowKey) => {
    const p = proxy[key];
    const s = live(key);
    if (s && (!p || supersedes(s, p, ROUNDING))) {
      observe(s.observed_at, 'statusline');
      // 상태 줄에는 판정(status)이 없다. 같은 창에서 이미 난 경고·막힘은 창이 끝날 때까지 맞고, allowed 는 지금도 그런지 모른다.
      const status = p && sameWindow(s, p) && p.status !== 'allowed' ? p.status : null;
      const window: UsageLimitWindow = { ...reading(s)!, status };
      return { window, state: 'ok' as const, refilledAt: null, fromProxy: false };
    }
    if (p) {
      observe(proxy.observed_at!, 'proxy');
      return { window: p, state: 'ok' as const, refilledAt: null, fromProxy: true };
    }
    // 남은 seen 은 리셋이 지난 창이다.
    const refilledAt = Math.max(seen[key]?.resets_at ?? 0, proxy.refilled_at?.[key] ?? 0) || null;
    return { window: null, state: refilledAt ? 'reset' as const : 'absent' as const, refilledAt, fromProxy: false };
  };
  const five = pick('five_hour');
  const week = pick('seven_day');
  if (!source) {
    if (proxy.observed_at) observe(proxy.observed_at, 'proxy');
    observe(seenAt, 'statusline');
  }
  return {
    ...proxy,
    state: 'ok',
    observed_at: observedAt,
    stale: now - observedAt > USAGE_STALE_MS,
    five_hour: five.window,
    seven_day: week.window,
    window_state: { five_hour: five.state, seven_day: week.state },
    refilled_at: { five_hour: five.refilledAt, seven_day: week.refilledAt },
    five_hour_full_at: five.fromProxy ? proxy.five_hour_full_at : null,
    source,
    sources,
  };
}
