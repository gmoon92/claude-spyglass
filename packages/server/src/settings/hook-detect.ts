/**
 * settings/hook-detect.ts — 현재 `~/.claude/settings.json` 의 spyglass 훅 등록 상태 분석
 *
 * 책임 (Single Responsibility):
 *   `~/.claude/settings.json` 파일을 *읽기 전용* 으로 파싱하여 spyglass 와 관련된 두 가지를
 *   진단한다 — (1) `env.SPYGLASS_DIR` 값, (2) 각 hook event 별 spyglass 콜백 등록 여부.
 *
 *   설정 페이지의 "Hook 설정" 섹션이 본 모듈의 출력을 그대로 UI 로 노출.
 *
 * 의존성:
 *   - node:fs/promises (파일 IO)
 *   - ./claude-hooks getProfilePath — full 프로필 JSON 경로(등록해야 할 이벤트 전체 목록의 단일 출처)
 *   - ./claude-hooks resolveHookPaths — 훅 스크립트·프로필 위치(git 저장소 또는 배포판 동봉 SPYGLASS_HOOKS_ROOT)
 *
 * 호출 흐름:
 *   routes/settings.ts::handleDiag → detectHookStatus()
 *     → 파일 존재 확인 → JSON 파싱 → spyglass-collect.sh 명령 매칭 → 결과 반환
 *
 * 디자인 결정:
 *   - 파일이 없거나 JSON 깨졌어도 *예외를 던지지 않고* `{exists:false, ...}` 폴백.
 *     설정 페이지가 첫 진단을 못 그리는 사고를 막기 위함.
 *   - hook 등록 여부 판정 기준: 해당 event 배열 안에 `command` 가 `spyglass-collect.sh` 를
 *     포함하는 hook 한 개 이상 존재. 사용자가 임의로 손댄 형식도 관대하게 수용.
 *   - `expectedEvents` 는 full 프로필 기준 — 일부가 unregistered 면 [자동 설치] 로 full 재적용 권장.
 *   - B1: 문자열 등록만으로는 "수집 중" 이 아니다. 훅 명령이 가리키는 스크립트 경로를 settings.json env.SPYGLASS_DIR·HOME 으로
 *     풀어 실제로 있는지 본다(scriptPaths·missingScripts). 폴더를 옮기거나 지우면 문자열은 그대로인데 훅이 조용히 실패한다.
 *     모르는 변수가 남으면 판단하지 않는다(오탐 방지). 수신 여부(마지막 이벤트 시각)는 status/collect.ts 가 함께 본다.
 *   - 화면 숫자(등록 N/전체 M)는 핵심 셋이 아니라 *full 프로필 전체* 기준이다(A8). 핵심 셋 기준
 *     "10/10" 은 상세 목록(27개)과 어긋났고, 프로필에 새로 생긴 이벤트가 빠진 것도 숨겼다.
 *     프로필을 못 읽으면(서버가 저장소 밖에서 기동 등) profileEventCount=null 로 두고 핵심 셋 기준으로 폴백.
 *   - 은퇴 이벤트(claude-hooks RETIRED_HOOK_EVENTS)에 남은 spyglass 훅은 등록으로 세지 않고 retiredEvents 로 따로 낸다.
 *     상태 판정이 문제로 띄우고, [고치기](설치 병합)가 그 훅만 지운다.
 */

import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { getProfilePath, getSettingsPath, resolveHookPaths, RETIRED_HOOK_EVENTS, type HookPaths } from './claude-hooks';

// =============================================================================
// 타입
// =============================================================================

/** 한 hook event 의 현재 등록 상태. */
export interface HookEventStatus {
  /** event 이름 (예: 'PreToolUse', 'PostToolUse'). */
  event: string;
  /** spyglass-collect.sh 가 매칭된 hook 항목 개수. 0 = 미등록. */
  count: number;
  /** event 가 spyglass 가 기대하는 *권장* 목록에 있는지. 없으면 사용자 추가 event. */
  expected: boolean;
}

