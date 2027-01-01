/**
 * top-status.test.ts — 상단 고정 줄의 전체 상태·조건 칸(주 화면 v4 T-1·T-5, 기획자 대장 조건)
 *
 * 단정:
 *  - 조건 칸 = /api/status 에서 문제인 항목(훅·프록시·디스크·설정·그래프) + 수집 공백. 급한 순(오류 → 주의, 같으면 응답 순서).
 *    버전(업데이트 있음)은 조건이 아니다 — 업데이트 배지 한 곳(T-3).
 *  - 칸 이름은 짧게(시안: 훅 미등록 · 프록시 꺼짐 · 수집 공백 1시간 52분 · 디스크 여유 2.1 GB · 관계 그래프 멈춤), 긴 설명은 툴팁.
 *  - 누르면 설정의 그 구역(fix 키 → /settings#…).
 *  - 전체 상태(T-5 "괜찮나" 하나): 정상이면 회색 보조 "○ 기록"(마지막 수집 시각). 문제면 그 자리에 가장 급한 이유가 들어가고,
 *    그 항목은 조건 칸에서 빠진다(같은 말을 두 번 하지 않게). 연결 끊김·확인 중·읽지 못함·첫 기록 대기는 보조 없음.
 */
import { describe, it, expect } from 'vitest';
import { buildConditions, buildTopStatus, formatDuration, formatFreeBytes } from '../top-status';
import type { StatusPayload } from '../../../lib/status-api';

const NOW = new Date(2026, 11, 11, 10, 42).getTime();
const t = (k: string, v?: Record<string, unknown>): string => (v ? `${k}${JSON.stringify(v)}` : k);
const rel = (ts: number | null | undefined): string => (ts ? `${Math.round((NOW - ts) / 60000)}m` : '');

function status(over: Partial<StatusPayload> = {}, items: Partial<Record<string, { level: string; reason: string; detail?: object }>> = {}): StatusPayload {
  const base: Record<string, { level: string; reason: string; detail: object; fix: string | null }> = {
    version: { level: 'ok', reason: 'up-to-date', detail: {}, fix: 'settings#version' },
    hooks: { level: 'ok', reason: 'receiving', detail: { lastEventAt: NOW - 3 * 60000 }, fix: 'settings#hooks' },
    proxy: { level: 'ok', reason: 'receiving', detail: {}, fix: 'settings#proxy' },
    disk: { level: 'ok', reason: 'enough', detail: { freeBytes: 248e9 }, fix: null },
    config: { level: 'ok', reason: 'valid', detail: {}, fix: 'settings#config' },
  };
  for (const [id, v] of Object.entries(items)) base[id] = { ...base[id], ...v, detail: { ...(base[id]?.detail ?? {}), ...(v?.detail ?? {}) }, fix: base[id]?.fix ?? null };
  return {
    overall: 'ok', checkedAt: NOW, today: { sessions: 3 }, gap: null,
    items: Object.entries(base).map(([id, v]) => ({ id, ...v })) as StatusPayload['items'],
    ...over,
  };
}

describe('formatDuration · formatFreeBytes', () => {
  it('공백 길이는 시간·분, 디스크 여유는 GB 소수 한 자리(1 GB 아래는 MB)', () => {
    expect(formatDuration(112 * 60000, t)).toBe('ui:top.duration.hm{"h":1,"m":52}');
    expect(formatDuration(45 * 60000, t)).toBe('ui:top.duration.m{"m":45}');
    expect(formatDuration(120 * 60000, t)).toBe('ui:top.duration.h{"h":2}');
    expect(formatFreeBytes(2.1e9)).toBe('2.1 GB');
    expect(formatFreeBytes(512e6)).toBe('512 MB');
  });
});

