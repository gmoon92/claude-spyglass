/**
 * features/update/update-model.ts — 업데이트 흐름의 화면 판정(순수). update-flow-plan 4·5절.
 *
 * 책임:
 *  - 서버 /api/version 의 update 묶음(@spyglass/types UpdateInfo)을 받는다. 묶음이 없는 옛 서버는 옛 필드로 같은 모양을 만든다.
 *  - 데스크톱 앱 안이면 앱 다리 값이 서버 값보다 우선한다(같은 UpdateInfo 모양, 옛 {available,version,installing} 도 받는다).
 *  - 배지는 업데이트 상태 둘(update·updating)과 업데이트 아닌 상태(latest·check-failed·loading)만 쓴다 —
 *    "설치됨 · 재시작 필요" 같은 중간 상태는 'update' 하나로 보인다.
 *  - 확인 창 주 버튼, 자동으로 한 번 열지, 완료 띠를 보일지를 정한다.
 *
 * 의존성: @spyglass/types(UpdateInfo 계약). 호출 흐름: use-update-flow · update-notice → 이 모듈.
 */
import type { UpdateInfo } from '@spyglass/types';

export type { UpdateInfo };

/** 버전 태그 정규화 — ' v1.2.3 '·'V1.2.3' → '1.2.3'. */
export function normalizeTag(s: unknown): string {
  if (typeof s !== 'string') return '';
  return s.trim().replace(/^[vV]/, '');
}

/** 표시용 태그 — 'v' 접두. 값이 없으면 ''. */
export function showTag(s: unknown): string {
  const n = normalizeTag(s);
  return n ? `v${n}` : '';
}

export function sameVersion(a: unknown, b: unknown): boolean {
  const x = normalizeTag(a);
  return Boolean(x) && x === normalizeTag(b);
}

/** 화면이 읽는 /api/version 응답(필요한 필드만, 모두 옵셔널 — 옛 서버 호환). */
export interface VersionPayloadLike {
  currentVersion?: string;
  runningVersion?: string;
  restartRequired?: boolean;
  latestTag?: string;
  updateAvailable?: boolean;
  updateChannel?: string;
  update?: unknown;
}

/** brew 채널 옛 서버 폴백의 한 줄 명령(업데이트 + 다시 시작). */
export const BREW_UPDATE_COMMAND = 'brew upgrade spyglass && brew services restart spyglass';

function emptyInfo(current: string): UpdateInfo {
  return {
    state: 'none', version: null, current, action: null, command: null, downloadUrl: null, pending: null,
    blocked: null, activeSessions: 0, phase: null, failure: null, done: null, releaseUrl: null,
  };
}

const STATES = new Set(['none', 'available', 'installing', 'failed']);

/** 서버 묶음 검사 — state 가 계약 값이면 받아들이고 빠진 필드는 null 로 채운다. */
function fromContract(raw: unknown, current: string): UpdateInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Partial<UpdateInfo>;
  if (typeof u.state !== 'string' || !STATES.has(u.state)) return null;
  return { ...emptyInfo(current), ...u, current: typeof u.current === 'string' && u.current ? u.current : current } as UpdateInfo;
}

/**
 * /api/version → UpdateInfo. update 묶음이 있으면 그대로, 없으면(옛 서버) 옛 필드로 판정:
 *   새 버전 있음 → available(git: install-restart, brew: command, packaged: app) / 설치됨·실행 중 다름 → available(restart).
 */
export function resolveUpdateInfo(p: VersionPayloadLike | null | undefined): UpdateInfo {
  const current = showTag(p?.runningVersion ?? p?.currentVersion ?? '');
  const contract = fromContract(p?.update, current);
  if (contract) return contract;
  const info = emptyInfo(current);
  if (!p) return info;
  if (p.updateAvailable && p.latestTag && !sameVersion(p.currentVersion, p.latestTag)) {
    const channel = p.updateChannel ?? 'git';
    return {
      ...info,
      state: 'available',
      version: showTag(p.latestTag),
      action: channel === 'brew' ? 'command' : channel === 'packaged' ? 'app' : 'install-restart',
      command: channel === 'brew' ? BREW_UPDATE_COMMAND : null,
    };
  }
  if (p.restartRequired && p.currentVersion) {
    return { ...info, state: 'available', version: showTag(p.currentVersion), action: 'restart', pending: 'installed' };
  }
  return info;
}