export interface HookDetectResult {
  /** `~/.claude/settings.json` 절대 경로. */
  path: string;
  /** 파일이 실제로 존재하는지. */
  exists: boolean;
  /** JSON 파싱 성공 여부. exists 가 true 인데 false 면 파일이 깨진 상태. */
  parsed: boolean;
  /** env.SPYGLASS_DIR 값. 없거나 비어있으면 null. */
  spyglassDir: string | null;
  /** event 별 등록 상태 — 권장 목록 + 사용자 추가 event 모두 포함. */
  events: HookEventStatus[];
  /** 권장 events 중 등록된 개수. */
  registeredCount: number;
  /** 권장 events 총 개수. */
  expectedCount: number;
  /** spyglass 콜백이 등록된 event 수(핵심 셋 + 그 밖 전부) — 화면 "N/M" 의 N. */
  totalRegistered: number;
  /** full 프로필이 등록하는 event 수 — 화면 "N/M" 의 M. 프로필을 못 읽으면 null. */
  profileEventCount: number | null;
  /** full 프로필에는 있는데 settings.json 에 spyglass 콜백이 없는 event — 재설치하면 추가된다. */
  missingProfileEvents: string[];
  /** 은퇴 이벤트 중 spyglass 콜백이 아직 남은 event — 재설치하면 그 콜백만 지운다. */
  retiredEvents: string[];
  /** spyglass 훅 명령이 실행하는 스크립트의 실제 경로(변수를 푼 값, 중복 제거). 풀 수 없는 명령은 빠진다. */
  scriptPaths: string[];
  /** scriptPaths 중 디스크에 없는 것 — 훅이 조용히 실패하는 중(B1). */
  missingScripts: string[];
  /** 사용자가 직접 보고 싶을 수 있는 원본 파일 사이즈 (bytes). exists=false 면 null. */
  fileSize: number | null;
  /** 훅 스크립트·프로필 위치와 빠진 파일 — missing 이 있으면 화면이 "훅 파일을 찾을 수 없음" 을 띄운다. */
  hookFiles: HookPaths;
}

// =============================================================================
// 권장 hook events — full 프로필 기준 핵심 셋
// =============================================================================

/**
 * spyglass 가 권장하는 hook events — 진단 표시용 *핵심 셋*.
 *
 *   full 프로필(`docs/examples/settings.hooks.full.json`)의 전체 이벤트 중 가장 핵심적인 항목만
 *   진단 row 로 노출한다 (전체 28개는 UI 가 너무 빽빽해짐 — 상세는 아코디언/ settings.json 직접 확인).
 *   full 단일 정책이라 정상 설치 시 이 핵심 셋은 모두 expected:true 로 등록 상태가 정확히 표시됨.
 */
const EXPECTED_EVENTS: ReadonlyArray<string> = [
  'UserPromptSubmit',
  'UserPromptExpansion',
  'PreToolUse',
  'PostToolUse',
  'SessionStart',
  'SessionEnd',
  'Stop',
  'SubagentStart',
  'SubagentStop',
  'PreCompact',
  'PostCompact',
];

/**
 * 핵심 셋에 보이지만 없어도 문제로 판정하지 않는 이벤트 — 「있으면 쓰고 없으면 대체 수단」.
 *   UserPromptExpansion: `/이름` 직접 부름을 확정한다(hook/prompt-expansion.ts). 없으면 UserPromptSubmit 정규식
 *     (hook/slash-command.ts)으로 센다. 이 이벤트 없이 설치한 기존 사용자의 상태 줄이 「훅 누락」 이 되지 않게(5.2 scope 2번 위험).
 * 등록 수·기대 수(registeredCount·expectedCount)와 빠진 이벤트(missingProfileEvents)에서 뺀다 — 상태 판정
 *   (status/evaluate.ts profile-incomplete)과 화면 ok(web settings/logic.ts)는 이 값만 본다. 진단 목록 행은 그대로 보인다.
 */
const OPTIONAL_EVENTS: ReadonlySet<string> = new Set(['UserPromptExpansion']);

/** 기대 수 — 선택 이벤트를 뺀 핵심 셋. */
const REQUIRED_EVENT_COUNT = EXPECTED_EVENTS.filter((ev) => !OPTIONAL_EVENTS.has(ev)).length;

/** spyglass-collect.sh 가 hook command 에 포함되었는지 검사하는 substring 매칭 마커. */
const SPYGLASS_HOOK_MARKER = 'spyglass-collect.sh';

// =============================================================================
// 메인 진입점
// =============================================================================

/**
 * `~/.claude/settings.json` 을 읽어 spyglass 훅 등록 상태를 진단.
 *
 *   - 파일 미존재: `exists:false, parsed:false, events:[]` 로 폴백.
 *   - JSON 깨짐: `exists:true, parsed:false` 로 폴백 (UI 가 "파일 손상" 경고 표시).
 *   - 정상: `events[]` 에 권장 셋 + 사용자가 spyglass 콜백을 추가로 단 event 까지 포함.
 */
export async function detectHookStatus(): Promise<HookDetectResult> {
  // 훅 파일 위치는 settings.json 상태와 무관하게 늘 함께 — 파일이 없으면 설치가 실패하므로 진단이 먼저 알린다.
  return { ...(await detectSettings()), hookFiles: resolveHookPaths() };
}

