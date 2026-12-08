/**
 * features/settings/sheet-logic.ts — 설정 한 장의 줄 판정 (순수 함수)
 *
 * 책임: 상태 API 항목(id·level·reason)과 진단 데이터를 화면 줄(SheetLine)로 바꾼다.
 *   - 문구는 reason → 언어리소스 키(ui:settings-view.sheet.<줄>.<reason>). 모르는 reason 은 level 공통 문구.
 *   - 고치기 버튼은 문제 줄에만, 화면에서 바로 고칠 수 있는 reason 에만 붙인다. 사용자가 해야 하는 일
 *     (Claude Code 다시 시작 등)은 버튼 없이 문구로만 안내한다.
 *   - 판정 자체(어떤 상태가 warn 인지)는 서버가 한다(status-api 계약). 여기서 새로 판정하는 것은 상태 API 에
 *     없는 조건부 줄(Claude Code·수집 도구·관계 그래프)뿐이다.
 *
 * @module features/settings/sheet-logic
 */
import type { StatusLevel, StatusItem } from './status-api';
import type { DiagData, LadybugStatus, VersionKey } from './types';

/** 줄 오른쪽 버튼이 하는 일. 실행은 SettingsSheet 가 맡는다. */
export type FixKind =
  | 'install-hooks'
  | 'install-proxy'
  | 'install-graph'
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
  action?: SheetAction;
}

/** 상대 시각 포매터 — 화면이 i18n 포매터(fmtRelative)를 넘긴다. */
export type RelTime = (ms: number) => string;

const K = 'ui:settings-view.sheet';
export const BREW_UPGRADE = 'brew upgrade spyglass';

/** 줄별로 문구가 있는 reason. 목록에 없는 reason 은 level 공통 문구로 보인다. */
export const KNOWN_REASONS: Record<string, readonly string[]> = {
  version: ['up-to-date', 'checking', 'update-available', 'check-failed', 'restart-required', 'migration-lag'],
  hooks: ['receiving', 'idle', 'profile-incomplete', 'not-registered', 'settings-broken', 'script-missing', 'not-receiving'],
  proxy: ['receiving', 'idle', 'bypassed', 'not-installed', 'corrupted'],
  disk: ['enough', 'unknown', 'low', 'critical'],
  config: ['valid', 'absent', 'parse-error'],
};

const LEVEL_RANK: Record<StatusLevel, number> = { ok: 0, warn: 1, error: 2 };

export function worseLevel(a: StatusLevel, b: StatusLevel): StatusLevel {
  return LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a;
}

export function levelIcon(level: StatusLevel): string {
  return level === 'ok' ? '✓' : level === 'warn' ? '⚠' : '✕';
}

function messageKey(id: string, item: { level: StatusLevel; reason: string }): string {
  return KNOWN_REASONS[id]?.includes(item.reason) ? `${K}.${id}.${item.reason}` : `${K}.level.${item.level}`;
}

function when(ms: number | null | undefined, rel: RelTime): string | undefined {
  return ms ? rel(ms) : undefined;
}

// ── 버전 ─────────────────────────────────────────────────────────────────────

export function versionLine(item: Extract<StatusItem, { id: 'version' }>, rel: RelTime): SheetLine {
  const d = item.detail;
  let action: SheetAction | undefined;
  if (item.reason === 'update-available') {
    if (d.updateChannel === 'brew') action = { kind: 'copy', labelKey: `${K}.action.copy-command`, text: BREW_UPGRADE };
    else if (d.updateChannel !== 'packaged') action = { kind: 'open-update', labelKey: `${K}.action.update` };
  } else if (item.reason === 'check-failed') {
    action = { kind: 'recheck', labelKey: `${K}.action.recheck` };
  }
  // 업데이트 방법은 설치 경로마다 다르다 — brew 는 명령 안내, 데스크톱 앱은 스스로 업데이트한다.
  let key = messageKey('version', item);
  if (item.reason === 'update-available' && d.updateChannel === 'brew') key = `${K}.version.update-available-brew`;
  if (item.reason === 'update-available' && d.updateChannel === 'packaged') key = `${K}.version.update-available-auto`;
  const messageVars = { tag: d.latestTag ?? '', when: when(d.lastCheckedAt, rel) ?? '—', cmd: BREW_UPGRADE };
  return {
    id: 'version',
    level: item.level,
    labelKey: `${K}.version.label`,
    labelVars: { version: d.runningVersion },
    messageKey: key,
    messageVars,
    action,
  };
}

// ── 이벤트 수집(훅)·API 사용량 수집(프록시) ─────────────────────────────────────

const HOOK_FIXABLE = new Set(['profile-incomplete', 'not-registered', 'settings-broken', 'script-missing']);
const PROXY_FIXABLE = new Set(['not-installed', 'corrupted']);

