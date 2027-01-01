/**
 * settings/claude-hooks.ts — `~/.claude/settings.json` 의 Hook 자동 병합 핵심
 *
 * 책임 (Single Responsibility):
 *   사용자의 `~/.claude/settings.json` 에 spyglass 의 hook 콜백을 *안전하게* 주입한다.
 *   사용자가 직접 jq 명령을 외우거나 텍스트 에디터로 병합할 필요 없이, 웹 대시보드 클릭
 *   한 번으로 끝나도록 한다.
 *
 *   본 모듈의 *불변식 (invariants)*:
 *     1) 변경 전 반드시 백업 파일을 생성 (덮어쓰지 않는 unique suffix)
 *     2) `env.SPYGLASS_DIR` 과 `hooks.*` 두 키 외에는 *절대 건드리지 않음*
 *     3) 쓰기 중 프로세스가 죽어도 원본이 깨지지 않도록 atomic rename
 *
 * 의존성:
 *   - node:fs (existsSync — 훅 파일 존재 확인)
 *   - node:fs/promises (writeFile, rename, copyFile, mkdir, stat)
 *   - node:path / node:os (경로, homedir, tmpdir 대신 같은 디렉토리 .tmp 사용)
 *
 * 훅 파일 경로(resolveHookPaths — 단일 출처):
 *   - git 판: 저장소 루트(runtime/install-layout sourceRoot — 서버 코드 위치 기준, cwd 와 무관) —
 *     hooks/spyglass-collect.sh, docs/examples/settings.hooks.full.json
 *   - brew·DMG 판: 패키징이 SPYGLASS_HOOKS_ROOT 를 주입(Formula·packages/desktop/src/main/server-process.js) —
 *     <ROOT>/spyglass-collect.sh, <ROOT>/settings.hooks.full.json. SPYGLASS_DIR = dirname(ROOT) 라서 프로필 명령
 *     `bash $SPYGLASS_DIR/hooks/spyglass-collect.sh` 를 고치지 않아도 동봉 스크립트를 가리킨다.
 *     SPYGLASS_HOOKS_ROOT 는 배포판 내부 주입 경로라 사용자 설정(config 레지스트리)이 아니다.
 *
 * 호출 흐름:
 *   routes/settings.ts::handleHooksApply
 *     → resolveHookPaths() — 훅 파일이 없으면 settings.json 을 건드리기 전에 실패
 *     → settings.json 이 있는데 JSON 객체가 아니면 쓰지 않고 SettingsUnreadableError(사용자가 직접 고친다 — doctor 와 같은 기준)
 *     → loadCurrentSettings() 또는 빈 객체로 시작(파일이 없을 때)
 *     → loadHookProfile(profile) → ${SPYGLASS_DIR} 치환
 *     → mergeSettings(current, profile, spyglassDir)
 *     → diffSummary(before, after)  ← UI 표시용
 *     → 바뀌는 것이 없으면 여기서 끝(쓰기·백업 없음)
 *     → backupSettings(currentPath)  ← spyglass-bak-YYYYMMDD-HHMMSS — 지우지 않는다(설정 화면 [되돌리기])
 *     → applySettings(merged) atomic
 *     → pruneSettingsBackups() — 종류별 최근 5개만 (hook-install.ts)
 *   미리보기·되돌리기 지점은 hook-install.ts(describeHookChanges·settingsFingerprint·findUndoPoint).
 *
 * 디자인 결정:
 *   - 백업 suffix 는 *초 단위* (HHMMSS) — 1초 안에 동일 적용을 두 번 호출해도 충돌 가능성 ↓.
 *     그래도 충돌하면 `-${random}` 추가 폴백.
 *   - atomic write: 같은 디렉토리에 `.tmp-<random>` 파일 작성 → fsync → rename. 다른 디렉토리
 *     (예: /tmp) 사용 X — cross-fs rename 은 atomic 보장 안 됨.
 *   - merge 정책: 프로필 이벤트마다 *spyglass 훅만* 바꾼다(mergeHookEvent). 같은 이벤트에 다른 도구가
 *     단 훅은 그대로 남는다 — 예전에는 이벤트 배열을 통째로 바꿔 다른 도구 훅이 지워졌다(ops#1).
 *     spyglass 훅은 command 에 SPYGLASS_HOOK_MARK 가 들어 있는 훅이다(hook-detect 와 같은 기준).
 *     env.SPYGLASS_DIR 만 주입.
 *   - 은퇴 이벤트(RETIRED_HOOK_EVENTS): 프로필에서 뺀 이벤트는 "프로필에 없는 event 보존" 규칙에 걸려 기존 설치본에
 *     남으므로, 그 이벤트의 spyglass 훅만 지운다(retireHookEvent). 다른 도구 훅은 남긴다.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { backupFile, writeAtomic, restoreFromBackup as toolkitRestoreFromBackup } from './file-edit-toolkit';
import { pruneSettingsBackups, settingsFingerprint } from './hook-install';
import { isBackupOf } from './backup-history';
import { sourceRoot } from '../runtime/install-layout';

// =============================================================================
// 경로 / 상수
// =============================================================================

/** spyglass 훅을 알아보는 표시 — command 에 이 글자가 있으면 spyglass 훅(hook-detect 와 같은 기준). */
export const SPYGLASS_HOOK_MARK = 'spyglass-collect.sh';