/** settings.json 쪽 진단(hookFiles 제외). */
async function detectSettings(): Promise<Omit<HookDetectResult, 'hookFiles'>> {
  // 설치(claude-hooks applyHookProfile)와 같은 경로 함수 — HOME 을 따른다. os.homedir() 는 실행 중 HOME 변경을
  //   따라가지 않아(Bun), 감지와 설치가 서로 다른 파일을 볼 수 있었다.
  const settingsPath = getSettingsPath();
  const profileEvents = await loadProfileEvents();

  // 파일 존재/크기 확인 — stat 실패 = 미존재로 간주 (권한 문제도 동일 처리).
  let fileSize: number | null = null;
  let exists = false;
  try {
    const st = await stat(settingsPath);
    exists = st.isFile();
    fileSize = exists ? st.size : null;
  } catch {
    return emptyResult(settingsPath, profileEvents);
  }
  if (!exists) return emptyResult(settingsPath, profileEvents);

  // 파일 읽기 + JSON 파싱 — 깨진 JSON 은 parsed:false 로 폴백.
  let parsed: unknown;
  try {
    const text = await readFile(settingsPath, 'utf-8');
    parsed = JSON.parse(text);
  } catch {
    return {
      path: settingsPath,
      exists: true,
      parsed: false,
      spyglassDir: null,
      events: [],
      registeredCount: 0,
      expectedCount: REQUIRED_EVENT_COUNT,
      ...profileCounts([], profileEvents),
      retiredEvents: [],
      scriptPaths: [],
      missingScripts: [],
      fileSize,
    };
  }

  // 정상 JSON — env.SPYGLASS_DIR + hooks.* 추출.
  const settings = (parsed ?? {}) as Record<string, unknown>;
  const env = (settings.env ?? {}) as Record<string, unknown>;
  const spyglassDir = typeof env.SPYGLASS_DIR === 'string' && env.SPYGLASS_DIR.length > 0
    ? env.SPYGLASS_DIR
    : null;

  const hooks = (settings.hooks ?? {}) as Record<string, unknown>;
  const events: HookEventStatus[] = [];

  // 권장 events 먼저 (UI 순서 보장) — 미등록이어도 항목으로 노출.
  const seen = new Set<string>();
  for (const ev of EXPECTED_EVENTS) {
    seen.add(ev);
    events.push({
      event: ev,
      count: countSpyglassHooks(hooks[ev]),
      expected: true,
    });
  }
  // 은퇴 이벤트에 남은 spyglass 콜백 — 등록으로 세지 않는다(목록·N/M 에서 빠진다).
  const retiredEvents = RETIRED_HOOK_EVENTS.filter((ev) => countSpyglassHooks(hooks[ev]) > 0);
  for (const ev of RETIRED_HOOK_EVENTS) seen.add(ev);
  // 사용자가 spyglass-collect.sh 를 추가로 단 event 가 있으면 그것도 노출.
  for (const ev of Object.keys(hooks)) {
    if (seen.has(ev)) continue;
    const cnt = countSpyglassHooks(hooks[ev]);
    if (cnt > 0) {
      seen.add(ev);
      events.push({ event: ev, count: cnt, expected: false });
    }
  }
  // 프로필에는 있는데 아직 안 단 event 도 미등록 행으로 — 상세 목록과 "N/M" 의 M 이 같은 집합이 되게.
  for (const ev of profileEvents ?? []) {
    if (seen.has(ev)) continue;
    seen.add(ev);
    events.push({ event: ev, count: 0, expected: false });
  }

  const registeredCount = events.filter((e) => e.expected && !OPTIONAL_EVENTS.has(e.event) && e.count > 0).length;
  const scriptPaths = collectScriptPaths(hooks, spyglassDir);

  return {
    path: settingsPath,
    exists: true,
    parsed: true,
    spyglassDir,
    events,
    registeredCount,
    expectedCount: REQUIRED_EVENT_COUNT,
    ...profileCounts(events, profileEvents),
    retiredEvents,
    scriptPaths,
    missingScripts: scriptPaths.filter((p) => !existsSync(p)),
    fileSize,
  };
}

// =============================================================================
// 헬퍼
// =============================================================================

/** 파일 없음/접근 불가 시의 빈 결과 — UI 가 "설정 파일이 없습니다" 안내를 그릴 수 있도록. */
function emptyResult(settingsPath: string, profileEvents: string[] | null): Omit<HookDetectResult, 'hookFiles'> {
  return {
    path: settingsPath,
    exists: false,
    parsed: false,
    spyglassDir: null,
    events: [],
    registeredCount: 0,
    expectedCount: REQUIRED_EVENT_COUNT,
    ...profileCounts([], profileEvents),
    retiredEvents: [],
    scriptPaths: [],
    missingScripts: [],
    fileSize: null,
  };
}

