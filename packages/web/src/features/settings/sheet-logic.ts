/**
 * features/settings/sheet-logic.ts — 설정 한 장의 줄 판정 (순수 함수)
 *
 * 책임: 상태 API 항목(id·level·reason)과 진단 데이터를 화면 줄(SheetLine)로 바꾼다.
 *   - "무엇이 문제인가" 문구는 대시보드 상태 한 줄과 같은 키(lib/status-api statusReasonKey →
 *     ui:status.<id>.<reason>)를 쓴다. 변수는 detail 을 그대로 넘긴다(대시보드와 같은 방식).
 *   - 설정 화면에만 있는 "무엇을 하면 되나·근거 값"(마지막 이벤트 시각, 업데이트 명령, 남은 공간 등)은
 *     ui:settings-view.sheet.hint.<id>.<reason> 로 문구 옆에 붙인다.
 *   - 모르는 reason 은 level 공통 문구(ui:settings-view.sheet.level.<level>).
 *   - 고치기 버튼은 문제 줄에만, 화면에서 바로 고칠 수 있는 reason 에만 붙인다. 사용자가 해야 하는 일
 *     (Claude Code 다시 시작 등)은 버튼 없이 hint 문구로만 안내한다.
 *   - 판정 자체(어떤 상태가 warn 인지)는 서버가 한다(상태 API 계약). 여기서 새로 판정하는 것은 상태 API 에
 *     없는 조건부 줄(Claude Code·수집 도구·관계 그래프)뿐이다.
 *
 * @module features/settings/sheet-logic
 */
import { statusReasonKey, type StatusItem, type StatusLevel } from '../../lib/status-api';
import type { DiagData, LadybugStatus, VersionKey } from './types';
import type { DiagnosticId, DiagnosticItem } from '../../lib/status-api';

/** 줄 오른쪽 버튼이 하는 일. 실행은 SettingsSheet 가 맡는다. */
export type FixKind =
  | 'install-hooks'
  | 'install-proxy'
  | 'install-graph'
  | 'restart-graph'
  | 'open-update'
  | 'copy'
  | 'recheck';

export interface SheetAction {
  kind: FixKind;
  labelKey: string;
  /** copy 일 때 복사할 텍스트. */
  text?: string;
}

export interface SheetLine {
  /** React key 겸 DOM 앵커 id(상태 API fix 키 `settings#<id>` 의 구역 이름). */
  id: string;
  level: StatusLevel;
  labelKey: string;
  /** 줄 라벨에 들어갈 값(버전 줄의 버전 번호 등). */
  labelVars?: Record<string, unknown>;
  messageKey: string;
  messageVars?: Record<string, unknown>;
  /** 문구 옆에 붙는 할 일·근거 값(설정 화면 전용). */
  hintKey?: string;
  hintVars?: Record<string, unknown>;
  action?: SheetAction;
}

/** 상대 시각 포매터 — 화면이 i18n 포매터(fmtRelative)를 넘긴다. */
export type RelTime = (ms: number) => string;

const K = 'ui:settings-view.sheet';

/** ui:status.<id>.<reason> 문구가 있는 reason(상태 API 계약 판정표). 그 밖은 level 공통 문구. */
export const KNOWN_REASONS: Record<string, readonly string[]> = {
  version: ['up-to-date', 'checking', 'update-available', 'check-failed'],
  hooks: ['receiving', 'idle', 'profile-incomplete', 'not-registered', 'settings-broken', 'script-missing', 'not-receiving', 'dir-mismatch', 'retired-hooks'],
  proxy: ['receiving', 'idle', 'bypassed', 'not-installed', 'corrupted'],
  disk: ['enough', 'unknown', 'low', 'critical'],
  config: ['valid', 'absent', 'parse-error'],
  // 상태 한 줄 전용(P2) — 설정 한 장은 이 항목 대신 진단(diag.graph)의 그래프 줄을 그린다(conditionalLines).
  graph: ['ready', 'unreadable'],
  // 상태 한 줄·메뉴 막대 전용(F04, ADR-003 결정 1). "한도 도달" 은 rejected 뿐, 일반 429 는 throttled "요청 거절 n번"(CON-009).
  limits: ['ok', 'no-data', 'warning', 'throttled', 'rejected'],
};

