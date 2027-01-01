/**
 * features/topbar/top-status.ts — 상단 고정 줄의 전체 상태·조건 칸 (주 화면 v4 T-1·T-5, 순수)
 *
 * 입력: 기획자 대장이 컨펌한 시안(허브 `.claude/docs/design/spyglass-layout/prototype.js` overall()·conditions()) +
 *   기획자 대장 조건 "T-5 상단 줄은 '괜찮나' 하나 — '3분 전 기록' 은 정상일 때만 회색, 문제면 이유 문구가 그 자리".
 *
 * 책임:
 *  - buildConditions: /api/status 의 문제 항목(훅·프록시·디스크·설정·그래프) + 수집 공백 → 조건 칸 목록(급한 순).
 *    판정(level)은 서버 몫(status/evaluate.ts) — 여기서는 문구·순서·갈 곳만 정한다. 버전은 조건이 아니다(업데이트 배지 T-3).
 *    한도(limits, F04)는 요청 거절(429)만 조건 — 주의·도달은 한도 칸(QuotaChip)이 맡는다.
 *  - buildTopStatus: 전체 상태 한 칸 + 보일 조건 칸. 문제면 가장 급한 이유가 전체 상태의 보조 자리로 가고 칸에서는 빠진다.
 *
 * 의존성: lib/status-api(타입·statusReasonKey), app/app-mode-route(설정 경로).
 * 호출 흐름: TopStatus(useStatus + SSE 연결) → buildTopStatus → 상단 줄 칸
 */
import { statusReasonKey, type StatusItem, type StatusPayload } from '../../lib/status-api';
import { ROUTE_PATHS } from '../../app/app-mode-route';

export type Tone = 'good' | 'warning' | 'danger' | 'neutral';
type TFunc = (key: string, vars?: Record<string, unknown>) => string;
type RelFunc = (ts: number | null | undefined) => string;

export interface Condition {
  /** 항목 id(hooks·proxy·disk·config·graph) 또는 'gap'. */
  id: string;
  tone: 'warning' | 'danger';
  /** 칸 이름 — 짧게. */
  label: string;
  /** 누르면 하는 일 — 「고치기」. */
  todo: string;
  /** 툴팁 — 긴 설명. */
  tip: string;
  /** 누르면 갈 곳(설정의 그 구역). */
  path: string;
}

export interface TopStatusView {
  /** subPath — 보조 자리가 이유일 때 누르면 갈 곳(그 조건의 설정 줄). 정상·연결 끊김 등에는 없다. */
  overall: { tone: Tone; label: string; sub: string | null; subPath?: string; busy?: boolean };
  /** 조건 칸에 보일 것(전체 상태 보조로 올라간 첫 이유는 뺌). 폭에 따라 앞에서 1~2개만 보이고 나머지는 "외 n건". */
  chips: Condition[];
  /** "외 n건" 목록 — 전부. */
  all: Condition[];
}

/** 조건 칸 이름 키 — 리터럴로 둬 언어리소스 검사가 찾는다. 모르는 reason 은 서버 문장(status.<id>.<reason>)을 쓴다. */
const COND_KEYS: Readonly<Record<string, string>> = {
  'hooks.not-registered': 'ui:top.cond.hooks.not-registered',
  'hooks.not-receiving': 'ui:top.cond.hooks.not-receiving',
  'hooks.settings-broken': 'ui:top.cond.hooks.settings-broken',
  'hooks.script-missing': 'ui:top.cond.hooks.script-missing',
  'hooks.profile-incomplete': 'ui:top.cond.hooks.profile-incomplete',
  'hooks.dir-mismatch': 'ui:top.cond.hooks.dir-mismatch',
  'hooks.retired-hooks': 'ui:top.cond.hooks.retired-hooks',
  'proxy.not-installed': 'ui:top.cond.proxy.not-installed',
  'proxy.corrupted': 'ui:top.cond.proxy.corrupted',
  'proxy.bypassed': 'ui:top.cond.proxy.bypassed',
  'config.parse-error': 'ui:top.cond.config.parse-error',
};
/** 「고치기」가 아닌 것. */
const DO_KEYS: Readonly<Record<string, string>> = {
  'hooks.not-registered': 'ui:top.do.connect', 'proxy.not-installed': 'ui:top.do.on', 'proxy.bypassed': 'ui:top.do.see',
  disk: 'ui:top.do.clean', graph: 'ui:top.do.see',
};
const CONDITION_IDS: ReadonlySet<string> = new Set(['hooks', 'proxy', 'disk', 'config', 'graph']);