/**
 * spyglass 가 더는 훅을 걸지 않는 이벤트 — 설치·적용 때 남은 spyglass 훅을 지우고, 진단은 남아 있으면 문제로 본다.
 *   WorktreeCreate·WorktreeRemove: Claude Code 는 WorktreeCreate 훅이 있으면 기본 git 워크트리 생성 대신 그 훅을 부르고
 *   stdout 을 워크트리 경로로 읽는다(공식 문서 hooks — WorktreeCreate). 수집 훅은 경로를 내지 않아
 *   "hook succeeded but returned no worktree path" 로 Agent isolation·EnterWorktree·claude --worktree 가 모두 실패했다.
 */
export const RETIRED_HOOK_EVENTS: ReadonlyArray<string> = ['WorktreeCreate', 'WorktreeRemove'];

/** `~/.claude/settings.json` 절대 경로.
 *
 *   `process.env.HOME` 을 우선 사용 — 테스트가 HOME 을 임시 디렉토리로 redirect 할 수 있도록.
 *   환경 변수가 없으면 `os.homedir()` 폴백 (Windows USERPROFILE 케이스 등).
 *   *추가 환경변수 override (SPYGLASS_CLAUDE_HOME 같은)* 는 의도적으로 미지원 — 보안 우려.
 */
export function getSettingsPath(): string {
  const home = process.env.HOME || homedir();
  return join(home, '.claude', 'settings.json');
}

/** 훅 파일 위치 — 설치·진단이 같은 값을 쓴다(resolveHookPaths). */
export interface HookPaths {
  /** bundled: 배포판 동봉(SPYGLASS_HOOKS_ROOT), repo: git 저장소(install-layout sourceRoot). */
  source: 'bundled' | 'repo';
  /** settings.json env.SPYGLASS_DIR 로 기록할 값 — 훅 명령이 `$SPYGLASS_DIR/hooks/spyglass-collect.sh` 를 실행. */
  spyglassDir: string;
  /** 훅 명령이 실제로 실행할 수집 스크립트 경로(= spyglassDir/hooks/spyglass-collect.sh). */
  script: string;
  /** full 프로필 JSON 경로. */
  profile: string;
  /** 위 두 파일 중 없는 것 — 비어 있지 않으면 설치하지 않고 진단에 드러낸다. */
  missing: string[];
}

/**
 * 훅 스크립트·프로필 경로 결정(단일 출처).
 *   SPYGLASS_HOOKS_ROOT 가 있으면 동봉 경로, 없으면 git 저장소 루트(sourceRoot — 서버를 어느 폴더에서 띄웠든 같다).
 *   script 는 훅 명령이 실제로 부를 경로(spyglassDir/hooks/…)로 계산한다 — 동봉 폴더 이름이 hooks 라서
 *   <ROOT>/spyglass-collect.sh 와 같다. 이름이 다르면 명령이 가리키는 파일이 없어 missing 에 잡힌다.
 */
