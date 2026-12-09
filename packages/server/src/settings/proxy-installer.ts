/**
 * settings/proxy-installer.ts — 사용자 셸 프로필에 claude() 프록시 함수 자동 설치
 *
 * 책임 (Single Responsibility):
 *   `~/.zshrc`, `~/.bashrc`, `~/.config/fish/config.fish` 같은 *사용자 셸 프로필* 에 spyglass
 *   프록시 함수를 *idempotent* 하게 주입/복원/제거. 사용자가 터미널을 열어 직접 편집하는
 *   마찰을 0 으로 줄이는 게 목표.
 *
 *   사용자 코드 영역과 충돌하지 않도록 *마커 페어* 로 spyglass 블록만 격리:
 *
 *     # >>> spyglass proxy >>>
 *     claude() { ... }
 *     # <<< spyglass proxy <<<
 *
 *   *멱등성*: 마커 페어가 존재하면 *교체*, 없으면 파일 끝에 *append*.
 *   *안전성*: 한쪽 마커만 손상된 비정상 상태는 *throw* — 자동 복구 시도 시 사용자 코드를
 *   덮어쓸 위험이 있어 거부가 더 안전.
 *
 *   파일 IO 는 `file-edit-toolkit.ts` (backupFile + writeAtomic) 위임 — SSoT.
 *
 * 의존성:
 *   - file-edit-toolkit (백업/원자쓰기/복원 SSoT)
 *   - node:fs/promises (readFile, stat)
 *   - node:os (homedir) — process.env.HOME 폴백 우선
 *
 * 호출 흐름:
 *   routes/settings.ts::handleProxyInstall  → installProxyHook({shell?, port})
 *     → 1) detectShellProfile(shell) — SHELL env / 홈 디렉토리 탐색
 *     → 2) readFile(profile) — 없으면 빈 문자열
 *     → 3) replaceOrAppendMarkerBlock(content, snippet)
 *     → 4) 바뀌는 것이 없으면 여기서 끝(쓰기·백업 없음)
 *     → 5) backupFile(profile) → writeAtomic(profile, next) — 백업은 지우지 않는다(설정 화면 [프록시 설치 되돌리기])
 *     → 6) pruneBackups(profile) — 종류별 최근 5개만 (backup-history.ts)
 *
 *   routes/settings.ts::handleProxyPreview  → previewProxyInstall({shell?, port}) — 바뀌는 줄·지문(파일은 그대로)
 *   routes/settings.ts::handleProxyUndo     → proxyUndoPoint(shell?) — 되돌릴 설치가 있으면 그 백업
 *
 *   routes/settings.ts::handleProxyRestore → restoreProxyHook(backupPath?, shell?)
 *     → 옵션 A: backupPath 가 있으면 file-edit-toolkit::restoreFromBackup
 *     → 옵션 B: 없으면 *마커 블록만 삭제* (단순 uninstall)
 *
 * 디자인 결정 (Gemini 리뷰 §3.1, §3.4):
 *   - 마커 페어가 *깨진* (한쪽만 존재) 상태는 *throw* — append/덮어쓰기 모두 위험.
 *   - 셸 탐지 우선순위: 명시 인자 → SHELL env → ~/.zshrc 존재 → ~/.bashrc 존재 → default zsh.
 *   - Fish 셸은 함수 문법이 다르므로 (`function ... end`) 별도 분기.
 *   - 모든 IO 는 file-edit-toolkit 위임 — 백업 + atomic 불변식 무료로 획득.
 */

import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  backupFile,
  writeAtomic,
  restoreFromBackup as toolkitRestoreFromBackup,
} from './file-edit-toolkit';
import { fileFingerprint, findUndoPoint, isBackupOf, pruneBackups, type UndoPoint } from './backup-history';

// =============================================================================
// 타입 / 상수
// =============================================================================

export type ShellKind = 'zsh' | 'bash' | 'fish';
export type ShellSelector = ShellKind | 'auto';

/** 마커 페어 — *반드시* 고정 문자열. 변경 시 기존 사용자의 마커 블록을 *찾지 못해* append. */
export const MARKER_OPEN = '# >>> spyglass proxy >>>';
export const MARKER_CLOSE = '# <<< spyglass proxy <<<';