/** 설정 화면이 문구 옆에 붙이는 hint 가 있는 reason. 키: ui:settings-view.sheet.hint.<id>.<reason>. */
export const HINT_REASONS: Record<string, readonly string[]> = {
  version: ['check-failed', 'up-to-date'],
  hooks: ['receiving', 'not-receiving', 'settings-broken', 'not-registered'],
  proxy: ['receiving', 'bypassed'],
  disk: ['low', 'critical'],
  config: ['parse-error'],
};

const LEVEL_RANK: Record<StatusLevel, number> = { ok: 0, warn: 1, error: 2 };

export function worseLevel(a: StatusLevel, b: StatusLevel): StatusLevel {
  return LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a;
}

/** 공용 문구 키(+detail 변수)와, 설정 화면 hint 키. hintReason 을 주면 reason 대신 그 이름으로 hint 를 찾는다. */
function texts(
  item: StatusItem,
  extra: Record<string, unknown> = {},
  hintReason: string = item.reason,
): Pick<SheetLine, 'messageKey' | 'messageVars' | 'hintKey' | 'hintVars'> {
  const known = KNOWN_REASONS[item.id]?.includes(item.reason);
  const vars = { ...(item.detail as Record<string, unknown>), ...extra };
  const hasHint = HINT_REASONS[item.id]?.includes(hintReason);
  return {
    messageKey: known ? statusReasonKey(item) : `${K}.level.${item.level}`,
    messageVars: vars,
    ...(hasHint ? { hintKey: `${K}.hint.${item.id}.${hintReason}`, hintVars: vars } : {}),
  };
}

function when(ms: number | null | undefined, rel: RelTime): string {
  return ms ? rel(ms) : '—';
}

// ── 버전 ─────────────────────────────────────────────────────────────────────

/**
 * 버전 줄 — 업데이트가 있으면(update-available) 설치 방식과 상관없이 [업데이트] 가 확인 창을 연다(update-flow-plan 5-1).
 *   무엇을 할지(서버 설치·앱·명령 복사)는 확인 창이 정한다. 확인 실패는 [다시 확인].
 */
export function versionLine(item: StatusItem<'version'>, rel: RelTime): SheetLine {
  const d = item.detail;
  let action: SheetAction | undefined;
  if (item.reason === 'update-available') {
    action = { kind: 'open-update', labelKey: `${K}.action.update` };
  } else if (item.reason === 'check-failed') {
    action = { kind: 'recheck', labelKey: `${K}.action.recheck` };
  }
  // 업데이트 있음: 상단 줄은 '업데이트 있음 · v' 한 문구(status.version.update-available)지만, 설정은 값·설명 두 칸으로 나눈다(5.0.0 설정 최소안 ①).
  // 최신: 값 '최신 버전' / 설명 'n분 전 확인'(5.2 R8). 확인한 적이 없으면(시각 없음) 설명 칸을 비운다.
  const hint = item.reason === 'up-to-date' && !d.lastCheckedAt;
  const split = item.reason === 'update-available'
    ? { messageKey: `${K}.version.update-available`, hintKey: `${K}.version.update-version`, hintVars: { updateVersion: d.updateVersion ?? '' } }
    : {};
  return {
    id: 'version',
    level: item.level,
    labelKey: `${K}.version.label`,
    labelVars: { version: d.runningVersion ?? '' },
    ...texts(item, { when: when(d.lastCheckedAt, rel) }),
    ...(hint ? { hintKey: undefined, hintVars: undefined } : {}),
    ...split,
    action,
  };
}

// ── 이벤트 수집(훅)·API 사용량 수집(프록시) ─────────────────────────────────────

// settings-broken 은 고치기가 없다 — 깨진 settings.json 을 spyglass 가 고쳐 쓰면 다른 설정이 사라져서, 직접 고치라고만 안내한다(doctor 와 같은 기준).
const HOOK_FIXABLE = new Set(['profile-incomplete', 'not-registered', 'script-missing', 'dir-mismatch', 'retired-hooks']);
const PROXY_FIXABLE = new Set(['not-installed', 'corrupted']);