const pad2 = (n: number): string => String(n).padStart(2, '0');
const hm = (ts: number): string => { const d = new Date(ts); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

/** 길이 → "1시간 52분" · "45분" · "2시간". */
export function formatDuration(ms: number, t: TFunc): string {
  const min = Math.max(1, Math.round(ms / 60000));
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return t('ui:top.duration.m', { m });
  return m === 0 ? t('ui:top.duration.h', { h }) : t('ui:top.duration.hm', { h, m });
}

/** 디스크 여유 → "2.1 GB"(1 GB 아래는 "512 MB"). 단위는 언어와 무관하게 같다. */
export function formatFreeBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  return `${Math.round(bytes / 1e6)} MB`;
}

/** fix 키('settings#hooks') → 경로. 없으면 「연결」이다. 이름 없는 /settings 는 언어와 테마를 연다. 시작하기(F07) 1단계도 같은 길을 쓴다. */
export function pathOf(item: StatusItem): string {
  const fix = item.fix;
  if (fix && fix.startsWith('settings')) {
    const hash = fix.slice('settings'.length);
    return `${ROUTE_PATHS.settings}${hash || '#link'}`;
  }
  return item.id === 'disk' ? `${ROUTE_PATHS.settings}#disk` : `${ROUTE_PATHS.settings}#link`;
}

/** 서버 문장(툴팁) — reason 문구 키에 detail 값을 넘긴다. */
function sentence(item: StatusItem, t: TFunc): string {
  const detail = (item.detail ?? {}) as Record<string, unknown>;
  return Object.keys(detail).length ? t(statusReasonKey(item), detail) : t(statusReasonKey(item));
}

/** 조건 칸 이름(짧게). 시작하기(F07) 1단계 보조 줄도 같은 문구를 쓴다. */
export function labelOf(item: StatusItem, t: TFunc): string {
  if (item.id === 'disk') {
    const free = (item.detail as { freeBytes?: number | null }).freeBytes;
    return typeof free === 'number' ? t('ui:top.cond.disk', { free: formatFreeBytes(free) }) : sentence(item, t);
  }
  if (item.id === 'graph') return t('ui:top.cond.graph');
  const key = COND_KEYS[`${item.id}.${item.reason}`];
  if (!key) return sentence(item, t);
  if (item.id === 'proxy' && item.reason === 'bypassed') {
    return t(key, { count: (item.detail as { bypassedSessions?: number }).bypassedSessions ?? 0 });
  }
  return t(key);
}