// =============================================================================
// 셸 프로필 탐지
// =============================================================================

/**
 * 사용자의 1차 셸 프로필 절대 경로 반환.
 *
 *   탐지 우선순위:
 *     1) 명시 인자 (shell !== 'auto')
 *     2) process.env.SHELL basename ('zsh'|'bash'|'fish')
 *     3) ~/.zshrc 존재 여부
 *     4) ~/.bashrc 존재 여부
 *     5) default zsh — macOS 기본
 *
 *   각 셸의 정식 위치:
 *     zsh  → `~/.zshrc`
 *     bash → `~/.bashrc`  (macOS 는 `.bash_profile` 도 흔하지만 본 PR 범위에선 `.bashrc` 만)
 *     fish → `~/.config/fish/config.fish`
 *
 *   파일이 *없어도* 경로는 반환 — 호출 측이 append/write 로 처리.
 */
export async function detectShellProfile(
  shell: ShellSelector = 'auto',
): Promise<{ shell: ShellKind; profilePath: string; existed: boolean }> {
  const home = process.env.HOME || homedir();

  // 1) 명시 인자.
  if (shell === 'zsh' || shell === 'bash' || shell === 'fish') {
    const profilePath = profilePathFor(shell, home);
    return { shell, profilePath, existed: await fileExists(profilePath) };
  }

  // 2) SHELL env basename.
  const sh = (process.env.SHELL || '').split('/').pop()?.toLowerCase() ?? '';
  if (sh === 'zsh' || sh === 'bash' || sh === 'fish') {
    const profilePath = profilePathFor(sh as ShellKind, home);
    return { shell: sh as ShellKind, profilePath, existed: await fileExists(profilePath) };
  }

  // 3-4) 파일 존재 확인.
  const zshrc = join(home, '.zshrc');
  if (await fileExists(zshrc)) return { shell: 'zsh', profilePath: zshrc, existed: true };
  const bashrc = join(home, '.bashrc');
  if (await fileExists(bashrc)) return { shell: 'bash', profilePath: bashrc, existed: true };

  // 5) default — zsh.
  return { shell: 'zsh', profilePath: zshrc, existed: false };
}

function profilePathFor(shell: ShellKind, home: string): string {
  if (shell === 'fish') return join(home, '.config', 'fish', 'config.fish');
  if (shell === 'bash') return join(home, '.bashrc');
  return join(home, '.zshrc');
}

async function fileExists(p: string): Promise<boolean> {
  try {
    const st = await stat(p);
    return st.isFile();
  } catch {
    return false;
  }
}

// =============================================================================
// 스니펫 생성 — 셸별 문법
// =============================================================================

/**
 * `claude()` 조건부 프록시 함수의 *본문* (마커 제외) 을 셸 종류별로 생성.
 *
 *   조건부 로직: spyglass 가 LISTEN 중일 때만 ANTHROPIC_BASE_URL 주입 — 서버 다운 시 자동
 *   원 Anthropic API 로 폴백. 사용자가 spyglass 끄면 claude 가 영향 받지 않음.
 *
 *   포트는 숫자로 박지 않고 실행할 때 읽는다 — 서버가 listen 직후 쓰는 실행 정보
 *   `${SPYGLASS_HOME:-~/.spyglass}/run/server.json`(runtime/runtime-info.ts)의 port >
 *   환경변수 SPYGLASS_SERVER_PORT > SPYGLASS_PORT > `fallbackPort`(스니펫을 만든 서버의 포트).
 *   JSON 은 jq 없이 sed 한 줄로 port 숫자만 뽑는다(셸은 application.yml 을 읽지 않는다).
 *   포트를 바꿔도 셸 프로필을 다시 고칠 필요가 없다.
 */
