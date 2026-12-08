/**
 * features/dashboard/version-check-logic.ts — 버전 체크 순수 로직 (P3-09)
 *
 * 원본: assets/js/version-check.js (auto-update-migration-hardening).
 *  - 배지/모달 DOM 제어·fetch·POST·localStorage 는 DOM-imperative(이식 범위 외 — 후속 라우터 계층).
 *  - 본 모듈은 "표시 판정"의 순수부만 추출: normalizeTag/isSameVersion/tSafe + 배지 상태 뷰모델.
 *    update-badge-fix ADR-001: 정규화 동일하면 표시 억제(무의미한 모달 방지) — 그 판정이 순수.
 *
 * @module features/dashboard/version-check-logic
 */

/** 버전 태그 정규화 — 표시·비교용 동일성 안전 판정. ' v1.2.3 '/'V1.2.3' → '1.2.3'. */
export function normalizeTag(s: unknown): string {
  if (typeof s !== 'string') return '';
  return s.trim().replace(/^[vV]/, '');
}

/** 현재/최신이 사실상 동일한가 — 정규화 후 비교 + 빈 문자열 매칭 제외(원본 isSameVersion). */
export function isSameVersion(currentVersion: unknown, latestTag: unknown): boolean {
  const c = normalizeTag(currentVersion);
  const l = normalizeTag(latestTag);
  return Boolean(c) && c === l;
}

/**
 * i18n 안전 번역 — 키가 그대로 반환(namespace 미로딩)되면 fallback 사용(원본 tSafe).
 * @param t window.I18n.t 와 동일 시그니처(테스트 주입).
 */
export function tSafe(
  t: ((key: string, params?: Record<string, unknown>) => string) | null | undefined,
  key: string,
  params: Record<string, unknown> | undefined,
  fallback: string,
): string {
  const translated = t?.(key, params) ?? '';
  return translated && translated !== key ? translated : fallback;
}

/**
 * 배지 상태.
 *  - available      : (git) 새 버전이 있음(클릭 → 업데이트 모달)
 *  - brew-available : (brew) 새 버전이 있음(클릭 → `brew upgrade spyglass` 복사)
 *  - auto-update    : (packaged 데스크톱 앱) 앱이 스스로 업데이트 — 버전만 표시, 버튼 없음
 *  - restart        : 설치된 버전이 실행 중 버전과 다름 — 서버를 다시 시작해야 적용
 *  - check-failed   : 최신 태그 확인 실패 — "최신" 이라고 단정할 수 없음
 *  - latest         : 확인 성공 + 최신
 *  - loading        : 정보 없음·확인 전
 */
export type BadgeState =
  | 'available'
  | 'brew-available'
  | 'auto-update'
  | 'restart'
  | 'check-failed'
  | 'latest'
  | 'loading';

/** 서버 /api/version 의 확인 상태(packages/server/src/version-checker.ts VersionCheckStatus 1:1). */
export type VersionCheckStatus = 'pending' | 'ok' | 'failed';

/**
 * 배지 표시 상태 결정(원본 applyBadgeState 진입 전 판정 + update-badge-fix ADR-001).
 *  - updateChannel 'packaged'          → 'auto-update' (데스크톱 앱이 brew 로 설치·재시작까지 맡는다)
 *  - updateAvailable && !isSameVersion → brew 면 'brew-available', 그 외 'available'
 *                                         (업데이트가 재시작까지 하므로 restart 보다 앞)
 *  - restartRequired                   → 'restart'
 *  - checkStatus 'failed'              → 'check-failed'
 *  - checkStatus 'pending'             → 'loading'
 *  - currentVersion 있음               → 'latest' (checkStatus 'ok', 또는 필드가 없는 옛 서버)
 *  - 그 외(정보 없음)                   → 'loading'
 */
export function resolveBadgeState(input: {
  currentVersion?: string;
  latestTag?: string;
  updateAvailable?: boolean;
  restartRequired?: boolean;
  checkStatus?: VersionCheckStatus;
  /** 서버 /api/version updateChannel — 'git'|'brew'|'packaged'. 없으면 git 으로 본다. */
  updateChannel?: string;
}): BadgeState {
  const { currentVersion, latestTag, updateAvailable, restartRequired, checkStatus, updateChannel } = input;
  if (updateChannel === 'packaged') return 'auto-update';
  if (updateAvailable && !isSameVersion(currentVersion, latestTag)) {
    return updateChannel === 'brew' ? 'brew-available' : 'available';
  }
  if (restartRequired) return 'restart';
  if (checkStatus === 'failed') return 'check-failed';
  if (checkStatus === 'pending') return 'loading';
  if (normalizeTag(currentVersion)) return 'latest';
  return 'loading';
}