export function resolveHookPaths(): HookPaths {
  // 배포판 내부 주입 전용(Formula·데스크톱). 사용자 설정이 아니라 config 레지스트리에 두지 않는다.
  const root = (process.env.SPYGLASS_HOOKS_ROOT ?? '').trim();
  const bundled = root.length > 0;
  const spyglassDir = bundled ? dirname(root) : sourceRoot();
  const script = join(spyglassDir, 'hooks', 'spyglass-collect.sh');
  const profile = bundled ? join(root, 'settings.hooks.full.json') : join(spyglassDir, 'docs', 'examples', 'settings.hooks.full.json');
  const missing = [script, profile].filter((p) => !existsSync(p));
  return { source: bundled ? 'bundled' : 'repo', spyglassDir, script, profile, missing };
}

/** full 프로필 JSON 경로(resolveHookPaths().profile). full 단일 프로필 — minimal 은 제거됨. */
export function getProfilePath(_profile: HookProfileKind): string {
  return resolveHookPaths().profile;
}

/** hook 프로필 종류 — full 단일(선택 아님). 향후 확장 여지를 위해 타입은 유지. */
export type HookProfileKind = 'full';

// =============================================================================
// 타입
// =============================================================================

/** 사용자 settings + spyglass profile 의 임의 JSON. JsonValue 로 재귀 표현. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [k: string]: JsonValue };

export interface SettingsObject {
  [key: string]: JsonValue;
}

export interface DiffSummary {
  /** 새로 추가된 hook event 이름들. */
  applied: string[];
  /** 기존 hook event 중 프로필이 *덮어쓴* 항목들 (사용자가 직접 단 hook 도 포함될 수 있음). */
  modified: string[];
  /** 기존에는 있었지만 새 프로필엔 없는 event — 본 PR 정책상 *유지* (사용자 설정 보호). */
  preserved: string[];
  /** 은퇴 이벤트(RETIRED_HOOK_EVENTS) 중 spyglass 훅을 지운 event. 남은 훅이 없으면 이벤트 키도 지웠다. */
  retired: string[];
  /** env.SPYGLASS_DIR 이 새로 설정 / 변경 / 동일 한지. */
  spyglassDir: 'created' | 'changed' | 'unchanged';
  /** 변경 전/후 env.SPYGLASS_DIR 값. */
  spyglassDirBefore: string | null;
  spyglassDirAfter: string;
}

export interface ApplyResult {
  /** 백업본 절대 경로 — 지우지 않고 남긴다(설정 화면 [되돌리기]). 원본이 없었거나 바뀐 것이 없으면 null. */
  backupPath: string | null;
  /** 사용된 프로필. */
  profile: HookProfileKind;
  /** 변경 요약 — UI 가 사용자에게 표시. */
  diff: DiffSummary;
  /** 적용 후 settings.json 의 크기 (bytes). */
  finalSize: number;
  /** 적용 후 JSON 유효성 검증 통과 여부. */
  verify: 'ok' | 'failed';
  /** 예전 응답과의 호환용 — 이제 백업을 지우지 않으므로 항상 false. 누적은 종류별 최근 5개로 막는다. */
  backupRemoved: boolean;
  /** 바꿀 것이 없어 settings.json 을 쓰지 않았으면 true(백업도 만들지 않는다). */
  unchanged: boolean;
}

/** 미리보기 뒤 settings.json 이 바뀌어 적용을 멈췄다 — 화면이 미리보기를 다시 받아야 한다. */
export class SettingsChangedError extends Error {
  constructor() {
    super('settings.json changed after the preview — preview again before applying');
    this.name = 'SettingsChangedError';
  }
}

/**
 * settings.json 이 있는데 JSON 객체로 읽히지 않아 설치를 멈췄다 — 쓰지도 백업하지도 않았다.
 *   예전에는 {} 로 읽고 spyglass 훅만 넣어 새로 써서, 사용자의 다른 Claude Code 설정이 백업에만 남았다.
 */
export class SettingsUnreadableError extends Error {
  constructor() {
    super('~/.claude/settings.json is not a valid JSON object — fix it by hand, then install again');
    this.name = 'SettingsUnreadableError';
  }
}

// =============================================================================
// 로딩 — current + profile
// =============================================================================

