// features/dashboard/version-check-controller.ts — 버전 폴링 컨트롤러 (P4-09)
//
// 원본: version-check.js refreshBadge(:347-387) + setInterval(refreshBadge, 10min)(:595).
//   use-sse.ts createSSEController 선례 — fetch·interval 을 React 무의존 주입형 클로저로 추출한다.
//   순수 상태 결정은 features/update/update-model(resolveUpdateInfo·resolveBadge) 재사용(재구현 금지).
//
// 신규 계약(원본 대비):
//   - fetchVersion 주입 — /api/version 호출을 외부에서 주입(테스트 시 가짜 주입, 타이머/네트워크 무의존).
//   - onState/onCache/onShallow 콜백 — DOM-imperative 배지/모달/경고 토글을 호출처(React)가 결선.
//   - stop() 가드 — 언마운트 후 refresh/interval 통지 차단(원본 미보장 cleanup, use-sse stop 패턴 1:1).
//
// 레이어: features leaf(주입형, 무전역). useVersionCheck(React)가 이 컨트롤러를 effect 로 감싼다.

import type { UpdateInfo } from '@spyglass/types';
import { resolveBadge, resolveUpdateInfo, type BadgeKind } from '../update/update-model';

/** 서버 /api/version 의 확인 상태(packages/server/src/version-checker.ts VersionCheckStatus 1:1). */
export type VersionCheckStatus = 'pending' | 'ok' | 'failed';

/** /api/version 응답 data 형태(version-check.js cache 1:1, 모두 옵셔널 — 트랙 A 미적용 호환). */
export interface VersionPayload {
  /** 디스크에 설치된 버전. */
  currentVersion?: string;
  /** 서버 프로세스가 실제로 돌리는 버전(기동 시점 고정). 옛 서버엔 없음. */
  runningVersion?: string;
  /** 설치 버전 ≠ 실행 중 버전 — 재시작해야 적용. */
  restartRequired?: boolean;
  /** 최신 태그 확인 상태. 옛 서버엔 없음. */
  checkStatus?: VersionCheckStatus;
  /** 마지막으로 확인에 성공한 시각(unix ms). */
  lastCheckedAt?: number | null;
  latestTag?: string;
  updateAvailable?: boolean;
  isShallowRepository?: boolean;
  updateChannel?: string;
  /** 서버가 최신 태그를 조회하는 중 — 이 응답 값은 조회 전 값이라 잠시 뒤 한 번 더 받는다. 옛 서버엔 없음. */
  checking?: boolean;
  /** 업데이트 흐름 묶음(@spyglass/types UpdateInfo). 옛 서버엔 없음 — update-model 이 옛 필드로 같은 모양을 만든다. */
  update?: unknown;
}

/**
 * fetchVersion 옵션 — recheck: 서버에 최신 태그 재확인을 요청.
 *   true : 화면을 열 때(서버 최소 간격 5분).
 *   'now': 사용자가 설정 화면 [다시 확인] 을 눌렀을 때(서버 최소 간격 30초).
 */
export interface FetchVersionOptions {
  recheck?: boolean | 'now';
}

/** 배지 뷰모델 — 상태 + 표시용 버전(컴포넌트 controlled props 로 전달). */
export interface VersionViewState {
  /** 배지 — 서버 값 기준. 앱 다리 값을 합친 최종 배지는 use-update-flow 가 다시 정한다. */
  badge: BadgeKind;
  /** 서버 판정 업데이트 묶음(앱 다리 합치기 전). */
  update?: UpdateInfo;
  checkStatus?: VersionCheckStatus;
  currentVersion?: string;
  runningVersion?: string;
  latestTag?: string;
  lastCheckedAt?: number | null;
}

export interface VersionCheckDeps {
  /** /api/version 호출 — 실패/비정상 응답은 null 반환(호출처 폴백). */
  fetchVersion: (opts?: FetchVersionOptions) => Promise<VersionPayload | null>;
  /** 배지 상태 통지(applyBadgeState 결선). */
  onState: (s: VersionViewState) => void;
  /** 응답 payload 보관 통지(원본 cache 결선) — 모달이 버전 비교에 사용. */
  onCache?: (c: VersionPayload) => void;
  /** shallow clone 표지 통지(applyShallowWarning 결선). */
  onShallow?: (isShallow: boolean) => void;
  /** 폴링 주기(ms) — 기본 10분(원본 :595). */
  intervalMs?: number;
}