export function buildProxySnippet(shell: ShellKind, fallbackPort: number): string {
  if (shell === 'fish') {
    return `function claude
  set -l home $SPYGLASS_HOME
  test -z "$home"; and set home $HOME/.spyglass
  set -l p (sed -n ${RUN_PORT_SED} $home/run/server.json 2>/dev/null | head -1)
  test -z "$p"; and set p $SPYGLASS_SERVER_PORT
  test -z "$p"; and set p $SPYGLASS_PORT
  test -z "$p"; and set p ${fallbackPort}
  if curl -fsS http://localhost:$p/health > /dev/null 2>&1
    ANTHROPIC_BASE_URL=http://localhost:$p command claude $argv
  else
    command claude $argv
  end
end`;
  }
  // bash / zsh.
  return `claude() {
  local _p
  _p="$(sed -n ${RUN_PORT_SED} "\${SPYGLASS_HOME:-$HOME/.spyglass}/run/server.json" 2>/dev/null | head -1)"
  _p="\${_p:-\${SPYGLASS_SERVER_PORT:-\${SPYGLASS_PORT:-${fallbackPort}}}}"
  if curl -fsS "http://localhost:\${_p}/health" > /dev/null 2>&1; then
    ANTHROPIC_BASE_URL="http://localhost:\${_p}" command claude "$@"
  else
    command claude "$@"
  fi
}`;
}

/** run/server.json 한 줄 JSON 에서 port 숫자만 뽑는 sed 식(작은따옴표 포함) — bash/zsh/fish 공용. */
const RUN_PORT_SED = `'s/.*"port"[[:space:]]*:[[:space:]]*\\([0-9][0-9]*\\).*/\\1/p'`;

/** 마커 페어로 감싼 *완전한 블록* 반환. install 시 파일에 주입되는 텍스트. */
export function buildMarkerBlock(shell: ShellKind, port: number): string {
  const snippet = buildProxySnippet(shell, port);
  return `${MARKER_OPEN}\n${snippet}\n${MARKER_CLOSE}`;
}

// =============================================================================
// 멱등 교체 — 마커 페어 기반
// =============================================================================

/**
 * 셸 프로필 본문 안에서 마커 페어를 찾아 *교체* 하거나, 없으면 *append*.
 *
 *   - 양쪽 마커 모두 있음 → 두 마커 *사이* 내용을 새 블록으로 교체. 마커 페어 자체도
 *     새 블록의 것으로 갱신 (사용자가 마커 줄에 손댄 경우 자동 정상화).
 *   - 양쪽 마커 모두 없음 → 파일 끝에 *개행 정규화 후 append*. 마지막 줄에 개행 없을 수도
 *     있어 항상 `\n` prefix 안전 추가.
 *   - *한쪽 마커만 손상* → throw. spyglass 가 사용자 코드 영역을 잘못 덮어쓸 위험 차단.
 *
 *   반환: { content, action } — action 은 'replaced' | 'appended'.
 */
export function replaceOrAppendMarkerBlock(
  current: string,
  newBlock: string,
): { content: string; action: 'replaced' | 'appended' } {
  const hasOpen = current.includes(MARKER_OPEN);
  const hasClose = current.includes(MARKER_CLOSE);

  // 한쪽만 있음 — 비정상 → 거부.
  if (hasOpen !== hasClose) {
    throw new Error(
      'Shell profile has a corrupted spyglass marker block (only one side present). ' +
        'Please fix or remove the stray marker manually before retrying.',
    );
  }

  // 양쪽 다 있음 — 두 마커 사이 (양쪽 마커 포함) 통째로 교체.
  if (hasOpen && hasClose) {
    const openIdx = current.indexOf(MARKER_OPEN);
    const closeIdx = current.indexOf(MARKER_CLOSE);
    // 동일 줄에 두 마커가 다 있는 비정상 케이스 (open 다음에 close) 도 거부.
    if (closeIdx < openIdx) {
      throw new Error(
        'Shell profile marker order is inverted (close before open). Please fix manually.',
      );
    }
    const closeEnd = closeIdx + MARKER_CLOSE.length;
    const before = current.slice(0, openIdx);
    const after = current.slice(closeEnd);
    return { content: `${before}${newBlock}${after}`, action: 'replaced' };
  }

  // 양쪽 다 없음 — append.
  const needsLeadingNewline = current.length > 0 && !current.endsWith('\n');
  const sep = needsLeadingNewline ? '\n\n' : current.length > 0 ? '\n' : '';
  return { content: `${current}${sep}${newBlock}\n`, action: 'appended' };
}