/**
 * 현재 `~/.claude/settings.json` 을 파싱해 반환. 파일이 없거나 JSON 이 깨졌으면 *빈 객체*.
 *
 * 깨진 JSON 을 만나도 throw 하지 않는다 — 미리보기가 "읽을 수 없음" 을 보이려면 결과가 있어야 한다.
 * 적용(applyHookProfile)은 깨진 파일이면 쓰지 않고 SettingsUnreadableError 로 멈춘다.
 */
export async function loadCurrentSettings(): Promise<SettingsObject> {
  const path = getSettingsPath();
  try {
    const txt = await readFile(path, 'utf-8');
    const parsed = JSON.parse(txt);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as SettingsObject;
    }
    return {};
  } catch {
    // 파일 없음 / 권한 / JSON syntax error — 모두 빈 객체로 시작.
    return {};
  }
}

/**
 * spyglass 가 발행한 profile JSON 을 로드하고 `${SPYGLASS_DIR}` placeholder 를 실제 경로로 치환.
 *
 *   - profile 파일 자체는 항상 `<your-name>` placeholder 또는 `$SPYGLASS_DIR` 변수 참조 형식.
 *   - 본 함수는 env.SPYGLASS_DIR 값만 실제 절대 경로(resolveHookPaths().spyglassDir) 로 치환.
 *   - hooks 내부의 `bash $SPYGLASS_DIR/hooks/spyglass-collect.sh` 명령은 *런타임에* Claude Code 가
 *     env 를 주입하므로 치환 X — 원본 그대로 보존.
 */
export async function loadHookProfile(
  profile: HookProfileKind,
  spyglassDir: string = resolveHookPaths().spyglassDir,
): Promise<SettingsObject> {
  const path = getProfilePath(profile);
  const txt = await readFile(path, 'utf-8');
  const parsed = JSON.parse(txt) as SettingsObject;

  // env.SPYGLASS_DIR 만 절대 경로로 치환. 그 외 키는 그대로.
  const env = (parsed.env && typeof parsed.env === 'object' && !Array.isArray(parsed.env)
    ? parsed.env
    : {}) as Record<string, JsonValue>;
  env.SPYGLASS_DIR = spyglassDir;
  parsed.env = env;

  return parsed;
}

// =============================================================================
// 병합 — 사용자 설정 *최대한* 보존
// =============================================================================

/**
 * current 와 profile 을 병합 — 본 PR 의 핵심 *불변식 2* 가 여기 구현된다.
 *
 *   1) profile 의 `env.SPYGLASS_DIR` 을 current.env 에 *덮어쓰기 주입*. current.env 의 다른 키는 보존.
 *   2) profile 의 `hooks.*` event 마다 spyglass 훅만 바꾼다(mergeHookEvent). 다른 도구 훅과 profile 에 없는 event 는 보존.
 *      예외: 은퇴 이벤트(RETIRED_HOOK_EVENTS)는 spyglass 훅만 지운다(retireHookEvent) — 남은 훅이 없으면 이벤트 키째.
 *   3) 그 외 top-level 키 (`model`, `enabledPlugins`, `autoMemoryEnabled`, `statusLine` ...) 는 *건드리지 않음*.
 *
 *   다른 도구 훅: 사용자가 PreToolUse 에 다른 도구의 콜백을 등록해 두었으면 그대로 남고 spyglass 훅만 더해진다.
 *     diff.modified 는 "이미 있던 event 에 손댔다" 는 뜻이다(다른 도구 훅이 지워졌다는 뜻이 아니다).
 *
 *   불변성 (immutability): current 와 profile 어느 쪽도 mutate 하지 않는다. 깊은 복사 후 병합.
 */