export function hooksLine(item: StatusItem<'hooks'>, rel: RelTime): SheetLine {
  return {
    id: 'hooks',
    level: item.level,
    labelKey: `${K}.hooks.label`,
    ...texts(item, { when: when(item.detail.lastEventAt, rel) }),
    action: item.level !== 'ok' && HOOK_FIXABLE.has(item.reason)
      ? { kind: 'install-hooks', labelKey: `${K}.action.fix` }
      : undefined,
  };
}

export function proxyLine(item: StatusItem<'proxy'>, rel: RelTime): SheetLine {
  return {
    id: 'proxy',
    level: item.level,
    labelKey: `${K}.proxy.label`,
    ...texts(item, { when: when(item.detail.lastRequestAt, rel) }),
    action: item.level !== 'ok' && PROXY_FIXABLE.has(item.reason)
      ? { kind: 'install-proxy', labelKey: `${K}.action.fix` }
      : undefined,
  };
}

// ── 서버(디스크 + 설정 파일 묶음) ───────────────────────────────────────────────

/**
 * 서버 줄 — 화면이 열렸으면 서버는 실행 중이므로 디스크·설정 파일 중 더 나쁜 쪽을 보인다.
 * 둘 다 정상이면 "실행 중 · 저장 공간 N" — N 은 저장 공간 묶음의 「사용」과 같은 전체 한 값이다(5.2 R8: 이름만 다른
 *   두 번째 용량 「데이터」(DB 본체 + 그래프)를 두지 않는다). 저장 공간 응답이 오기 전이면 없다.
 */
export function serverLine(
  disk: StatusItem<'disk'> | null,
  config: StatusItem<'config'> | null,
  formatSize: (bytes: number) => string,
  storageBytes: number | null,
): SheetLine {
  const base = { id: 'config', labelKey: `${K}.server.label` };
  const diskLevel = disk?.level ?? 'ok';
  const configLevel = config?.level ?? 'ok';
  if (diskLevel === 'ok' && configLevel === 'ok') {
    return storageBytes != null
      // 값 '실행 중' / 설명 '저장 공간 n' — 가운데점으로 잇지 않고 칸을 나눈다(5.0.0 설정 최소안 ①).
      ? { ...base, level: 'ok', messageKey: `${K}.server.running`, hintKey: `${K}.server.storage-size`, hintVars: { size: formatSize(storageBytes) } }
      : { ...base, level: 'ok', messageKey: `${K}.server.running` };
  }
  // 더 나쁜 쪽을 보인다. 같으면 디스크가 먼저(기록이 멈추는 쪽).
  if (disk && LEVEL_RANK[diskLevel] >= LEVEL_RANK[configLevel]) {
    const free = disk.detail.freeBytes;
    return { ...base, level: disk.level, ...texts(disk, { free: free != null ? formatSize(free) : '—' }) };
  }
  const c = config!;
  return { ...base, level: c.level, ...texts(c, { path: c.detail.path ?? '', error: c.detail.error ?? '' }) };
}

// ── 상태 API 에 없는, 문제일 때만 보이는 줄 ─────────────────────────────────────

/** 훅 수집 스크립트가 쓰는 외부 도구 — 없으면 이벤트가 안 들어온다. jq 는 쓰지 않는다(hooks/spyglass-collect.sh). */
const COLLECT_TOOLS: VersionKey[] = ['curl'];

/** 명령으로 보이는 설치 안내만 복사 대상으로 쓴다(`# …` 주석형 안내는 제외). */
function commandHint(hint: string): string | undefined {
  const h = hint.trim();
  return h && !h.startsWith('#') ? h : undefined;
}

/**
 * 상태 API 에 없는, 문제일 때만 보이는 줄(Claude Code·curl 없음, 관계 그래프).
 * @param hookEventSeen 훅 이벤트를 받은 적이 있는가 — 있으면 Claude Code 와 curl 은 훅이 도는 셸에 있다는 증거라
 *   도구 없음 줄을 만들지 않는다. 도구 확인은 서버 PATH 기준이라 brew 서비스·데스크톱 앱 서버에서는
 *   사용자 셸에만 있는 claude(~/.local/bin 등)를 못 찾아 오경보를 냈다. 같은 이유로 상태 한 줄에는 도구 칸을 두지 않는다.
 */
