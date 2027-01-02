/**
 * status/evaluate.ts — spyglass 상태 판정의 단일 함수(B7). 화면(GET /api/status)과 CLI `spyglass doctor` 가 같이 쓴다.
 *
 * 책임:
 *   이미 모은 입력(StatusInputs)만 보고 항목별 level(ok·warn·error)·reason·고치는 곳(fix)을 정한다.
 *   파일·DB·네트워크를 직접 보지 않는다(순수 함수 — 테스트 가능). 입력 수집은 status/collect.ts.
 *
 * 화면 문구는 주지 않는다. reason 이 문구 키(`status.<id>.<reason>`)이고, 4개 언어 문구는 web locales·서버 i18n 에 있다.
 *
 * 의존성: 없음(타입만). 기준 시간 30분은 호출자가 LIVE_STALE_THRESHOLD_MS 로 넘긴다.
 *
 * 호출 흐름:
 *   routes/status.ts  → collectStatusInputs → evaluateStatus → JSON
 *   cli/doctor.ts     → collectStatusInputs → evaluateStatus → 줄마다 출력
 */

export type StatusLevel = 'ok' | 'warn' | 'error';
export type StatusId = 'version' | 'hooks' | 'proxy' | 'disk' | 'config' | 'graph' | 'limits';

export interface StatusItem {
  id: StatusId;
  level: StatusLevel;
  /** 문구 키 — 화면은 `status.<id>.<reason>` 로 번역한다. */
  reason: string;
  /** 고치는 곳 `<화면>#<구역>`. null 이면 고칠 버튼 없음. */
  fix: string | null;
  detail: Record<string, unknown>;
}

export interface StatusReport {
  overall: StatusLevel;
  checkedAt: number;
  /** 기록을 읽지 못했다 — 마지막 시각의 null 이 「받은 적 없음」이 아니라 「모름」이다. */
  recordsUnread: boolean;
  items: StatusItem[];
}