export function mergeSettings(
  current: SettingsObject,
  profile: SettingsObject,
): { merged: SettingsObject; diff: DiffSummary } {
  // 깊은 복사 — JSON.stringify/parse 가 가장 단순하고 안전 (JsonValue 만 다루므로 함수/심볼 없음).
  const merged: SettingsObject = JSON.parse(JSON.stringify(current));

  // ── 방어적 타입 가드 (hardening #2) ─────────────────────────────────
  //   사용자의 기존 settings.json 에 env 또는 hooks 가 null, array, 또는 primitive 일 수
  //   있다 (직접 편집 / 다른 도구가 적은 비표준 값). 그대로 스프레드/속성 접근하면 TypeError
  //   가 발생하므로 *항상* plain object 로 정규화하여 안전한 기반 위에서 병합.
  //
  //   기존 값이 plain object 면 그대로(이미 깊은 복사된 상태), 그 외 (null/array/primitive)
  //   는 빈 객체로 재할당. 정규화 자체는 원본 사용자 데이터를 잃는 것이 아니라 "spyglass 가
  //   관리하는 두 키" 만 빈 객체로 시작 — top-level 사용자 키는 손대지 않음.
  if (!isPlainObject(merged.env)) merged.env = {};
  if (!isPlainObject(merged.hooks)) merged.hooks = {};

  // ── env.SPYGLASS_DIR 주입 ────────────────────────────────────────────
  const profileEnv = isPlainObject(profile.env) ? (profile.env as SettingsObject) : {};
  const newSpyglassDir = typeof profileEnv.SPYGLASS_DIR === 'string' ? profileEnv.SPYGLASS_DIR : '';
  const currentEnv: SettingsObject = merged.env as SettingsObject;
  const oldSpyglassDir =
    typeof currentEnv.SPYGLASS_DIR === 'string' && currentEnv.SPYGLASS_DIR.length > 0
      ? currentEnv.SPYGLASS_DIR
      : null;

  currentEnv.SPYGLASS_DIR = newSpyglassDir;
  merged.env = currentEnv;

  const spyglassDirChange: DiffSummary['spyglassDir'] =
    oldSpyglassDir === null
      ? 'created'
      : oldSpyglassDir === newSpyglassDir
      ? 'unchanged'
      : 'changed';

  // ── hooks.* 주입 ────────────────────────────────────────────────────
  //   merged.hooks 는 위 가드에서 이미 plain object 보장됨.
  const profileHooks = isPlainObject(profile.hooks) ? (profile.hooks as SettingsObject) : {};
  const currentHooks: SettingsObject = merged.hooks as SettingsObject;

  const applied: string[] = [];
  const modified: string[] = [];

  for (const [event, value] of Object.entries(profileHooks)) {
    if (event in currentHooks) {
      modified.push(event);
    } else {
      applied.push(event);
    }
    currentHooks[event] = mergeHookEvent(currentHooks[event], value);
  }

  // 은퇴 이벤트 — spyglass 훅만 지운다. 프로필에 다시 들어오면 위에서 이미 병합했으므로 건너뛴다.
  const retired: string[] = [];
  for (const event of RETIRED_HOOK_EVENTS) {
    if (event in profileHooks || !(event in currentHooks)) continue;
    const next = retireHookEvent(currentHooks[event]);
    if (next === null) continue;
    retired.push(event);
    if (next.length === 0) delete currentHooks[event];
    else currentHooks[event] = next;
  }

  // current 에 있지만 profile 에 없는 hook event — 보존 (사용자 설정 보호).
  const preserved: string[] = [];
  for (const event of Object.keys(currentHooks)) {
    if (!(event in profileHooks) && !applied.includes(event) && !modified.includes(event) && !retired.includes(event)) {
      preserved.push(event);
    }
  }
  merged.hooks = currentHooks;

  // ── 그 외 top-level 키: profile 에서 가져오지 않음 — 의도적 무시 (불변식 2의 핵심) ────

  return {
    merged,
    diff: {
      applied: applied.sort(),
      modified: modified.sort(),
      preserved: preserved.sort(),
      retired: retired.sort(),
      spyglassDir: spyglassDirChange,
      spyglassDirBefore: oldSpyglassDir,
      spyglassDirAfter: newSpyglassDir,
    },
  };
}

// =============================================================================
// 백업 / Atomic write — file-edit-toolkit 위임 (불변식 SSoT 통합)
// =============================================================================

/**
 * `~/.claude/settings.json` 을 백업. 단순히 file-edit-toolkit::backupFile 위임 — 동작 동일.
 * 외부 export 시그니처는 보존 (원본 미존재 시 null).
 */