export function conditionalLines(diag: DiagData | null, ladybug: LadybugStatus | null, hookEventSeen = false): SheetLine[] {
  if (!diag) return [];
  const lines: SheetLine[] = [];
  const claude = diag.versions.claude;
  if (!claude.available && !hookEventSeen) {
    const cmd = commandHint(claude.installHint);
    lines.push({
      id: 'claude',
      level: 'error',
      labelKey: `${K}.claude.label`,
      messageKey: `${K}.claude.missing`,
      hintKey: `${K}.claude.missing-hint`,
      action: cmd ? { kind: 'copy', labelKey: `${K}.action.copy-command`, text: cmd } : undefined,
    });
  }
  const missingTools = hookEventSeen ? [] : COLLECT_TOOLS.filter((k) => !diag.versions[k].available);
  if (missingTools.length > 0) {
    const cmds = missingTools.map((k) => commandHint(diag.versions[k].installHint)).filter((c): c is string => !!c);
    lines.push({
      id: 'tools',
      level: 'warn',
      labelKey: `${K}.tools.label`,
      messageKey: `${K}.tools.missing`,
      messageVars: { tools: missingTools.join(', ') },
      action: cmds.length > 0 ? { kind: 'copy', labelKey: `${K}.action.copy-command`, text: cmds.join('\n') } : undefined,
    });
  }
  // 그래프를 쓰지 않는 서버(설치본)는 줄을 두지 않는다.
  if (diag.graph.client?.state === 'off') return lines;
  // 관계 그래프 — 늘 한 줄(5.0.1 대조 ST2, 시안 진단 카드 첫 줄). 정상이면 '정상 / 동기화 중', 엔진이 없으면 설치 버튼,
  //   멈췄으면 [다시 시작](확인 한 번 — SettingsSheet).
  //   회로가 열리면 1시간 뒤에야 저절로 다시 시도하고, 동기화가 서 있으면 서버를 다시 띄울 때까지 멈춘 채라 버튼을 둔다.
  if (ladybug && !ladybug.installed) {
    const canInstall = ladybug.brewAvailable || ladybug.npmAvailable;
    lines.push({
      id: 'graph',
      level: 'warn',
      labelKey: `${K}.graph.label`,
      messageKey: canInstall ? `${K}.graph.missing` : `${K}.graph.missing-no-installer`,
      action: canInstall ? { kind: 'install-graph', labelKey: `${K}.action.fix` } : undefined,
    });
  } else if (diag.graph.circuit?.state !== 'CLOSED' || !diag.graph.sync?.running || diag.graph.client?.state === 'failed') {
    // 클라이언트를 열지 못하면(failed) 회로·동기화가 정상으로 보여도 그래프는 빈 결과만 준다 — 예전엔 이 줄이 숨었다(P2).
    //   [다시 시작]이 클라이언트를 닫고 새로 연다(storage-graph restartGraphSyncWorker).
    lines.push({
      id: 'graph',
      level: 'warn',
      labelKey: `${K}.graph.label`,
      messageKey: `${K}.graph.stopped`,
      hintKey: `${K}.graph.stopped-hint`,
      action: { kind: 'restart-graph', labelKey: `${K}.action.restart` },
    });
  } else if (diag.graph.sync.rebuild) {
    // 열 수 없던 그래프를 원본에서 다시 만드는 중 — 저절로 끝나므로 단추를 두지 않는다. 몇 시간 걸릴 수 있어 얼마나 됐는지 보인다.
    lines.push({
      id: 'graph',
      level: 'ok',
      labelKey: `${K}.graph.label`,
      messageKey: `${K}.graph.rebuilding`,
      messageVars: { percent: diag.graph.sync.rebuild.percent },
      hintKey: `${K}.graph.rebuilding-hint`,
    });
  } else {
    lines.push({ id: 'graph', level: 'ok', labelKey: `${K}.graph.label`, messageKey: `${K}.graph.ok`, hintKey: `${K}.graph.ok-hint` });
  }
  return lines;
}

/** 대표 색이 될 수 있는 고치기 — 사용자 파일·서버를 고친다. 업데이트·다시 확인·복사는 보조 단추. */
const PRIMARY_FIX_KINDS: ReadonlySet<string> = new Set(['install-hooks', 'install-proxy', 'install-graph', 'restart-graph']);