export function hooksLine(item: Extract<StatusItem, { id: 'hooks' }>, rel: RelTime): SheetLine {
  return {
    id: 'hooks',
    level: item.level,
    labelKey: `${K}.hooks.label`,
    messageKey: messageKey('hooks', item),
    messageVars: { when: when(item.detail.lastEventAt, rel) ?? '—' },
    action: item.level !== 'ok' && HOOK_FIXABLE.has(item.reason)
      ? { kind: 'install-hooks', labelKey: `${K}.action.fix` }
      : undefined,
  };
}

export function proxyLine(item: Extract<StatusItem, { id: 'proxy' }>, rel: RelTime): SheetLine {
  return {
    id: 'proxy',
    level: item.level,
    labelKey: `${K}.proxy.label`,
    messageKey: messageKey('proxy', item),
    messageVars: {
      when: when(item.detail.lastRequestAt, rel) ?? '—',
      n: item.detail.bypassedSessions,
    },
    action: item.level !== 'ok' && PROXY_FIXABLE.has(item.reason)
      ? { kind: 'install-proxy', labelKey: `${K}.action.fix` }
      : undefined,
  };
}

// ── 서버(디스크 + 설정 파일 묶음) ───────────────────────────────────────────────

/**
 * 서버 줄 — 화면이 열렸으면 서버는 실행 중이므로 디스크·설정 파일 중 더 나쁜 쪽을 보인다.
 * 둘 다 정상이면 "실행 중 · 데이터 N" (dataSize 는 진단 데이터가 오기 전이면 없음).
 */
export function serverLine(
  disk: Extract<StatusItem, { id: 'disk' }> | null,
  config: Extract<StatusItem, { id: 'config' }> | null,
  formatSize: (bytes: number) => string,
  dataBytes: number | null,
): SheetLine {
  const base = { id: 'config', labelKey: `${K}.server.label` };
  const diskLevel = disk?.level ?? 'ok';
  const configLevel = config?.level ?? 'ok';
  if (diskLevel === 'ok' && configLevel === 'ok') {
    return dataBytes != null
      ? { ...base, level: 'ok', messageKey: `${K}.server.running-size`, messageVars: { size: formatSize(dataBytes) } }
      : { ...base, level: 'ok', messageKey: `${K}.server.running` };
  }
  // 더 나쁜 쪽을 보인다. 같으면 디스크가 먼저(기록이 멈추는 쪽).
  if (disk && LEVEL_RANK[diskLevel] >= LEVEL_RANK[configLevel]) {
    const free = disk.detail.freeBytes;
    return {
      ...base,
      level: disk.level,
      messageKey: messageKey('disk', disk),
      messageVars: { free: free != null ? formatSize(free) : '—' },
    };
  }
  return {
    ...base,
    level: config!.level,
    messageKey: messageKey('config', config!),
    messageVars: { path: config!.detail.path, error: config!.detail.error ?? '' },
  };
}

// ── 상태 API 에 없는, 문제일 때만 보이는 줄 ─────────────────────────────────────

/** 훅 수집 스크립트가 쓰는 외부 도구 — 없으면 이벤트가 안 들어온다. */
const COLLECT_TOOLS: VersionKey[] = ['curl', 'jq'];

/** 명령으로 보이는 설치 안내만 복사 대상으로 쓴다(`# …` 주석형 안내는 제외). */
function commandHint(hint: string): string | undefined {
  const h = hint.trim();
  return h && !h.startsWith('#') ? h : undefined;
}

export function conditionalLines(diag: DiagData | null, ladybug: LadybugStatus | null): SheetLine[] {
  if (!diag) return [];
  const lines: SheetLine[] = [];
  const claude = diag.versions.claude;
  if (!claude.available) {
    const cmd = commandHint(claude.installHint);
    lines.push({
      id: 'claude',
      level: 'error',
      labelKey: `${K}.claude.label`,
      messageKey: `${K}.claude.missing`,
      action: cmd ? { kind: 'copy', labelKey: `${K}.action.copy-command`, text: cmd } : undefined,
    });
  }
  const missingTools = COLLECT_TOOLS.filter((k) => !diag.versions[k].available);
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
  // 관계 그래프 — 정상이면 숨긴다. 엔진이 없으면 설치 버튼, 멈췄으면 자동 재시도 안내만.
  if (ladybug && !ladybug.installed) {
    const canInstall = ladybug.brewAvailable || ladybug.npmAvailable;
    lines.push({
      id: 'graph',
      level: 'warn',
      labelKey: `${K}.graph.label`,
      messageKey: canInstall ? `${K}.graph.missing` : `${K}.graph.missing-no-installer`,
      action: canInstall ? { kind: 'install-graph', labelKey: `${K}.action.fix` } : undefined,
    });
  } else if (diag.graph.circuit?.state !== 'CLOSED' || !diag.graph.sync?.running) {
    lines.push({ id: 'graph', level: 'warn', labelKey: `${K}.graph.label`, messageKey: `${K}.graph.stopped` });
  }
  return lines;
}