export async function backupSettings(): Promise<string | null> {
  return backupFile(getSettingsPath());
}

/**
 * 병합된 settings 객체를 `~/.claude/settings.json` 에 atomic 저장.
 *
 *   - JSON pretty-print: indent 2 — 사용자가 직접 들여다볼 수 있는 형식.
 *   - 실제 IO 는 file-edit-toolkit::writeAtomic 위임 — `~/.spyglass/tmp/` 격리 + cross-platform.
 *
 *   응답 시그니처 `{finalSize}` 는 외부 호출자(routes/settings.ts) 가 사용 중이므로 보존.
 */
export async function applySettings(merged: SettingsObject): Promise<{ finalSize: number }> {
  const body = JSON.stringify(merged, null, 2) + '\n';
  const { bytes } = await writeAtomic(getSettingsPath(), body);
  return { finalSize: bytes };
}

// =============================================================================
// 고수준 — preview / apply 두 진입점
// =============================================================================

/**
 * 적용하지 *않고* diff 만 미리보기 — UI 가 사용자에게 확인 모달을 띄우기 위함.
 */
export async function previewHookApply(
  profile: HookProfileKind,
  spyglassDir: string = resolveHookPaths().spyglassDir,
): Promise<{ diff: DiffSummary; merged: SettingsObject; current: SettingsObject }> {
  const current = await loadCurrentSettings();
  const profileJson = await loadHookProfile(profile, spyglassDir);
  const { merged, diff } = mergeSettings(current, profileJson);
  return { diff, merged, current };
}

/**
 * 백업본으로부터 settings.json 을 원복 — UI 의 "Undo" 흐름.
 *
 * 동작:
 *   1) backupPath 가 실제 settings.json 백업 형식인지 검증
 *      (같은 폴더의 `settings.json.spyglass-bak-<시각>` — backup-history.isBackupOf)
 *      — 임의 파일을 settings.json 으로 덮어쓰는 path traversal 공격 방어.
 *   2) backupPath 존재 확인.
 *   3) *현재* settings.json 도 다시 한 번 백업 — 원복 자체에 대한 안전망.
 *      (이름: `settings.json.spyglass-bak-<ts>-pre-restore`).
 *   4) backupPath 내용을 atomic 으로 settings.json 에 복사 (read → applySettings).
 *
 * @throws backupPath 형식 위반 / 파일 미존재 / 깨진 JSON.
 */
export async function restoreFromBackup(backupPath: string): Promise<{
  restoredFrom: string;
  preRestoreBackup: string | null;
  finalSize: number;
}> {
  const settingsPath = getSettingsPath();
  // ── 1) Path traversal 가드 (claude-hooks 도메인 책임) ───────────────
  // backupPath 는 settings.json 옆에 spyglass 가 만든 백업이어야 한다 — 그 외 임의 경로나 사용자가 직접 만든
  // `settings.json.bak-…` 를 settings.json 으로 복사하지 못하도록 차단.
  if (!isBackupOf(settingsPath, backupPath)) {
    throw new Error('backupPath must be a spyglass backup of settings.json (settings.json.spyglass-bak-… in ~/.claude/)');
  }
  // ── 2) 백업 파일 JSON 검증 (settings 도메인 한정 — JSON 만 허용) ──
  try {
    const text = await readFile(backupPath, 'utf-8');
    const obj = JSON.parse(text);
    if (!isPlainObject(obj)) {
      throw new Error('backup file root is not a JSON object');
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`failed to read backup: ${msg}`);
  }
  // ── 3) 실제 복원 (toolkit 위임 — pre-restore 백업 + atomic write) ───
  const result = await toolkitRestoreFromBackup(backupPath, settingsPath);
  return {
    restoredFrom: result.restoredFrom,
    preRestoreBackup: result.preRestoreBackup,
    finalSize: result.bytes,
  };
}