export interface StatusInputs {
  now: number;
  /** "최근" 의 기준(ms) — 활성 세션 판정과 같은 30분(LIVE_STALE_THRESHOLD_MS). */
  recentMs: number;
  recordsUnread: boolean;
  version: {
    runningVersion: string;
    latestTag: string | null;
    checkStatus: 'pending' | 'ok' | 'failed';
    lastCheckedAt: number | null;
    /** detail 호환용(옛 화면). 판정에는 쓰지 않는다 — update 묶음이 이미 반영했다. */
    restartRequired: boolean;
    updateChannel: string;
    /** update 묶음(update/decide.ts)의 상태와 버전 — 새 버전·다시 시작만·마이그레이션 지연을 이미 하나로 판정했다. */
    update: { state: 'none' | 'available' | 'installing' | 'failed'; version: string | null };
  };
  hooks: {
    /** ~/.claude/settings.json 이 있는가. */
    settingsExists: boolean;
    /** JSON 으로 읽혔는가. exists 인데 false 면 깨진 파일. */
    settingsParsed: boolean;
    /** spyglass 훅이 등록된 이벤트 수. */
    registered: number;
    /** full 프로필의 이벤트 수(모르면 null). */
    profileEventCount: number | null;
    missingProfileEvents: string[];
    /** 은퇴 이벤트(WorktreeCreate 등)에 남은 spyglass 훅 — Claude Code 워크트리 만들기를 막는다. */
    retiredEvents: string[];
    /** settings.json 이 가리키는데 디스크에 없는 훅 스크립트 경로. */
    missingFiles: string[];
    /** 마지막 훅 이벤트 수신 시각(unix ms). 한 번도 없으면 null. */
    lastEventAt: number | null;
    /** settings.json env.SPYGLASS_DIR(실제 경로로 정리). 없으면 null. */
    registeredDir: string | null;
    /** 지금 서버의 훅 폴더(resolveHookPaths().spyglassDir, 실제 경로로 정리). */
    serverDir: string;
  };
  proxy: {
    shell: string;
    /** 셸 프로필에 시작·끝 마커가 모두 있다. */
    installed: boolean;
    /** 마커가 한쪽만 있다. */
    corrupted: boolean;
    lastRequestAt: number | null;
    /** windowSeconds 안에 훅 이벤트는 있는데 프록시 요청이 0건인 세션 수. */
    bypassedSessions: number;
    windowSeconds: number;
  };
  disk: {
    status: 'ok' | 'warn' | 'critical' | 'unknown';
    freeBytes: number | null;
    warnBytes: number;
    criticalBytes: number;
  };
  config: {
    path: string;
    exists: boolean;
    /** 읽기·문법 오류 한 줄. 정상이면 null. */
    error: string | null;
    /**
     * 적혀 있지만 쓰이지 않는 키(지운 키·오타·환경변수 전용 키) — @spyglass/types ignoredConfigKeys.
     * 판정은 바꾸지 않고 detail 로만 넘긴다(doctor 주의 한 줄·진단 정보). 기본값으로 잘 돌고 있어서다.
     */
    ignoredKeys: string[];
  };
  /**
   * 관계 그래프 DB(P2) — 클라이언트를 열지 못했거나(failed, 다시 시작 전까지 그대로) 회로가 열리면 그래프를 읽을 수 없다.
   * 그동안 그래프 API 는 빈 결과를 주므로, 여기서 드러내지 않으면 화면이 "호출 이력이 아직 없습니다" 로 오해한다.
   */
  graph: {
    client: 'off' | 'idle' | 'ready' | 'failed' | 'closed';
    error: string | null;
    circuit: string;
  };
  /**
   * 구독 한도(F04, ADR-003 결정 1) — 값은 /api/usage/limits 와 같은 함수(storage getUsageLimits: 리셋이 지난 창·status 는 이미 null),
   * 429 수·마지막 시각은 F11 수집기 진단과 같은 쿼리(getCollectorDiagnosticCounts, 최근 1시간 /v1/messages).
   */
  limits: {
    /** ok: 한도 헤더 관측 · none: 헤더 없는 응답('{}', API 키 등) · unknown: 관측 없음. */
    state: 'ok' | 'none' | 'unknown';
    /** 헤더 status 원문(allowed·allowed_warning·rejected). 리셋이 지났으면 null. */
    status: string | null;
    five_hour: unknown;
    seven_day: unknown;
    /** 창 값이 null 인 이유(reset·absent) — 판정에는 쓰지 않고 화면용으로 detail 에 싣는다. state 가 ok 가 아니면 null. */
    window_state: unknown;
    /** 리셋이 지난 창의 그 리셋 시각(ms) — 화면용. */
    refilled_at: unknown;
    /** 이 속도면 5시간 창을 다 쓰는 시각(ms) — 화면용. */
    five_hour_full_at: number | null;
    observed_at: number | null;
    /** observed_at 을 준 출처와 출처마다의 값(runtime/usage-snapshot.ts) — 화면용. */
    source: 'statusline' | 'proxy' | null;
    sources: unknown;
    count_429_1h: number;
    last_429_at: number | null;
  };
}

const LEVEL_RANK: Record<StatusLevel, number> = { ok: 0, warn: 1, error: 2 };

/** 입력 → 항목 7개(순서 고정, graph·limits 는 4.17 에 맨 뒤로 더함) + 가장 나쁜 level. 그래프를 쓰지 않는 서버면 graph 는 없다. */
export function evaluateStatus(input: StatusInputs): StatusReport {
  const items = [
    evaluateVersion(input),
    evaluateHooks(input),
    evaluateProxy(input),
    evaluateDisk(input),
    evaluateConfig(input),
    ...(input.graph.client === 'off' ? [] : [evaluateGraph(input)]),
    evaluateLimits(input),
  ];
  const overall = items.reduce<StatusLevel>((worst, it) => (LEVEL_RANK[it.level] > LEVEL_RANK[worst] ? it.level : worst), 'ok');
  return { overall, checkedAt: input.now, recordsUnread: input.recordsUnread, items };
}