/**
 * full 프로필이 등록하는 event 이름 목록. 프로필 파일을 못 읽으면 null(호출처는 핵심 셋 기준으로 폴백).
 * 프로필 JSON 의 `hooks` 키가 단일 출처 — 이벤트가 추가·삭제돼도 여기 목록을 따로 고치지 않는다.
 */
async function loadProfileEvents(): Promise<string[] | null> {
  try {
    const parsed = JSON.parse(await readFile(getProfilePath('full'), 'utf-8')) as { hooks?: unknown };
    if (!parsed.hooks || typeof parsed.hooks !== 'object' || Array.isArray(parsed.hooks)) return null;
    return Object.keys(parsed.hooks);
  } catch {
    return null;
  }
}

/** 등록 수·프로필 수·빠진 event — 화면 "N/M" 과 재설치 안내의 근거. */
function profileCounts(
  events: HookEventStatus[],
  profileEvents: string[] | null,
): Pick<HookDetectResult, 'totalRegistered' | 'profileEventCount' | 'missingProfileEvents'> {
  const registered = new Set(events.filter((e) => e.count > 0).map((e) => e.event));
  return {
    totalRegistered: registered.size,
    profileEventCount: profileEvents ? profileEvents.length : null,
    missingProfileEvents: (profileEvents ?? []).filter((ev) => !registered.has(ev) && !OPTIONAL_EVENTS.has(ev)),
  };
}

/** 모든 event 의 spyglass 훅 명령 → 스크립트 실제 경로(중복 제거). */
function collectScriptPaths(hooks: Record<string, unknown>, spyglassDir: string | null): string[] {
  const out = new Set<string>();
  for (const entry of Object.values(hooks)) {
    for (const cmd of spyglassCommands(entry)) {
      const p = hookScriptPath(cmd, spyglassDir);
      if (p) out.add(p);
    }
  }
  return [...out];
}

/**
 * 훅 명령에서 spyglass-collect.sh 경로를 꺼내 변수를 푼다. 풀 수 없으면(모르는 변수) null.
 *   $SPYGLASS_DIR·${SPYGLASS_DIR} → settings.json env.SPYGLASS_DIR(Claude Code 가 훅에 넘기는 값, 없으면 빈 값),
 *   ~·$HOME·${HOME} → HOME.
 */
export function hookScriptPath(command: string, spyglassDir: string | null): string | null {
  const m = /(?:^|\s)["']?([^\s"']*spyglass-collect\.sh)/.exec(command);
  if (!m) return null;
  const home = process.env.HOME ?? '';
  const p = m[1]
    .replace(/\$\{SPYGLASS_DIR\}|\$SPYGLASS_DIR\b/g, spyglassDir ?? '')
    .replace(/\$\{HOME\}|\$HOME\b/g, home)
    .replace(/^~(?=\/)/, home);
  return p.includes('$') ? null : p;
}

/** 한 event 의 hooks 배열에서 spyglass 명령 문자열들. */
function spyglassCommands(eventEntry: unknown): string[] {
  if (!Array.isArray(eventEntry)) return [];
  const out: string[] = [];
  for (const group of eventEntry) {
    const innerHooks = (group as { hooks?: unknown } | null)?.hooks;
    if (!Array.isArray(innerHooks)) continue;
    for (const hook of innerHooks) {
      const cmd = (hook as { command?: unknown } | null)?.command;
      if (typeof cmd === 'string' && cmd.includes(SPYGLASS_HOOK_MARKER)) out.push(cmd);
    }
  }
  return out;
}

/**
 * 한 event 의 hooks 배열에서 spyglass 콜백이 몇 개 등록됐는지 카운트.
 *
 * Claude Code 의 hook 스키마:
 *   "EventName": [{ "matcher"?: "*", "hooks": [{ "type": "command", "command": "...", ... }] }]
 *
 * 본 함수는 깊이 2단계까지 순회 — 외부 group 배열 + 내부 hooks 배열.
 * `command` 가 `spyglass-collect.sh` substring 을 포함하면 +1.
 */
function countSpyglassHooks(eventEntry: unknown): number {
  if (!Array.isArray(eventEntry)) return 0;
  let count = 0;
  for (const group of eventEntry) {
    if (group === null || typeof group !== 'object') continue;
    const innerHooks = (group as { hooks?: unknown }).hooks;
    if (!Array.isArray(innerHooks)) continue;
    for (const hook of innerHooks) {
      if (hook === null || typeof hook !== 'object') continue;
      const cmd = (hook as { command?: unknown }).command;
      if (typeof cmd === 'string' && cmd.includes(SPYGLASS_HOOK_MARKER)) count++;
    }
  }
  return count;
}