/**
 * 백업 → 병합 → atomic write 전체 흐름. 백업 실패면 throw (사용자 보호).
 *
 *   expectFingerprint: 미리보기 때 받은 settings.json 지문. 다르면 쓰지 않고 SettingsChangedError —
 *     사용자가 확인한 내용과 다른 파일 위에 덮어쓰지 않는다. 없으면 검사하지 않는다(예전 호출 호환).
 *   바뀌는 것이 없으면 쓰지도 백업하지도 않는다 — 다시 설치를 눌러도 백업이 쌓이지 않는다.
 *   백업은 지우지 않는다(되돌리기용). 쓴 뒤 종류별 최근 BACKUP_KEEP 개만 남긴다.
 */
export async function applyHookProfile(
  profile: HookProfileKind,
  spyglassDir: string = resolveHookPaths().spyglassDir,
  opts: { expectFingerprint?: string } = {},
): Promise<ApplyResult> {
  // 훅 파일이 없으면 settings.json 을 건드리기 전에 실패 — 없는 스크립트를 가리키는 훅을 써 두면 수집이 조용히 끊긴다.
  const paths = resolveHookPaths();
  if (paths.missing.length > 0) {
    throw new Error(`hook files not found: ${paths.missing.join(', ')}`);
  }
  if (opts.expectFingerprint !== undefined && opts.expectFingerprint !== (await settingsFingerprint())) {
    throw new SettingsChangedError();
  }
  const raw = await readFile(getSettingsPath(), 'utf-8').catch(() => null);
  // 있는데 깨진 파일은 고치지 않는다 — {} 로 읽고 쓰면 사용자의 다른 설정이 사라진다. 사용자가 직접 고친다.
  if (raw !== null && !isJsonObject(raw)) throw new SettingsUnreadableError();
  const current = await loadCurrentSettings();
  const profileJson = await loadHookProfile(profile, spyglassDir);
  const { merged, diff } = mergeSettings(current, profileJson);

  // 병합 결과가 같으면 쓰지 않는다. 파일이 없으면(raw null) 새로 만든다.
  if (raw !== null && JSON.stringify(current) === JSON.stringify(merged)) {
    return { backupPath: null, profile, diff, finalSize: Buffer.byteLength(raw ?? '', 'utf-8'), verify: 'ok', backupRemoved: false, unchanged: true };
  }

  // 백업 실패 = critical. 백업 없이는 변경하지 않는다.
  const backupPath = await backupSettings();
  const { finalSize } = await applySettings(merged);

  // JSON 유효성 검증 — 기록한 파일을 다시 읽어 파싱(우리가 직렬화했으므로 정상이 기대값).
  let verify: 'ok' | 'failed' = 'ok';
  try {
    JSON.parse(await readFile(getSettingsPath(), 'utf-8'));
  } catch {
    verify = 'failed';
  }

  // 백업은 남긴다(되돌리기). 오래된 것만 정리 — 방금 만든 백업은 가장 최근이라 지워지지 않는다.
  await pruneSettingsBackups();

  return { backupPath, profile, diff, finalSize, verify, backupRemoved: false, unchanged: false };
}

// =============================================================================
// 가드
// =============================================================================

/**
 * 이벤트 하나 병합 — spyglass 훅만 profile 의 것으로 맞춘다. 다른 도구의 훅은 차례, 묶음, matcher 가 그대로다.
 *
 *   - 모든 도구에 걸린 묶음에 spyglass 훅이 있으면 그 묶음 안에서 맞춘다. 이미 profile 과 같으면 묶음은 한 글자도 바뀌지 않는다.
 *     다른 도구의 훅과 한 묶음이어도 나누지 않는다 — 사용자가 묶어 둔 모양이다.
 *   - 그런 묶음이 없으면 profile 묶음을 spyglass 훅이 처음 있던 자리에 넣는다(없었으면 맨 뒤).
 *   - 나머지 spyglass 훅(겹친 것, matcher 가 좁은 묶음의 것)은 뺀다. 그것만 있던 묶음은 없앤다.
 *     처음부터 비어 있던 묶음이나 모양이 다른 항목은 건드리지 않는다.
 *   - current 가 배열이 아니면(Claude Code 가 읽지 못하는 모양) profile 값으로 바꾼다. 원래 값은 백업에 남는다.
 */