function item(id: StatusId, level: StatusLevel, reason: string, fix: string | null, detail: Record<string, unknown>): StatusItem {
  return { id, level, reason, fix, detail };
}

function isRecent(at: number | null, input: StatusInputs): boolean {
  return at !== null && input.now - at <= input.recentMs;
}

function evaluateVersion(input: StatusInputs): StatusItem {
  const v = input.version;
  const detail = {
    runningVersion: v.runningVersion,
    latestTag: v.latestTag,
    checkStatus: v.checkStatus,
    lastCheckedAt: v.lastCheckedAt,
    restartRequired: v.restartRequired,
    updateChannel: v.updateChannel,
    /** 업데이트하면 실행될 버전(update.version) — "업데이트 있음 · {updateVersion}". */
    updateVersion: v.update.version,
  };
  const fix = 'settings#version';
  // 업데이트 흐름: 새 버전·설치됨(다시 시작만)·마이그레이션 지연은 사용자에게 모두 "업데이트 있음" 하나다.
  //   설치할 수 없는 릴리스(tap 미반영)는 update.state 가 none 이라 보이지 않는다. 진행 중·실패도 같은 줄에서 다룬다.
  if (v.update.state !== 'none') return item('version', 'warn', 'update-available', fix, detail);
  // 확인 실패면 "최신" 이라고 단정하지 않는다(A1).
  if (v.checkStatus === 'failed') return item('version', 'warn', 'check-failed', fix, detail);
  if (v.checkStatus === 'pending') return item('version', 'ok', 'checking', null, detail);
  return item('version', 'ok', 'up-to-date', null, detail);
}

function evaluateHooks(input: StatusInputs): StatusItem {
  const h = input.hooks;
  const detail = {
    lastEventAt: h.lastEventAt,
    registered: h.registered,
    profileEventCount: h.profileEventCount,
    missingProfileEvents: h.missingProfileEvents,
    retiredEvents: h.retiredEvents,
    missingFiles: h.missingFiles,
    registeredDir: h.registeredDir,
    serverDir: h.serverDir,
  };
  const fix = 'settings#hooks';
  if (h.settingsExists && !h.settingsParsed) return item('hooks', 'error', 'settings-broken', fix, detail);
  if (!h.settingsExists || h.registered === 0) return item('hooks', 'error', 'not-registered', fix, detail);
  if (h.missingFiles.length > 0) return item('hooks', 'error', 'script-missing', fix, detail);
  // 수집과 무관하게 Claude Code 기능(워크트리 만들기)이 실패하므로 수신 판정보다 먼저 본다.
  if (h.retiredEvents.length > 0) return item('hooks', 'error', 'retired-hooks', fix, detail);
  const eventsRecent = isRecent(h.lastEventAt, input);
  // B1: settings.json 문자열이 아니라 실제 수신으로 판정 — Claude Code 를 쓰는 중(프록시 요청은 옴)인데 훅 이벤트가 없으면 고장.
  if (!eventsRecent && isRecent(input.proxy.lastRequestAt, input)) return item('hooks', 'error', 'not-receiving', fix, detail);
  // 옛 경로에 사본이 남아 있으면 스크립트는 있어 정상처럼 보이지만 다른 설치본(다른 버전) 스크립트로 수집한다.
  if (h.registeredDir !== null && h.registeredDir !== h.serverDir) return item('hooks', 'warn', 'dir-mismatch', fix, detail);
  if (h.missingProfileEvents.length > 0) return item('hooks', 'warn', 'profile-incomplete', fix, detail);
  return item('hooks', 'ok', eventsRecent ? 'receiving' : 'idle', null, detail);
}