/**
 * 데스크톱 앱 다리 값 우선. 새 모양(state 가 있음)은 그대로, 옛 모양({available, version, installing})은
 * installing → installing(install 단계), available → available(app).
 */
export function mergeDesktop(server: UpdateInfo, desktop: unknown): UpdateInfo {
  if (!desktop || typeof desktop !== 'object') return server;
  const contract = fromContract(desktop, server.current);
  // 끝난 것은 다시 뜬 서버만 안다. 앱은 늘 비워 보낸다.
  if (contract) return { ...contract, done: contract.done ?? server.done };
  const d = desktop as { available?: unknown; version?: unknown; installing?: unknown };
  const version = typeof d.version === 'string' ? showTag(d.version) : server.version;
  if (d.installing === true) return { ...server, state: 'installing', version, action: 'app', phase: 'install', failure: null };
  if (d.available === true) return { ...server, state: 'available', version, action: 'app', failure: null };
  return server;
}

export type BadgeKind = 'update' | 'updating' | 'latest' | 'check-failed' | 'loading';

/**
 * 배지 — 업데이트가 있으면(available·failed) 'update', 진행 중이면 'updating'.
 * 그 밖에는 확인 상태로 latest / check-failed / loading. failed 도 'update' — 실패는 창 안에서만 말한다.
 */
export function resolveBadge(info: UpdateInfo, checkStatus?: string, hasVersion = Boolean(info.current)): BadgeKind {
  if (info.state === 'installing') return 'updating';
  if (info.state === 'available' || info.state === 'failed') return 'update';
  if (checkStatus === 'failed') return 'check-failed';
  if (checkStatus === 'pending' || !hasVersion) return 'loading';
  return 'latest';
}

/**
 * 확인 창 주 버튼:
 *   update   — 서버가 한다(POST /api/update): install-restart·restart
 *   app      — 앱 다리 apply(): action app 이고 앱 안
 *   copy     — 명령 복사: action command, 또는 app 인데 브라우저(command 가 있을 때)
 *   download — 다운로드 페이지 열기
 *   none     — 할 수 있는 것이 없음(브라우저에서 app 인데 명령도 없음)
 */
export type PrimaryKind = 'update' | 'app' | 'copy' | 'download' | 'none';

export function primaryKind(info: UpdateInfo, inApp: boolean): PrimaryKind {
  switch (info.action) {
    case 'install-restart':
    case 'restart':
      return 'update';
    case 'app':
      return inApp ? 'app' : info.command ? 'copy' : 'none';
    case 'command':
      return info.command ? 'copy' : 'none';
    case 'download':
      return info.downloadUrl ? 'download' : 'none';
    default:
      return 'none';
  }
}

/** 처음 발견한 버전이면 확인 창을 한 번 자동으로 연다(결정 1: 버전마다 한 번). prompt 기록을 아직 못 읽었으면(undefined) 열지 않는다. */
export function shouldAutoOpen(info: UpdateInfo, promptedVersion: string | null | undefined): boolean {
  if (promptedVersion === undefined) return false;
  return info.state === 'available' && Boolean(info.version) && !sameVersion(info.version, promptedVersion);
}

/** 완료 띠 — 서버 done(24시간) 이 있고 그 버전 띠를 아직 닫지 않았으면. 기록을 못 읽었으면(undefined) 보이지 않는다. */
export function doneToShow(info: UpdateInfo, doneSeenVersion: string | null | undefined): UpdateInfo['done'] {
  if (doneSeenVersion === undefined || !info.done) return null;
  return sameVersion(info.done.to, doneSeenVersion) ? null : info.done;
}

/** 진행 단계 목록 — 이미 설치된 경우(pending)는 다시 시작만. */
export function progressSteps(info: UpdateInfo): Array<'download' | 'install' | 'restart'> {
  return info.pending ? ['restart'] : ['download', 'install', 'restart'];
}