/** 조건 칸 목록 — 급한 순(오류 → 주의, 같은 등급은 응답 순서). 수집 공백은 훅 바로 뒤. */
export function buildConditions(status: StatusPayload, t: TFunc, _now?: number): Condition[] {
  const list: Array<Condition & { rank: number; order: number }> = [];
  let order = 0;
  for (const item of status.items) {
    order += 1;
    // 한도(F04)는 요청 거절(429)만 조건 칸 — 주의·도달은 한도 칸이 색으로 말한다(시안 conditions(): throttled 만).
    if (item.id === 'limits') {
      if (item.reason !== 'throttled') continue;
      const d = item.detail as { count_429_1h?: number; last_429_at?: number | null };
      list.push({
        id: 'limits', tone: 'warning',
        label: t('ui:top.cond.limits.throttled', { count: d.count_429_1h ?? 0 }),
        todo: t('ui:top.do.see'),
        tip: typeof d.last_429_at === 'number' ? t('ui:top.cond.limits.throttled-tip', { at: hm(d.last_429_at) }) : sentence(item, t),
        path: pathOf(item), rank: 1, order,
      });
      continue;
    }
    if (!CONDITION_IDS.has(item.id) || item.level === 'ok') continue;
    list.push({
      id: item.id, tone: item.level === 'error' ? 'danger' : 'warning',
      label: labelOf(item, t), todo: t(DO_KEYS[item.id] ?? DO_KEYS[`${item.id}.${item.reason}`] ?? 'ui:top.do.fix'), tip: sentence(item, t), path: pathOf(item),
      rank: item.level === 'error' ? 0 : 1, order,
    });
  }
  if (status.gap) {
    // 공백 자리는 훅 바로 뒤(훅 순서 + 0.5) — 같은 '수집' 이야기라 붙여 둔다.
    const hooksOrder = status.items.findIndex((i) => i.id === 'hooks') + 1.5;
    list.push({
      id: 'gap', tone: 'warning',
      label: t('ui:top.cond.gap', { duration: formatDuration(status.gap.to - status.gap.from, t) }),
      todo: t('ui:top.do.see'),
      tip: t('ui:top.cond.gap-tip', { from: hm(status.gap.from), to: hm(status.gap.to) }),
      path: `${ROUTE_PATHS.settings}#hooks`,
      rank: 1, order: hooksOrder,
    });
  }
  return list
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(({ rank: _r, order: _o, ...c }) => c);
}

/** 전체 상태 + 조건 칸. */
export function buildTopStatus(input: {
  status: StatusPayload | null; connected: boolean; loading: boolean; t: TFunc; rel: RelFunc; now: number;
  /** 마지막으로 받은 기록 시각 — 끊긴 동안 보조 "마지막 기록 n분 전"(메뉴 막대 ① 과 같은 말). */
  lastEventAt?: number | null;
}): TopStatusView {
  const { status, connected, loading, t, rel, now, lastEventAt: lastKnown = null } = input;
  const none = (tone: Tone, label: string): TopStatusView => ({ overall: { tone, label, sub: null }, chips: [], all: [] });
  if (!connected) {
    return {
      overall: { tone: 'danger', label: t('ui:top.overall.offline'), sub: lastKnown ? t('ui:top.last-record-offline', { when: rel(lastKnown) }) : null },
      chips: [], all: [],
    };
  }
  // 확인 중 — 빈 회색 점 대신 진행 표시(busy). 새로 고침 뒤 몇 초 동안 불안하지 않게(#3).
  if (!status && loading) return { overall: { tone: 'neutral', label: t('ui:top.overall.loading'), sub: null, busy: true }, chips: [], all: [] };
  if (!status) return none('neutral', t('ui:top.overall.unreadable'));

  const all = buildConditions(status, t, now);
  const hooks = status.items.find((i) => i.id === 'hooks');
  const lastEventAt = (hooks?.detail as { lastEventAt?: number | null } | undefined)?.lastEventAt ?? null;
  if (status.recordsUnread) return { overall: { tone: 'neutral', label: t('ui:top.overall.unreadable'), sub: null }, chips: all, all };
  if (lastEventAt === null) return { overall: { tone: 'neutral', label: t('ui:top.overall.setup'), sub: null }, chips: all, all };
  if (all.length === 0) {
    return { overall: { tone: 'good', label: t('ui:top.overall.ok'), sub: t('ui:top.last-record', { when: rel(lastEventAt) }) }, chips: [], all };
  }
  const danger = all.some((c) => c.tone === 'danger');
  return {
    overall: { tone: danger ? 'danger' : 'warning', label: t(danger ? 'ui:top.overall.error' : 'ui:top.overall.warn'), sub: all[0].label, subPath: all[0].path },
    chips: all.slice(1),
    all,
  };
}