function evaluateProxy(input: StatusInputs): StatusItem {
  const p = input.proxy;
  const detail = {
    lastRequestAt: p.lastRequestAt,
    bypassedSessions: p.bypassedSessions,
    windowSeconds: p.windowSeconds,
    shell: p.shell,
  };
  const fix = 'settings#proxy';
  const recent = isRecent(p.lastRequestAt, input);
  if (p.corrupted) return item('proxy', 'error', 'corrupted', fix, detail);
  // 프로필 마커가 없어도 요청이 들어오면(직접 ANTHROPIC_BASE_URL 지정 등) 설치 안내는 하지 않는다.
  if (!p.installed && !recent) return item('proxy', 'warn', 'not-installed', fix, detail);
  // B2: 설치는 됐는데 프록시를 거치지 않은 세션(IDE·비대화형 실행·설치 전에 연 터미널).
  if (p.bypassedSessions > 0) return item('proxy', 'warn', 'bypassed', fix, detail);
  return item('proxy', 'ok', recent ? 'receiving' : 'idle', null, detail);
}

function evaluateDisk(input: StatusInputs): StatusItem {
  const d = input.disk;
  const detail = { freeBytes: d.freeBytes, warnBytes: d.warnBytes, criticalBytes: d.criticalBytes };
  if (d.status === 'critical') return item('disk', 'error', 'critical', null, detail);
  if (d.status === 'warn') return item('disk', 'warn', 'low', null, detail);
  // 측정 실패는 막지 않는다(disk-space.ts 와 같은 정책).
  return item('disk', 'ok', d.status === 'unknown' ? 'unknown' : 'enough', null, detail);
}

function evaluateConfig(input: StatusInputs): StatusItem {
  const c = input.config;
  const detail = { path: c.path, error: c.error, ignoredKeys: c.ignoredKeys };
  if (c.error) return item('config', 'warn', 'parse-error', 'settings#config', detail);
  return item('config', 'ok', c.exists ? 'valid' : 'absent', null, detail);
}

/** 관계 그래프 — 읽지 못하면 주의(그래프는 보조 기능이라 수집·저장은 계속된다). 고치는 곳은 설정 그래프 줄의 [다시 시작]. */
function evaluateGraph(input: StatusInputs): StatusItem {
  const g = input.graph;
  const detail = { client: g.client, error: g.error, circuit: g.circuit };
  if (g.client === 'failed' || g.circuit === 'OPEN') return item('graph', 'warn', 'unreadable', 'settings#graph', detail);
  return item('graph', 'ok', 'ready', null, detail);
}

/**
 * 구독 한도 — 상단 줄·메뉴 막대·(5.1) 알림이 같은 판정을 쓴다(ADR-003 결정 1). 고칠 곳이 없어 fix 는 null.
 *   rejected  : 헤더 status rejected — "한도에 닿았습니다" 는 이때만(CON-009). 요청이 막히므로 문제.
 *   throttled : 최근 1시간 429 가 있고 rejected 아님 — "요청 거절 n번". 경고 헤더보다 먼저(지금 실제로 요청이 거절되고 있다).
 *   warning   : 헤더 allowed_warning.
 *   ok        : 한도 헤더를 관측(리셋이 지나 status 가 비었어도 — 지난 rejected 를 붙잡지 않는다, CON-010).
 *   no-data   : 구독 아님·관측 없음. 문턱(%)은 두지 않고 헤더 status 를 그대로 쓴다(CON-011).
 */
function evaluateLimits(input: StatusInputs): StatusItem {
  const l = input.limits;
  const detail = {
    five_hour: l.five_hour, seven_day: l.seven_day, window_state: l.window_state, refilled_at: l.refilled_at,
    five_hour_full_at: l.five_hour_full_at, observed_at: l.observed_at,
    source: l.source, sources: l.sources, count_429_1h: l.count_429_1h, last_429_at: l.last_429_at,
  };
  if (l.status === 'rejected') return item('limits', 'error', 'rejected', null, detail);
  if (l.count_429_1h > 0) return item('limits', 'warn', 'throttled', null, detail);
  if (l.status === 'allowed_warning') return item('limits', 'warn', 'warning', null, detail);
  if (l.state === 'ok') return item('limits', 'ok', 'ok', null, detail);
  return item('limits', 'ok', 'no-data', null, detail);
}