describe('buildConditions — 조건 칸', () => {
  it('정상이면 없다, 업데이트 있음(버전 주의)도 조건이 아니다', () => {
    expect(buildConditions(status({}, { version: { level: 'warn', reason: 'update-available' } }), t, NOW)).toEqual([]);
  });

  it('급한 순 — 오류 먼저, 같은 등급은 응답 순서, 수집 공백은 훅 다음', () => {
    const s = status({ gap: { from: NOW - 7 * 3600e3, to: NOW - 7 * 3600e3 + 112 * 60000 } }, {
      hooks: { level: 'error', reason: 'not-registered' },
      proxy: { level: 'warn', reason: 'not-installed' },
      disk: { level: 'error', reason: 'critical', detail: { freeBytes: 2.1e9 } },
    });
    const c = buildConditions(s, t, NOW);
    expect(c.map((x) => [x.id, x.tone])).toEqual([['hooks', 'danger'], ['disk', 'danger'], ['gap', 'warning'], ['proxy', 'warning']]);
    expect(c[0]).toMatchObject({ label: 'ui:top.cond.hooks.not-registered', path: '/settings#hooks' });
    expect(c[0].tip.startsWith('ui:status.hooks.not-registered')).toBe(true);
    expect(c[1].label).toBe('ui:top.cond.disk{"free":"2.1 GB"}');
    expect(c[2].label).toBe('ui:top.cond.gap{"duration":"ui:top.duration.hm{\\"h\\":1,\\"m\\":52}"}');
    expect(c[2].path).toBe('/settings#hooks');
  });

  it('그래프 멈춤·설정 파일 오류도 조건, 디스크는 fix 가 없어도 「저장 공간」으로', () => {
    const s = status({}, { config: { level: 'warn', reason: 'parse-error' } });
    s.items.push({ id: 'graph', level: 'warn', reason: 'unreadable', fix: 'settings#graph', detail: {} } as StatusPayload['items'][number]);
    expect(buildConditions(s, t, NOW).map((x) => x.label)).toEqual(['ui:top.cond.config.parse-error', 'ui:top.cond.graph']);
    const d = buildConditions(status({}, { disk: { level: 'warn', reason: 'low', detail: { freeBytes: 2e9 } } }), t, NOW);
    expect(d[0].path).toBe('/settings#disk');
  });
});

describe('buildTopStatus — 전체 상태(T-5)', () => {
  const base = { connected: true, loading: false, t, rel, now: NOW };

  it('정상 — 초록 "정상" + 회색 "○ 기록", 조건 칸 없음', () => {
    expect(buildTopStatus({ ...base, status: status() })).toEqual({
      overall: { tone: 'good', label: 'ui:top.overall.ok', sub: 'ui:top.last-record{"when":"3m"}' },
      chips: [], all: [],
    });
  });

  it('문제 — 보조 자리에 가장 급한 이유, 그 항목은 칸에서 빠진다', () => {
    const r = buildTopStatus({ ...base, status: status({}, { hooks: { level: 'error', reason: 'not-registered' }, proxy: { level: 'warn', reason: 'not-installed' } }) });
    expect(r.overall).toEqual({ tone: 'danger', label: 'ui:top.overall.error', sub: 'ui:top.cond.hooks.not-registered', subPath: '/settings#hooks' });
    expect(r.chips.map((c) => c.id)).toEqual(['proxy']);
    expect(r.all.map((c) => c.id)).toEqual(['hooks', 'proxy']);
  });

  it('주의만 — 노랑 "확인 필요"', () => {
    const r = buildTopStatus({ ...base, status: status({}, { proxy: { level: 'warn', reason: 'not-installed' } }) });
    expect(r.overall).toMatchObject({ tone: 'warning', label: 'ui:top.overall.warn', sub: 'ui:top.cond.proxy.not-installed' });
  });

  it('연결 끊김 · 확인 중 · 읽지 못함 — 보조 없음, 조건 칸 없음', () => {
    expect(buildTopStatus({ ...base, connected: false, status: status() })).toEqual({ overall: { tone: 'danger', label: 'ui:top.overall.offline', sub: null }, chips: [], all: [] });
    expect(buildTopStatus({ ...base, loading: true, status: null }).overall).toEqual({ tone: 'neutral', label: 'ui:top.overall.loading', sub: null, busy: true });
    expect(buildTopStatus({ ...base, status: null }).overall).toEqual({ tone: 'neutral', label: 'ui:top.overall.unreadable', sub: null });
  });

  it('첫 기록 대기(기록 0건) — 회색, 조건 칸은 그대로(훅 미등록이면 그 칸)', () => {
    const r = buildTopStatus({ ...base, status: status({}, { hooks: { level: 'error', reason: 'not-registered', detail: { lastEventAt: null } } }) });
    expect(r.overall).toEqual({ tone: 'neutral', label: 'ui:top.overall.setup', sub: null });
    expect(r.chips.map((c) => c.id)).toEqual(['hooks']);
  });
});