export interface VersionCheckController {
  /** 1회 갱신 — fetchVersion → resolveUpdateInfo·resolveBadge → onState/onCache/onShallow. 받은 payload(없으면 null). stop 후 no-op. */
  refresh: () => Promise<VersionPayload | null>;
  /** 지금 다시 확인([다시 확인]) — 서버에 재확인을 요청하고, 조회가 끝날 때까지(최대 약 10초) 다시 받아 배지를 바꾼다. */
  recheckNow: () => Promise<void>;
  /** 폴링 시작 — 즉시 1회 + intervalMs 마다 refresh. */
  start: () => void;
  /** 정지 — interval clear + 이후 통지 차단(언마운트 cleanup). */
  stop: () => void;
}

const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;
/** 서버가 조회 중(checking)이라고 답했을 때 다시 받기까지의 대기 — HEAD 한 번이면 보통 1초 안에 끝난다. */
const RECHECK_FOLLOWUP_MS = 3000;
/** [다시 확인] 뒤 조회가 끝났는지 다시 받는 간격·횟수 — 사용자가 기다리는 중이라 짧게, 서버 조회 시간 상한(약 10초)까지. */
const RECHECK_NOW_POLL_MS = 1000;
const RECHECK_NOW_MAX_POLLS = 10;

/**
 * 버전 폴링 컨트롤러 — fetchVersion 결과를 배지/캐시/shallow 통지로 결선한다.
 * refreshBadge(:347-387) 의 분기를 1:1 보존:
 *   - 응답 null(서버가 다시 시작하는 중 등) → 마지막 화면 그대로(없으면 loading).
 *   - 정상 → resolveUpdateInfo(update 묶음, 옛 서버는 옛 필드) → resolveBadge + shallow 토글(git 만).
 */
export function createVersionCheckController(deps: VersionCheckDeps): VersionCheckController {
  const { fetchVersion, onState, onCache, onShallow, intervalMs = DEFAULT_INTERVAL_MS } = deps;

  let lastView: VersionViewState | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let followup: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  /**
   * @param opts.recheck 서버에 재확인 요청(화면을 열 때 1회). 응답이 checking 이면 RECHECK_FOLLOWUP_MS 뒤 한 번만
   *   더 받는다 — 다시 받는 조회는 recheck 없이라 반복되지 않는다.
   */
  async function refresh(opts?: FetchVersionOptions): Promise<VersionPayload | null> {
    if (stopped) return null;
    let payload: VersionPayload | null;
    try {
      payload = await fetchVersion(opts);
    } catch {
      payload = null;
    }
    if (stopped) return null;

    if (!payload) {
      // 받지 못함(서버가 다시 시작하는 중 등) — 마지막 화면을 그대로 둔다. "업데이트 중…" 이 "최신" 으로 바뀌지 않게.
      onState(lastView ?? { badge: 'loading' });
      return null;
    }

    onCache?.(payload);

    const update = resolveUpdateInfo(payload);
    lastView = {
      badge: resolveBadge(update, payload.checkStatus, Boolean(payload.runningVersion ?? payload.currentVersion)),
      update,
      checkStatus: payload.checkStatus,
      currentVersion: payload.currentVersion,
      runningVersion: payload.runningVersion,
      latestTag: payload.latestTag,
      lastCheckedAt: payload.lastCheckedAt,
    };
    onState(lastView);
    const isGit = !payload.updateChannel || payload.updateChannel === 'git';
    onShallow?.(isGit && Boolean(payload.isShallowRepository));

    // 화면을 열 때만 한 번 더 받는다 — [다시 확인](recheck 'now')은 recheckNow 가 끝날 때까지 직접 받는다.
    if (opts?.recheck === true && payload.checking && followup === null) {
      followup = setTimeout(() => { void refresh(); }, RECHECK_FOLLOWUP_MS);
    }
    return payload;
  }

  async function recheckNow(): Promise<void> {
    let payload = await refresh({ recheck: 'now' });
    for (let i = 0; payload?.checking && !stopped && i < RECHECK_NOW_MAX_POLLS; i++) {
      await new Promise((resolve) => setTimeout(resolve, RECHECK_NOW_POLL_MS));
      payload = await refresh();
    }
  }

  function start(): void {
    if (stopped) return;
    // 화면을 열 때(마운트) 한 번만 재확인 요청 — 주기 조회는 서버의 마지막 값을 읽기만 한다.
    void refresh({ recheck: true });
    timer = setInterval(() => { void refresh(); }, intervalMs);
  }

  function stop(): void {
    stopped = true;
    if (followup !== null) {
      clearTimeout(followup);
      followup = null;
    }
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { refresh, recheckNow, start, stop };
}
