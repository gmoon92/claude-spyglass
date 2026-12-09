/**
 * update-retry.js — tap 이 아직 새 버전을 모를 때의 재시도·재시작 판정(순수, electron 무관).
 *
 * 책임:
 *   - createTapRetryGate: `brew upgrade` 가 아무것도 바꾸지 않은(tap 갱신 전) 버전을 TAP_RETRY_MS 동안만 건너뛴다.
 *     예전에는 영구 Set 이라 앱을 다시 켤 때까지 그 버전을 다시 시도하지 않았다(실측 ~23시간 정체).
 *   - classifyUpgrade: 업그레이드 결과 → installed / not-ready / failed. 재시작 루프 방지는 여기서 한다 —
 *     디스크의 앱 번들 버전이 실행 중 버전보다 높을 때만 installed(재시작). 그래서 재시도는 안전하다.
 *   - normalizeTag·compareSemver: 버전 비교(packages/web version-check 의 normalizeTag 와 같은 규칙).
 *
 * 의존성: 없음. 호출 흐름: auto-updater.js checkForUpdates → installViaBrew → gate·classifyUpgrade.
 */

/** tap 갱신을 기다리는 동안 다시 시도하는 간격. 주기 확인(15분)보다 길게 — brew 를 주기마다 돌리지 않는다. */
export const TAP_RETRY_MS = 30 * 60 * 1000;

/** 'v2.9.0', 'V 2.9.0 ', '2.9.0' → '2.9.0'. */
export function normalizeTag(s) {
  if (typeof s !== 'string') return '';
  return s.trim().replace(/^[vV]/, '');
}

/** '2.9.0' → [2, 9, 0]. pre-release 접미사는 무시. 형식이 안 맞으면 null. */
function parseSemver(s) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(normalizeTag(s));
  if (!m) return null;
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
}

/** @returns {-1 | 0 | 1 | null} -1 = a<b, 0 = 같음, 1 = a>b, null = 비교 불가. */
export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * tap 준비 안 됨 기록 — 버전별 표시 시각. 간격이 지나면 다시 시도한다.
 * @param {{ retryMs?: number, now?: () => number }} [opts]
 */
export function createTapRetryGate(opts = {}) {
  const retryMs = opts.retryMs ?? TAP_RETRY_MS;
  const now = opts.now ?? Date.now;
  const notReadyAt = new Map();
  return {
    /** 이 버전을 이번 확인에서 건너뛸까(최근 TAP_RETRY_MS 안에 준비 안 됨이었다). */
    shouldSkip(version) {
      const at = notReadyAt.get(version);
      if (at === undefined) return false;
      if (now() - at >= retryMs) {
        notReadyAt.delete(version);
        return false;
      }
      return true;
    },
    /** brew 가 이 버전을 아직 모른다 — 지금부터 retryMs 뒤 다시 시도. */
    markNotReady(version) {
      notReadyAt.set(version, now());
    },
  };
}

/**
 * 업그레이드 결과 판정.
 * @param {{ ok: boolean, runningVersion: string, diskVersion: string | null }} r
 * @returns {'installed' | 'not-ready' | 'failed'}
 */
export function classifyUpgrade({ ok, runningVersion, diskVersion }) {
  if (!ok) return 'failed';
  // brew 가 성공해도 tap 이 옛 버전이면 번들이 그대로다 — 이때 재시작하면 같은 확인을 반복하는 재시작 루프가 된다.
  return compareSemver(runningVersion, diskVersion ?? '') === -1 ? 'installed' : 'not-ready';
}

/**
 * tap 이 최신 릴리스를 아는가 — tap 이 아는 버전(brew outdated current_version)이 최신 이상이면 준비됨.
 * 릴리스는 tap 보다 먼저 생기므로(scripts/update-tap.sh 가 뒤에 갱신) 준비 전에는 알리지 않는다.
 * @param {string | null} tapVersion
 * @param {string} latest
 */
export function isTapReady(tapVersion, latest) {
  if (!tapVersion) return false;
  const cmp = compareSemver(tapVersion, latest);
  return cmp !== null && cmp >= 0;
}