describe('한도 항목(F04, /api/status limits) — 조건 칸에는 요청 거절(429)만', () => {
  const withLimits = (reason: string, detail: object = {}) => {
    const s = status();
    s.items.push({ id: 'limits', level: reason === 'rejected' ? 'error' : reason === 'ok' || reason === 'no-data' ? 'ok' : 'warn', reason, fix: 'settings#limits', detail } as StatusPayload['items'][number]);
    return s;
  };
  it('요청 거절은 주의 칸 "요청 거절 n번"', () => {
    const c = buildConditions(withLimits('throttled', { count_429_1h: 3, last_429_at: new Date(2026, 11, 11, 10, 19).getTime() }), t, NOW);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ id: 'limits', tone: 'warning', label: 'ui:top.cond.limits.throttled{"count":3}', path: '/settings#limits' });
    expect(c[0].tip).toBe('ui:top.cond.limits.throttled-tip{"at":"10:19"}');
  });
  it('주의·도달·정상·값 없음은 조건 칸이 아니다 — 한도 칸이 맡는다(전체 상태도 바꾸지 않음)', () => {
    for (const r of ['warning', 'rejected', 'ok', 'no-data']) {
      expect(buildConditions(withLimits(r), t, NOW)).toEqual([]);
      expect(buildTopStatus({ connected: true, loading: false, t, rel, now: NOW, status: withLimits(r) }).overall.tone).toBe('good');
    }
  });
});

describe('T-5 끊김·확인 중(5.0.0 결정 msg_9dc6ab7fb204)', () => {
  const base = { loading: false, t, rel, now: NOW };
  it('끊기면 마지막으로 받은 기록 시각을 보조로 — "마지막 기록 n분 전"(메뉴 막대 ① 과 같은 말)', () => {
    const r = buildTopStatus({ ...base, connected: false, status: null, lastEventAt: NOW - 3 * 60000 });
    expect(r.overall).toEqual({ tone: 'danger', label: 'ui:top.overall.offline', sub: 'ui:top.last-record-offline{"when":"3m"}' });
  });
  it('끊겼는데 기록 시각을 모르면 보조 없음', () => {
    expect(buildTopStatus({ ...base, connected: false, status: null, lastEventAt: null }).overall.sub).toBeNull();
  });
  it('확인 중이면 busy — 빈 점 대신 진행 표시', () => {
    expect(buildTopStatus({ ...base, connected: true, loading: true, status: null }).overall).toEqual({ tone: 'neutral', label: 'ui:top.overall.loading', sub: null, busy: true });
  });
});

it('할 일과 갈 곳 — 무엇을 누르면 어디가 열리는지 함께 준다', () => {
  const first = (id: string, reason: string, detail = {}) => buildConditions(status({}, { [id]: { level: 'error', reason, detail } }), t)[0]!;
  expect([first('hooks', 'not-registered'), first('hooks', 'not-receiving'), first('proxy', 'not-installed'), first('disk', 'critical', { freeBytes: 2e9 })].map(({ todo, path }) => [todo, path])).toEqual([
    ['ui:top.do.connect', '/settings#hooks'], ['ui:top.do.fix', '/settings#hooks'], ['ui:top.do.on', '/settings#proxy'], ['ui:top.do.clean', '/settings#disk'],
  ]);
});
