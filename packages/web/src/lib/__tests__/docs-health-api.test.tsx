/**
 * lib/docs-health-api.ts 계약 테스트 — 문서 건강 화면(5.0 HR1·HR2·HR7)이 읽는 GET /api/docs-health
 *
 * 계약(서버): routes/docs-health.ts 머리 주석, hit-rate/service.ts RuleMissesResult, docs-health/overview.ts DocsOverview.
 *  - 지금 main 은 HR2 필드(range·rules·rule_hits·rule_summary)만 준다. 문서 건강 개요(docs·summary·ghost·cleanup)와
 *    broad 표지는 feat/docs-health-merge 가 더한다. K2 auto_invocable 은 아직 없다 → 없어도 깨지지 않는다.
 *  - CON-019: "읽지 못함"(요청 실패·모양 틀림)과 "없음"(규칙 0·문서 0)을 다른 값으로 준다.
 *  - CON-030: 판정 보류(held·unknown) 수를 놓침과 따로 센다.
 *  - 기획 K5: 분모(불림 + 강한 신호 놓침)가 10 미만이면 % 대신 '사례 n/10'. 20턴은 5.1 판정 후보 기준이라 여기서 쓰지 않는다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  parseDocsHealth,
  fetchDocsHealth,
  readDocsHealth,
  COMPUTING_GIVE_UP_MS,
  ruleRatio,
  deriveDocsHealthState,
  useDocsHealth,
  RATE_MIN_CASES,
  type DocsHealthState,
  type DocsHealthQuery,
} from '../docs-health-api';
import { packHealthDocs } from '../../../../types/src/packed-strings';
import { mergedData, ruleOnlyData, docsHealthEnvelope, FIXTURE_FROM, FIXTURE_TO } from '../../test-support/docs-health-fixture';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('parseDocsHealth — 응답 정규화', () => {
  it('합친 뒤 응답(HR2 + 문서 건강 + broad)을 그대로 읽는다', () => {
    const d = parseDocsHealth(mergedData());
    expect(d).not.toBeNull();
    expect(d!.range).toEqual({ from: FIXTURE_FROM, to: FIXTURE_TO });
    expect(d!.rules.map((r) => [r.doc, r.broad])).toEqual([['push', false], ['gchat', true]]);
    expect(d!.rule_hits[0]).toMatchObject({ doc: 'push', called_turns: 4, guided_turns: 1, manual_turns: 25, held_turns: 2, direct_turns: 1, auto_invocable: true });
    expect(d!.rules[0].auto_invocable).toBe(true);
    expect(d!.rule_hits[0].evidence[0]).toEqual({ session_id: 's-1', turn_id: 't-9', at: FIXTURE_TO - 86_400_000, command_excerpt: 'git push origin main' });
    expect(d!.rule_summary).toEqual({ human_turns: 500, instructed_turns: 0, auto_only_turns: 12, unknown_turns: 7, decoded_commands: 140, held_groups: null });
    expect(d!.overview?.docs.map((r) => r.name)).toEqual(['push', 'pm', 'old-report']);
    expect(d!.overview?.docs[0].rule).toEqual({ called_turns: 4, manual_turns: 25, held_turns: 2, compacted_turns: 0, hit_rate: 4 / 29, broad: false });
    expect(d!.overview?.docs[1].actual_models).toEqual([{ model: 'claude-sonnet-5-5', runs: 9 }]);
    expect(d!.overview?.summary).toEqual({ docs: 3, called: 2, unused: 1, unused_90d: 1, ghost_calls: 2, needs_fix: 1 });
    expect(d!.overview?.ghost).toEqual([{ kind: 'skill', name: 'commit-old', calls: 2, last_used_at: FIXTURE_TO - 3 * 86_400_000 }]);
    expect(d!.overview?.cleanup.map((c) => c.reason)).toEqual(['unused-90d', 'ghost']);
  });

  it('지금 main(HR2 만) 응답이면 overview 는 null 이고 나머지는 읽는다 — 읽지 못함이 아니다', () => {
    const d = parseDocsHealth(ruleOnlyData());
    expect(d).not.toBeNull();
    expect(d!.overview).toBeNull();
    expect(d!.rule_hits).toHaveLength(2);
    // broad·auto_invocable·guided_turns 가 없는 서버: 표지 없음(false)·자동 호출 대상(true)·0 으로 읽는다.
    expect(d!.rules.every((r) => r.broad === false && r.auto_invocable === true)).toBe(true);
    expect(d!.rule_hits.every((h) => h.guided_turns === 0 && h.auto_invocable === true)).toBe(true);
  });

  it('문서 행 K2 auto_invocable: 없으면 null, 있으면 그대로(true/false)', () => {
    expect(parseDocsHealth(mergedData())!.overview!.docs[0].auto_invocable).toBe(true);
    expect(parseDocsHealth(mergedData())!.overview!.docs[1].auto_invocable).toBeNull();
    const data = mergedData();
    const docs = data.docs as Array<Record<string, unknown>>;
    docs[0] = { ...docs[0], auto_invocable: false };
    docs[1] = { ...docs[1], auto_invocable: true };
    const d = parseDocsHealth(data)!;
    expect(d.overview!.docs[0].auto_invocable).toBe(false);
    expect(d.overview!.docs[1].auto_invocable).toBe(true);
  });

  it('모양이 틀리면 null', () => {
    expect(parseDocsHealth(null)).toBeNull();
    expect(parseDocsHealth('x')).toBeNull();
    expect(parseDocsHealth({})).toBeNull();
    const { range: _r, ...noRange } = ruleOnlyData();
    expect(parseDocsHealth(noRange)).toBeNull();
    expect(parseDocsHealth({ ...ruleOnlyData(), rules: 'x' })).toBeNull();
    expect(parseDocsHealth({ ...ruleOnlyData(), rule_hits: null })).toBeNull();
    expect(parseDocsHealth({ ...ruleOnlyData(), rule_summary: [] })).toBeNull();
    expect(parseDocsHealth({ ...ruleOnlyData(), range: { from: 'a', to: 1 } })).toBeNull();
    // 문서 건강 필드가 있는데 모양이 틀림 — 옛 서버(필드 없음)와 다르다.
    expect(parseDocsHealth({ ...mergedData(), docs: {} })).toBeNull();
    expect(parseDocsHealth({ ...mergedData(), summary: null })).toBeNull();
  });

  it('행 하나가 틀리면 그 행만 버린다', () => {
    const data = mergedData();
    (data.rules as unknown[]).push({ doc: 3 });
    (data.rule_hits as unknown[]).push({ doc: 'x', kind: 'skill', called_turns: 'many' });
    (data.docs as unknown[]).push({ id: 'nope', name: 'bad' });
    (data.ghost as unknown[]).push({ name: null });
    (data.cleanup as unknown[]).push({ kind: 'skill', name: 'z', reason: 'unknown-reason' });
    const d = parseDocsHealth(data)!;
    expect(d.rules).toHaveLength(2);
    expect(d.rule_hits).toHaveLength(2);
    expect(d.overview!.docs).toHaveLength(3);
    expect(d.overview!.ghost).toHaveLength(1);
    expect(d.overview!.cleanup).toHaveLength(2);
  });

  it('ghost·cleanup 이 빠져도 빈 목록으로 읽는다', () => {
    const { ghost: _g, cleanup: _c, ...rest } = mergedData();
    const d = parseDocsHealth(rest)!;
    expect(d.overview!.ghost).toEqual([]);
    expect(d.overview!.cleanup).toEqual([]);
  });

  it('작업 복사본에만 있는 문서 — 준 순서대로 읽고, 옛 서버면 빈 목록이다', () => {
    const copy_only_docs = [{ kind: 'agent', name: 'a' }, { kind: 'skill', name: 'b' }];
    expect(parseDocsHealth({ ...mergedData(), copy_only_docs })!.overview!.copy_only_docs).toEqual(copy_only_docs);
    expect(parseDocsHealth(mergedData())!.overview!.copy_only_docs).toEqual([]);
  });
});

describe('ruleRatio — 비율 또는 사례 수(기획 K5)', () => {
  it('기준은 10', () => {
    expect(RATE_MIN_CASES).toBe(10);
  });
  it('규칙이 없으면 none, 규칙은 있는데 분모가 0 이면 empty(사례 없음, K5 보강)', () => {
    expect(ruleRatio(null)).toEqual({ kind: 'none' });
    expect(ruleRatio({ called_turns: 0, manual_turns: 0 })).toEqual({ kind: 'empty' });
  });
  it('분모가 10 미만이면 사례 수(사례 6/10)', () => {
    expect(ruleRatio({ called_turns: 4, manual_turns: 2 })).toEqual({ kind: 'count', called: 4, total: 6, needed: 10 });
    expect(ruleRatio({ called_turns: 0, manual_turns: 9 })).toEqual({ kind: 'count', called: 0, total: 9, needed: 10 });
  });
  it('분모가 정확히 10 이면 비율(경계)', () => {
    expect(ruleRatio({ called_turns: 3, manual_turns: 7 })).toEqual({ kind: 'rate', rate: 0.3, called: 3, total: 10 });
  });
  it('분모가 10 이상이면 비율', () => {
    expect(ruleRatio({ called_turns: 4, manual_turns: 25 })).toEqual({ kind: 'rate', rate: 4 / 29, called: 4, total: 29 });
  });
});

describe('deriveDocsHealthState — 화면 상태 판정(기획 6-1 ①~⑦)', () => {
  it('합친 응답: 규칙 있음, 손볼 문서는 서버 needs_fix, 보류 수는 held 합과 출처 모름', () => {
    const s = deriveDocsHealthState(parseDocsHealth(mergedData())!);
    expect(s).toMatchObject({ noRules: false, noMisses: false, needsFix: 1, heldTurns: 2, unknownTurns: 7, noData: false, ghostCalls: 2, cleanupCount: 2, overviewReady: true });
  });

  it('HR2 만 있는 서버: 손볼 문서 수는 broad 가 아니고 자동 호출 대상인 놓침 규칙 수로 센다', () => {
    const data = ruleOnlyData();
    (data.rule_hits as Array<Record<string, unknown>>)[1].broad = true;
    const s = deriveDocsHealthState(parseDocsHealth(data)!);
    expect(s.overviewReady).toBe(false);
    expect(s.needsFix).toBe(1);
    (data.rule_hits as Array<Record<string, unknown>>)[0].auto_invocable = false;
    expect(deriveDocsHealthState(parseDocsHealth(data)!).needsFix).toBe(0);
    expect(s.ghostCalls).toBe(0);
  });

  it('① 규칙이 하나도 없음', () => {
    const s = deriveDocsHealthState(parseDocsHealth({ ...mergedData(), rules: [], rule_hits: [] })!);
    expect(s.noRules).toBe(true);
    expect(s.noMisses).toBe(false);
  });

  it('② 규칙은 있는데 놓침 0', () => {
    const data = ruleOnlyData();
    for (const h of data.rule_hits as Array<Record<string, unknown>>) h.manual_turns = 0;
    const s = deriveDocsHealthState(parseDocsHealth(data)!);
    expect(s.noRules).toBe(false);
    expect(s.noMisses).toBe(true);
    expect(s.needsFix).toBe(0);
  });

  it('사람 턴 20 기준(5.1 판정 후보)은 5.0 화면 상태에 없다 — 표본 크기는 문서별 ruleRatio 가 정한다', () => {
    const s = deriveDocsHealthState(parseDocsHealth({ ...ruleOnlyData(), rule_summary: { human_turns: 6, auto_only_turns: 0, unknown_turns: 0, decoded_commands: 0 } })!);
    expect('smallSample' in s).toBe(false);
  });

  it('데이터 없음: 사람 턴 0 이고 문서도 0', () => {
    const s = deriveDocsHealthState(parseDocsHealth({
      ...mergedData(), rules: [], rule_hits: [], docs: [], ghost: [], cleanup: [],
      summary: { docs: 0, called: 0, unused: 0, unused_90d: 0, ghost_calls: 0, needs_fix: 0 },
      rule_summary: { human_turns: 0, auto_only_turns: 0, unknown_turns: 0, decoded_commands: 0 },
    })!);
    expect(s.noData).toBe(true);
  });
});

// ── fetch·훅 ───────────────────────────────────────────────────────────────
const realFetch = globalThis.fetch;
let urls: string[] = [];

function mockFetch(handler: (url: string) => Response | Promise<Response>): void {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/docs-health')) { urls.push(url); return handler(url); }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
}
const ok = (data: unknown = mergedData()): Response => new Response(JSON.stringify(docsHealthEnvelope(data)), { status: 200 });
// 서버가 Worker 로 계산하는 동안(fix/docs-health-off-main 계약): 값이 없으면 202 computing, 지난 값이면 200 stale.
const computing = (retry: number | null = 1000): Response =>
  new Response(JSON.stringify({ success: true, status: 'computing', ...(retry === null ? {} : { retry_after_ms: retry }) }), { status: 202 });
const stale = (data: unknown = mergedData()): Response =>
  new Response(JSON.stringify({ ...docsHealthEnvelope(data), status: 'stale', retry_after_ms: 1000 }), { status: 200 });

beforeEach(() => { urls = []; });
afterEach(() => { globalThis.fetch = realFetch; });

describe('판정 보류 수 — 서버 held_groups 우선(이중 계산 방지)', () => {
  it('held_groups 가 있으면 그 값 하나', () => {
    const raw = mergedData();
    raw.rule_summary = { ...(raw.rule_summary as object), held_groups: 9 };
    const d = parseDocsHealth(raw)!;
    expect(d.rule_summary.held_groups).toBe(9);
    expect(deriveDocsHealthState(d).heldTotal).toBe(9);
  });
  it('held_groups 가 없거나 숫자가 아니면 규칙별 held 합 + 출처 모름(지금 계산)', () => {
    const d = parseDocsHealth(mergedData())!;
    expect(d.rule_summary.held_groups).toBeNull();
    expect(deriveDocsHealthState(d).heldTotal).toBe(2 + 7);
    const raw = mergedData();
    raw.rule_summary = { ...(raw.rule_summary as object), held_groups: 'x' };
    expect(deriveDocsHealthState(parseDocsHealth(raw)!).heldTotal).toBe(9);
  });
});

describe('fetchDocsHealth', () => {
  it('from·to·project 를 쿼리로 붙인다', async () => {
    mockFetch(() => ok());
    const d = await fetchDocsHealth({ from: 10, to: 20, project: 'hub' });
    expect(d?.overview?.docs).toHaveLength(3);
    const u = new URL(urls[0], 'http://x');
    expect(u.pathname).toBe('/api/docs-health');
    expect(u.searchParams.get('from')).toBe('10');
    expect(u.searchParams.get('to')).toBe('20');
    expect(u.searchParams.get('project')).toBe('hub');
  });

  it('줄인 모양(shape=packed)으로 받아 풀면 옛 모양과 같은 값이다', async () => {
    const raw = mergedData();
    mockFetch(() => ok({ ...raw, docs: packHealthDocs(raw.docs as Parameters<typeof packHealthDocs>[0]) }));
    expect(await fetchDocsHealth({})).toEqual(parseDocsHealth(raw));
    expect(new URL(urls[0], 'http://x').searchParams.get('shape')).toBe('packed');
  });

  it('전체(null·전역 키)와 기간 없음은 기간·프로젝트를 붙이지 않는다 — 서버 기본 30일', async () => {
    mockFetch(() => ok());
    await fetchDocsHealth({ project: null });
    await fetchDocsHealth({ project: '__global__' });
    expect(urls.map((u) => new URL(u, 'http://x').search)).toEqual(['?shape=packed', '?shape=packed']);
  });

  it('HTTP 오류·success:false·모양 틀림·네트워크 오류는 null', async () => {
    mockFetch(() => new Response('x', { status: 500 }));
    expect(await fetchDocsHealth({})).toBeNull();
    mockFetch(() => new Response(JSON.stringify({ success: false, error: 'boom' }), { status: 200 }));
    expect(await fetchDocsHealth({})).toBeNull();
    mockFetch(() => new Response(JSON.stringify({ success: true, data: { nope: 1 } }), { status: 200 }));
    expect(await fetchDocsHealth({})).toBeNull();
    mockFetch(() => { throw new TypeError('network'); });
    expect(await fetchDocsHealth({})).toBeNull();
  });
});

describe('readDocsHealth — 계산 중·지난 값 계약', () => {
  it('202 computing 은 값 없이 계산 중과 다시 읽을 시간', async () => {
    mockFetch(() => computing(800));
    expect(await readDocsHealth({})).toEqual({ kind: 'computing', retryAfterMs: 800, list: null });
  });
  it('retry_after_ms 가 없거나 이상하면 1500ms, 너무 짧거나 길면 500~5000 으로 자른다', async () => {
    mockFetch(() => computing(null));
    expect(await readDocsHealth({})).toEqual({ kind: 'computing', retryAfterMs: 1500, list: null });
    mockFetch(() => computing(10));
    expect(await readDocsHealth({})).toEqual({ kind: 'computing', retryAfterMs: 500, list: null });
    mockFetch(() => computing(60_000));
    expect(await readDocsHealth({})).toEqual({ kind: 'computing', retryAfterMs: 5000, list: null });
  });
  it('200 stale 은 값과 함께 지난 값 표시, status 가 없으면 ready(옛 서버)', async () => {
    mockFetch(() => stale());
    const r = await readDocsHealth({});
    expect(r?.kind).toBe('ready');
    expect(r?.kind === 'ready' && r.stale).toBe(true);
    mockFetch(() => ok());
    const r2 = await readDocsHealth({});
    expect(r2?.kind === 'ready' && r2.stale).toBe(false);
  });
  it('fetchDocsHealth 는 계산 중이면 null(값이 없다), 지난 값이면 그 값', async () => {
    mockFetch(() => computing());
    expect(await fetchDocsHealth({})).toBeNull();
    mockFetch(() => stale());
    expect((await fetchDocsHealth({}))?.overview?.docs).toHaveLength(3);
  });
});

describe('useDocsHealth — 계산 중 다시 읽기', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: DocsHealthState | null = null;
  function Probe({ query }: { query: DocsHealthQuery }): null {
    latest = useDocsHealth(query);
    return null;
  }
  async function flush(): Promise<void> {
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  }
  async function advance(ms: number): Promise<void> {
    await act(async () => { vi.advanceTimersByTime(ms); });
    await flush();
  }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    latest = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it('202 면 계산 중을 유지하다 retry_after_ms 뒤 다시 읽어 ready', async () => {
    let n = 0;
    mockFetch(() => (++n < 3 ? computing(1000) : ok()));
    await act(async () => { root.render(<Probe query={{}} />); });
    await flush();
    expect(latest?.status).toBe('loading');
    await advance(1000);
    expect(latest?.status).toBe('loading');
    await advance(1000);
    expect(latest?.status).toBe('ready');
    expect(urls).toHaveLength(3);
  });

  it('서버가 계산을 포기하는 180초 전에는 먼저 포기하지 않는다', async () => {
    let elapsed = 0;
    mockFetch(() => (elapsed < 170_000 ? computing(5000) : ok()));
    await act(async () => { root.render(<Probe query={{ project: 'slow-compute' }} />); });
    await flush();
    for (; elapsed < 170_000; ) { elapsed += 5000; await advance(5000); }
    expect(latest?.status).toBe('ready');
  });

  it('계산 중이 상한을 넘기면 읽지 못함(무한히 기다리지 않는다)', async () => {
    mockFetch(() => computing(5000));
    // 지난 값 캐시가 없는 기간·프로젝트로 — 캐시가 있으면 그 값을 보인 채 다시 읽기만 멈춘다.
    await act(async () => { root.render(<Probe query={{ project: 'never-computed' }} />); });
    await flush();
    for (let t = 0; t <= COMPUTING_GIVE_UP_MS; t += 5000) await advance(5000);
    expect(latest?.status).toBe('unreadable');
    const before = urls.length;
    await advance(10_000);
    expect(urls).toHaveLength(before);
  });

  it('지난 값(stale)은 값을 보이며 refreshing, 다시 읽어 새 값이 오면 refreshing 끝', async () => {
    let n = 0;
    mockFetch(() => (++n === 1 ? stale() : ok(ruleOnlyData())));
    await act(async () => { root.render(<Probe query={{}} />); });
    await flush();
    expect(latest?.status).toBe('ready');
    expect(latest?.refreshing).toBe(true);
    expect(latest?.data?.overview).not.toBeNull();
    await advance(1000);
    expect(latest?.refreshing).toBe(false);
    expect(latest?.data?.overview).toBeNull();
  });

  it('언마운트하면 예약한 다시 읽기를 하지 않는다', async () => {
    mockFetch(() => computing(1000));
    await act(async () => { root.render(<Probe query={{}} />); });
    await flush();
    act(() => root.unmount());
    root = createRoot(container);
    const before = urls.length;
    await advance(3000);
    expect(urls).toHaveLength(before);
  });
});

describe('useDocsHealth', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: DocsHealthState | null = null;

  function Probe({ query }: { query: DocsHealthQuery }): null {
    latest = useDocsHealth(query);
    return null;
  }
  async function flush(): Promise<void> {
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  }

  beforeEach(() => {
    latest = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('처음엔 계산 중(loading), 응답이 오면 ready', async () => {
    let release: () => void = () => {};
    mockFetch(() => new Promise<Response>((res) => { release = () => res(ok()); }));
    await act(async () => { root.render(<Probe query={{ from: 1, to: 2 }} />); });
    expect(latest?.status).toBe('loading');
    expect(latest?.data).toBeNull();
    await act(async () => { release(); });
    await flush();
    expect(latest?.status).toBe('ready');
    expect(latest?.data?.overview?.docs).toHaveLength(3);
  });

  it('실패하면 unreadable — 빈 결과(ready + 규칙 0)와 다르다(CON-019)', async () => {
    mockFetch(() => new Response('x', { status: 500 }));
    await act(async () => { root.render(<Probe query={{}} />); });
    await flush();
    expect(latest?.status).toBe('unreadable');
    expect(latest?.data).toBeNull();

    mockFetch(() => ok({ ...ruleOnlyData(), rules: [], rule_hits: [] }));
    await act(async () => { latest?.refresh(); });
    await flush();
    expect(latest?.status).toBe('ready');
    expect(latest?.data?.rules).toEqual([]);
  });

  it('기간·프로젝트가 바뀌면 이전 값을 버리고 다시 계산 중', async () => {
    let release: () => void = () => {};
    mockFetch(() => ok());
    await act(async () => { root.render(<Probe query={{ project: 'hub' }} />); });
    await flush();
    expect(latest?.status).toBe('ready');

    mockFetch(() => new Promise<Response>((res) => { release = () => res(ok()); }));
    await act(async () => { root.render(<Probe query={{ project: 'toy' }} />); });
    expect(latest?.status).toBe('loading');
    expect(latest?.data).toBeNull();
    await act(async () => { release(); });
    await flush();
    expect(latest?.status).toBe('ready');
    expect(new URL(urls[urls.length - 1], 'http://x').searchParams.get('project')).toBe('toy');
  });

  it('같은 기간·프로젝트로 다시 열면(뒤로 가기) 지난 값을 바로 보이고 뒤에서 다시 읽는다(직접 대조 #3)', async () => {
    mockFetch(() => ok());
    await act(async () => { root.render(<Probe query={{ from: 7, to: 8, project: 'again' }} />); });
    await flush();
    expect(latest?.status).toBe('ready');
    act(() => root.unmount());
    root = createRoot(container);
    let release: () => void = () => {};
    mockFetch(() => new Promise<Response>((res) => { release = () => res(ok(ruleOnlyData())); }));
    await act(async () => { root.render(<Probe query={{ from: 7, to: 8, project: 'again' }} />); });
    expect(latest?.status).toBe('ready');
    expect(latest?.refreshing).toBe(true);
    expect(latest?.data?.overview).not.toBeNull();
    await act(async () => { release(); });
    await flush();
    expect(latest?.refreshing).toBe(false);
    expect(latest?.data?.overview).toBeNull();
  });

  it('같은 쿼리 객체를 새로 만들어 넘겨도 다시 읽지 않는다', async () => {
    mockFetch(() => ok());
    await act(async () => { root.render(<Probe query={{ from: 1, to: 2, project: 'hub' }} />); });
    await flush();
    await act(async () => { root.render(<Probe query={{ from: 1, to: 2, project: 'hub' }} />); });
    await flush();
    expect(urls).toHaveLength(1);
  });

  it('refresh() 는 보던 값을 둔 채 refreshing 으로 다시 읽는다', async () => {
    let release: () => void = () => {};
    mockFetch(() => ok());
    await act(async () => { root.render(<Probe query={{}} />); });
    await flush();
    mockFetch(() => new Promise<Response>((res) => { release = () => res(ok(ruleOnlyData())); }));
    await act(async () => { latest?.refresh(); });
    expect(latest?.status).toBe('ready');
    expect(latest?.refreshing).toBe(true);
    expect(latest?.data?.overview).not.toBeNull();
    await act(async () => { release(); });
    await flush();
    expect(latest?.refreshing).toBe(false);
    expect(latest?.data?.overview).toBeNull();
  });
});