function mergeHookEvent(current: JsonValue | undefined, profile: JsonValue): JsonValue {
  if (!Array.isArray(current) || !Array.isArray(profile)) return profile;
  const wanted = profile.flatMap((g) => (isHookGroup(g) ? g.hooks : []));
  const wantedKeys = new Set(wanted.map((h) => JSON.stringify(h)));
  const isOurs = (h: JsonValue) => isSpyglassHook(h) || wantedKeys.has(JSON.stringify(h));
  const isRight = (g: HookGroup) => [...wantedKeys].every((key) => g.hooks.some((h) => JSON.stringify(h) === key));

  const homes = profile.every((g) => isHookGroup(g) && coversEveryTool(g))
    ? current.filter((g): g is HookGroup => isHookGroup(g) && coversEveryTool(g) && g.hooks.some(isOurs))
    : [];
  const home = homes.find(isRight) ?? homes[0];

  const kept: JsonValue[] = [];
  let insertAt: number | null = null;
  for (const group of current) {
    if (!isHookGroup(group) || !group.hooks.some(isOurs)) {
      kept.push(group);
      continue;
    }
    if (group === home) {
      kept.push({ ...group, hooks: isRight(group) ? withoutRepeats(group.hooks, isOurs, wantedKeys) : replaceFirst(group.hooks, isOurs, wanted) });
      continue;
    }
    insertAt ??= kept.length;
    const others = group.hooks.filter((h) => !isOurs(h));
    if (others.length > 0) kept.push({ ...group, hooks: others });
  }
  if (!home) kept.splice(insertAt ?? kept.length, 0, ...profile);
  return kept;
}

type HookGroup = Record<string, JsonValue> & { hooks: JsonValue[] };

function isHookGroup(group: JsonValue): group is HookGroup {
  return isPlainObject(group) && Array.isArray(group.hooks);
}

/** Claude Code 는 matcher 가 없거나 비었거나 '*' 이면 모든 도구에 건다. */
function coversEveryTool({ matcher }: HookGroup): boolean {
  return matcher === undefined || matcher === '' || matcher === '*';
}

/** 맞는 훅은 처음 것만 두고 나머지 spyglass 훅을 뺀다. */
function withoutRepeats(hooks: JsonValue[], isOurs: (h: JsonValue) => boolean, wanted: ReadonlySet<string>): JsonValue[] {
  const left = new Set(wanted);
  return hooks.filter((h) => !isOurs(h) || left.delete(JSON.stringify(h)));
}

/** 첫 spyglass 훅의 자리에 wanted 를 넣고 나머지 spyglass 훅을 뺀다. */
function replaceFirst(hooks: JsonValue[], isOurs: (h: JsonValue) => boolean, wanted: JsonValue[]): JsonValue[] {
  const first = hooks.findIndex(isOurs);
  return hooks.flatMap((h, i) => (i === first ? wanted : isOurs(h) ? [] : [h]));
}

/**
 * 은퇴 이벤트 하나에서 spyglass 훅만 뺀다. 뺄 것이 없으면 null(그대로 둔다).
 *   spyglass 훅만 있던 묶음은 없애고, 다른 훅이 남은 묶음은 그 훅만 남긴다. 배열이 아니거나 모양이 다른 항목은 건드리지 않는다.
 *   돌려준 배열이 비면 호출부가 이벤트 키를 지운다.
 */
function retireHookEvent(current: JsonValue | undefined): JsonValue[] | null {
  if (!Array.isArray(current)) return null;
  let removed = false;
  const kept: JsonValue[] = [];
  for (const group of current) {
    if (!isPlainObject(group) || !Array.isArray(group.hooks)) {
      kept.push(group);
      continue;
    }
    const others = group.hooks.filter((h) => !isSpyglassHook(h));
    if (others.length === group.hooks.length) {
      kept.push(group);
      continue;
    }
    removed = true;
    if (others.length > 0) kept.push({ ...group, hooks: others });
  }
  return removed ? kept : null;
}

function isSpyglassHook(hook: JsonValue): boolean {
  return isPlainObject(hook) && typeof hook.command === 'string' && hook.command.includes(SPYGLASS_HOOK_MARK);
}

function isPlainObject(v: unknown): v is Record<string, JsonValue> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isJsonObject(text: string): boolean {
  try {
    return isPlainObject(JSON.parse(text));
  } catch {
    return false;
  }
}