/**
 * 화면당 대표 색 단추 하나(주 화면 v4 S8 — "설정에 대표 색 버튼 넷 → 가장 급한 [고치기] 하나"). 보이는 순서대로
 * 오류 줄의 고치기가 먼저, 없으면 주의 줄의 고치기. 고칠 것이 없으면 null(대표 색 단추 없음).
 */
export function primaryFixLine(lines: readonly SheetLine[]): string | null {
  for (const level of ['error', 'warn'] as const) {
    const hit = lines.find((l) => l.level === level && l.action && PRIMARY_FIX_KINDS.has(l.action.kind));
    if (hit) return hit.id;
  }
  return null;
}

// ── 수집기 자기 진단 줄 (4.17 F11, 시안 설정 › 진단 'API 응답'·'한도 정보') ─────────────────────
/** 서버 reason 중 문구가 있는 것. 그 밖은 맨 뒤의 문구로 그린다(모르는 판정을 정상처럼 보이지 않게). */
const DIAGNOSTIC_REASONS: Record<DiagnosticId, readonly string[]> = {
  'api-errors': ['normal', 'no-requests', 'errors', 'unreadable'],
  'limit-headers': ['reading', 'no-responses', 'no-subscription', 'not-read', 'unreadable'],
  cleanup: ['failed'],
};
const DIAGNOSTIC_KEY: Record<DiagnosticId, string> = { 'api-errors': 'api', 'limit-headers': 'limit', cleanup: 'cleanup' };
const DIAGNOSTIC_HINTS: Record<DiagnosticId, readonly string[]> = { 'api-errors': ['hint'], 'limit-headers': ['reading-hint', 'not-read-hint'], cleanup: ['hint'] };

/** 진단 줄이 쓰는 문구 키(접두 `ui:settings-view.sheet.diag.` 뒤) — 미사용 키 검사(locale-unused-keys.test)가 읽는다. */
export const DIAGNOSTIC_LINE_KEYS: readonly string[] = (Object.keys(DIAGNOSTIC_KEY) as DiagnosticId[]).flatMap((id) => {
  const short = DIAGNOSTIC_KEY[id];
  return ['label', ...DIAGNOSTIC_REASONS[id], ...DIAGNOSTIC_HINTS[id]].map((k) => `${short}.${k}`);
});

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * 진단 항목 → 설정 줄. 줄 id 는 서버 id 그대로(앵커). 고칠 버튼은 없다(진단 정보 복사로 알린다).
 *  - API 응답: 문구 '429 n건'(errors), hint '최근 1시간 5xx n건' — 429 와 5xx 를 따로 보인다(429 는 한도 도달이 아니다, CON-009).
 *  - 자동 정리: 이어서 실패했을 때만 오는 항목. 횟수와 마지막 오류를 그대로 보인다.
 *  - 한도 정보: not-read 만 주의. no-subscription 은 API 키 사용자라 정상 톤(ADR-003 결정 4).
 */
export function diagnosticLines(items: readonly DiagnosticItem[]): SheetLine[] {
  return items.map((d) => {
    const short = DIAGNOSTIC_KEY[d.id];
    const reason = DIAGNOSTIC_REASONS[d.id].includes(d.reason) ? d.reason : DIAGNOSTIC_REASONS[d.id].at(-1)!;
    const line: SheetLine = {
      id: d.id,
      level: d.level,
      labelKey: `${K}.diag.${short}.label`,
      messageKey: `${K}.diag.${short}.${reason}`,
    };
    if (d.id === 'api-errors') {
      if (reason === 'errors') line.messageVars = { count: num(d.detail.rateLimited) };
      if (reason === 'errors' || reason === 'normal') {
        line.hintKey = `${K}.diag.api.hint`;
        line.hintVars = { count: num(d.detail.serverErrors) };
      }
    } else if (d.id === 'cleanup') {
      line.messageVars = { count: num(d.detail.count) };
      line.hintKey = `${K}.diag.cleanup.hint`;
      line.hintVars = { error: String(d.detail.error ?? '') };
    } else if (reason === 'reading') {
      line.hintKey = `${K}.diag.limit.reading-hint`;
      line.hintVars = { count: num(d.detail.withHeaders) };
    } else if (reason === 'not-read') {
      line.hintKey = `${K}.diag.limit.not-read-hint`;
    }
    return line;
  });
}