/**
 * 마커 블록 *제거만* — uninstall 흐름. 마커가 없으면 no-op (idempotent).
 *   한쪽만 손상된 비정상 상태는 동일하게 throw (사용자 의도 없는 자동 처리 차단).
 */
export function removeMarkerBlock(current: string): { content: string; removed: boolean } {
  const hasOpen = current.includes(MARKER_OPEN);
  const hasClose = current.includes(MARKER_CLOSE);
  if (hasOpen !== hasClose) {
    throw new Error('Shell profile has a corrupted spyglass marker block — fix manually.');
  }
  if (!hasOpen) return { content: current, removed: false };

  const openIdx = current.indexOf(MARKER_OPEN);
  const closeEnd = current.indexOf(MARKER_CLOSE) + MARKER_CLOSE.length;
  // 블록 직후 연속 개행 1개도 함께 제거 — append 시 우리가 추가한 trailing \n 보정.
  let after = current.slice(closeEnd);
  if (after.startsWith('\n')) after = after.slice(1);
  // 블록 직전 연속 개행 1개도 정리 — append 시 우리가 추가한 leading \n\n 중 하나.
  let before = current.slice(0, openIdx);
  if (before.endsWith('\n\n')) before = before.slice(0, -1);
  return { content: `${before}${after}`, removed: true };
}

// =============================================================================
// 고수준 — install / restore / uninstall 진입점
// =============================================================================

/**
 * 현재 셸 프로필의 spyglass 프록시 설치 상태 확인.
 *
 *   - 양쪽 마커 모두 있음 → installed:true (정상 설치).
 *   - 한쪽만 있음 → installed:false + corrupted:true (사용자 안내 필요).
 *   - 둘 다 없음 → installed:false.
 *   - 파일 자체 없음 → installed:false + profileExisted:false.
 *
 *   읽기 전용 — *어떤 파일도 수정하지 않음*. 진단 카드의 통합 상태 배지 입력으로 사용.
 */
export async function checkProxyInstalled(
  shell: ShellSelector = 'auto',
): Promise<{
  shell: ShellKind;
  profilePath: string;
  profileExisted: boolean;
  installed: boolean;
  corrupted: boolean;
  hasMarkerOpen: boolean;
  hasMarkerClose: boolean;
}> {
  const { shell: detected, profilePath, existed } = await detectShellProfile(shell);
  if (!existed) {
    return {
      shell: detected,
      profilePath,
      profileExisted: false,
      installed: false,
      corrupted: false,
      hasMarkerOpen: false,
      hasMarkerClose: false,
    };
  }
  let text = '';
  try {
    text = await readFile(profilePath, 'utf-8');
  } catch {
    // 권한 등으로 읽기 실패 — installed:false 로 처리.
    return {
      shell: detected,
      profilePath,
      profileExisted: existed,
      installed: false,
      corrupted: false,
      hasMarkerOpen: false,
      hasMarkerClose: false,
    };
  }
  const hasOpen = text.includes(MARKER_OPEN);
  const hasClose = text.includes(MARKER_CLOSE);
  return {
    shell: detected,
    profilePath,
    profileExisted: existed,
    installed: hasOpen && hasClose,
    corrupted: hasOpen !== hasClose,
    hasMarkerOpen: hasOpen,
    hasMarkerClose: hasClose,
  };
}

export interface InstallResult {
  installedTo: string;
  shell: ShellKind;
  /** 설치 전 백업 — 지우지 않고 남긴다(설정 화면 [프록시 설치 되돌리기]). 원본이 없었거나 바뀐 것이 없으면 null. */
  backupPath: string | null;
  action: 'replaced' | 'appended';
  nextAction: string;
  /** 마커 *밖* 에 중복 claude() 정의가 잔존하면 true — 사용자 직접 정리 안내(자동 삭제 X). */
  legacyUnmarked: boolean;
  /** 설치 후 구문 검증(`<shell> -n`) 통과 여부. 검증 도구가 없으면 'skipped'. */
  verify: 'ok' | 'failed' | 'skipped';
  /** 예전 응답과의 호환용 — 이제 백업을 지우지 않으므로 항상 false. 누적은 종류별 최근 5개로 막는다. */
  backupRemoved: boolean;
  /** 바꿀 것이 없어 셸 프로필을 쓰지 않았으면 true(백업도 만들지 않는다). */
  unchanged: boolean;
}

/** 미리보기 뒤 셸 프로필이 바뀌어 설치를 멈췄다 — 화면이 미리보기를 다시 받아야 한다. */
export class ProfileChangedError extends Error {
  constructor() {
    super('shell profile changed after the preview — preview again before installing');
    this.name = 'ProfileChangedError';
  }
}

/** 프록시 설치 미리보기 — 파일은 그대로 두고 바뀌는 줄만 계산한다. */
export interface ProxyPreview {
  shell: ShellKind;
  profilePath: string;
  /** 셸 프로필이 이미 있었는지(없으면 새로 만든다). */
  existed: boolean;
  /** appended: 파일 끝에 블록 추가, replaced: 기존 블록 교체, unchanged: 그대로. */
  action: 'appended' | 'replaced' | 'unchanged';
  /** 지워지는 줄(기존 블록에만 있던 줄). */
  removed: string[];
  /** 생기는 줄(새 블록에만 있는 줄). */
  added: string[];
  /** 마커 밖에 예전 claude() 함수가 남아 있음 — 설치해도 직접 지워야 한다. */
  legacyUnmarked: boolean;
  /** 바꿀 것이 없음. */
  noop: boolean;
  /** install 에 그대로 돌려준다 — 그 사이 파일이 바뀌면 설치하지 않는다. */
  fingerprint: string;
}

/**
 * 두 줄 목록의 차이 — 최장 공통 부분열(LCS)로 지워지는 줄·생기는 줄을 순서대로.
 *   블록은 수십 줄이라 O(n·m) 로 충분하다. `fi`·`}` 처럼 같은 줄이 여러 번 나와도 위치대로 비교한다.
 */
export function lineDiff(before: string[], after: string[]): { removed: string[]; added: string[] } {
  const n = before.length;
  const m = after.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = before[i] === after[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const removed: string[] = [];
  const added: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      removed.push(before[i++]);
    } else {
      added.push(after[j++]);
    }
  }
  while (i < n) removed.push(before[i++]);
  while (j < m) added.push(after[j++]);
  return { removed, added };
}

/** 본문에서 마커 블록(마커 줄 포함)만 줄 단위로. 없으면 빈 배열. */
function markerBlockLines(content: string): string[] {
  const openIdx = content.indexOf(MARKER_OPEN);
  const closeIdx = content.indexOf(MARKER_CLOSE);
  if (openIdx < 0 || closeIdx < openIdx) return [];
  return content.slice(openIdx, closeIdx + MARKER_CLOSE.length).split('\n');
}

/**
 * 셸 프로필 구문 검증 — `<shell> -n <file>` (no-execute, 부작용 없이 파싱만).
 *   - zsh/bash: `-n`. fish: `--no-execute`.
 *   - 셸 바이너리가 없으면 'skipped' (검증 불가 — 설치는 유효한 것으로 진행).
 *   - 종료코드 0 → 'ok', 그 외 → 'failed'.
 */
export async function validateShellSyntax(shell: ShellKind, profilePath: string): Promise<'ok' | 'failed' | 'skipped'> {
  const argv = shell === 'fish' ? ['fish', '--no-execute', profilePath] : [shell, '-n', profilePath];
  try {
    const proc = Bun.spawn(argv, { stdout: 'ignore', stderr: 'ignore' });
    const code = await proc.exited;
    return code === 0 ? 'ok' : 'failed';
  } catch {
    return 'skipped'; // 셸 미설치/spawn 실패 — 검증 생략.
  }
}

/**
 * 마커 밖 *중복 `claude()` 래퍼 정의* 매칭 — 진짜 중복 위험만 좁게 감지.
 *   - 매칭: `claude() {` (sh/zsh/bash) / `function claude` (fish) — 함수 *정의*.
 *   - 비매칭: `command claude "$@"` 같은 *호출*, 또는 사용자의 다른 함수(kimi()/cc() 등)가
 *     본문에서 `ANTHROPIC_BASE_URL=…localhost` 를 참조하는 *정당한* 설정.
 *   spyglass 마커 블록의 claude() 정의는 검사 전에 제거되므로, 남은 claude() 정의가 있으면
 *   곧 셸 로드 시 *둘 중 뒤에 선언된 것이 이김* → 중복/혼동. 그때만 경고한다.
 */
const STRAY_CLAUDE_FN_RE = /(?:^|\n)[ \t]*(?:function[ \t]+claude\b|claude[ \t]*\([ \t]*\)[ \t]*\{)/;

/**
 * 마커 블록을 제거한 *나머지* 에 또 다른 `claude()` 함수 정의가 있는지 검사.
 *   true 면 마커 밖에 *중복 claude() 래퍼* 가 있어 충돌 위험 — install 결과에 경고로 surface.
 *   ANTHROPIC_BASE_URL 단순 참조(다른 함수 본문)는 오탐하지 않는다. 순수함수(I/O 없음).
 */
export function hasStrayProxyOutsideMarkers(content: string): boolean {
  let outside = content;
  const openIdx = content.indexOf(MARKER_OPEN);
  const closeIdx = content.indexOf(MARKER_CLOSE);
  if (openIdx !== -1 && closeIdx !== -1 && closeIdx >= openIdx) {
    outside = content.slice(0, openIdx) + content.slice(closeIdx + MARKER_CLOSE.length);
  }
  return STRAY_CLAUDE_FN_RE.test(outside);
}

/**
 * 셸 프로필에 spyglass 프록시 블록을 idempotent 설치.
 *
 *   1) detectShellProfile(shell) — 자동/명시 분기.
 *   2) 현재 파일 읽기 (없으면 빈 문자열).
 *   3) replaceOrAppendMarkerBlock(content, marker block) — 마커 사이 in-place 치환(중복 없음).
 *   4) 마커 *밖* stray 프록시 시그니처 검사(legacyUnmarked) — 중복 위험 경고.
 *   5) backupFile (원본 있으면) + writeAtomic.
 *   6) 응답 — nextAction 문구로 *셸 재시작 또는 source* 안내.
 */
export async function installProxyHook(args: {
  shell?: ShellSelector;
  port: number;
  /** 미리보기 때 받은 지문. 다르면 쓰지 않고 ProfileChangedError. 없으면 검사하지 않는다(예전 호출 호환). */
  expectFingerprint?: string;
}): Promise<InstallResult> {
  const { shell: detectedShell, profilePath, existed } = await detectShellProfile(args.shell ?? 'auto');
  if (args.expectFingerprint !== undefined && args.expectFingerprint !== (await fileFingerprint(profilePath))) {
    throw new ProfileChangedError();
  }
  const current = existed ? await readFile(profilePath, 'utf-8') : '';

  // 마커 블록 idempotent 교체/추가.
  const block = buildMarkerBlock(detectedShell, args.port);
  const replaced = replaceOrAppendMarkerBlock(current, block);

  // 마커 밖 stray 프록시 함수 검사 — 최종 content 기준(마커 블록 제외하고 시그니처 잔존 시 중복).
  const legacyUnmarked = hasStrayProxyOutsideMarkers(replaced.content);
  const nextAction = `Open a new terminal or run: source ${profilePath}`;

  // 바꿀 것이 없으면 쓰지도 백업하지도 않는다 — 다시 설치를 눌러도 백업이 쌓이지 않는다.
  if (existed && replaced.content === current) {
    return {
      installedTo: profilePath, shell: detectedShell, backupPath: null, action: replaced.action,
      legacyUnmarked, verify: 'skipped', backupRemoved: false, unchanged: true, nextAction,
    };
  }

  // 백업 + atomic write.
  const backupPath = await backupFile(profilePath);
  await writeAtomic(profilePath, replaced.content);

  // 구문 검증(`<shell> -n`) — 실패하면 백업에서 복원한다. 백업은 어느 쪽이든 남긴다(되돌리기·진단).
  //   복원하면 지금 파일 = 백업이 되어 되돌리기 지점(findUndoPoint)은 저절로 없어진다.
  const verify = await validateShellSyntax(detectedShell, profilePath);
  if (verify === 'failed' && backupPath) {
    try {
      await toolkitRestoreFromBackup(backupPath, profilePath);
    } catch { /* 복원 실패는 흡수 — 백업 경로는 응답에 남아 수동 복원 가능 */ }
  }
  await pruneBackups(profilePath);

  return {
    installedTo: profilePath,
    shell: detectedShell,
    backupPath,
    action: replaced.action,
    legacyUnmarked,
    verify,
    backupRemoved: false,
    unchanged: false,
    nextAction,
  };
}

/**
 * 설치 미리보기 — 파일은 그대로. 마커가 한쪽만 있는 등 설치할 수 없는 상태면 설치와 같은 오류로 throw.
 *   지문을 먼저 읽는다 — 미리보기를 만드는 사이 파일이 바뀌면 설치 때 지문이 달라 멈춘다(안전한 쪽).
 */
export async function previewProxyInstall(args: { shell?: ShellSelector; port: number }): Promise<ProxyPreview> {
  const { shell, profilePath, existed } = await detectShellProfile(args.shell ?? 'auto');
  const fingerprint = await fileFingerprint(profilePath);
  const current = existed ? await readFile(profilePath, 'utf-8') : '';
  const block = buildMarkerBlock(shell, args.port);
  const next = replaceOrAppendMarkerBlock(current, block);
  const legacyUnmarked = hasStrayProxyOutsideMarkers(next.content);
  const noop = existed && next.content === current;
  const diff = noop ? { removed: [], added: [] } : lineDiff(markerBlockLines(current), block.split('\n'));
  return {
    shell,
    profilePath,
    existed,
    action: noop ? 'unchanged' : next.action,
    removed: diff.removed,
    added: diff.added,
    legacyUnmarked,
    noop,
    fingerprint,
  };
}

/** 설정 화면 [프록시 설치 되돌리기] 지점 — 감지한 셸 프로필의 가장 최근 설치 백업이 지금 파일과 다를 때만. */
export async function proxyUndoPoint(shell: ShellSelector = 'auto'): Promise<UndoPoint | null> {
  const { profilePath } = await detectShellProfile(shell);
  return findUndoPoint(profilePath);
}

/**
 * 셸 프로필 원복 — 두 모드.
 *
 *   - backupPath 가 주어지면 file-edit-toolkit::restoreFromBackup 으로 *백업 전체 복원*.
 *     경로 가드: 같은 폴더의 spyglass 백업 이름(`.spyglass-bak-YYYYMMDD-HHMMSS`, backup-history.isBackupOf)만 받는다.
 *     사용자가 직접 만든 `.zshrc.bak-<날짜>` 는 거부한다.
 *   - backupPath 가 없으면 *마커 블록만 제거* (단순 uninstall — 다른 사용자 코드는 보존).
 */
export async function restoreProxyHook(args: {
  backupPath?: string;
  shell?: ShellSelector;
}): Promise<{
  targetPath: string;
  mode: 'restore-backup' | 'uninstall-block';
  restoredFrom: string | null;
  preRestoreBackup: string | null;
  removedBlock: boolean;
}> {
  const { profilePath } = await detectShellProfile(args.shell ?? 'auto');

  if (args.backupPath) {
    // 백업 복원 — toolkit 위임. 경로 가드: 같은 폴더에 spyglass 가 만든 백업만.
    if (!isBackupOf(profilePath, args.backupPath)) {
      throw new Error('backupPath must be a spyglass backup of the detected shell profile (.spyglass-bak-)');
    }
    const r = await toolkitRestoreFromBackup(args.backupPath, profilePath);
    return {
      targetPath: profilePath,
      mode: 'restore-backup',
      restoredFrom: r.restoredFrom,
      preRestoreBackup: r.preRestoreBackup,
      removedBlock: false,
    };
  }

  // 마커 블록만 제거.
  const current = await readFile(profilePath, 'utf-8').catch(() => '');
  const { content, removed } = removeMarkerBlock(current);
  if (!removed) {
    return {
      targetPath: profilePath,
      mode: 'uninstall-block',
      restoredFrom: null,
      preRestoreBackup: null,
      removedBlock: false,
    };
  }
  // 변경 발생 — 백업 + atomic write.
  const pre = await backupFile(profilePath);
  await writeAtomic(profilePath, content);
  return {
    targetPath: profilePath,
    mode: 'uninstall-block',
    restoredFrom: null,
    preRestoreBackup: pre,
    removedBlock: true,
  };
}
