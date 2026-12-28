/**
 * 문서 건강 5.1 패널 — 히트율 칸(K1·K5·K10)·판정 카드(K4)·상태 변형·넣을 말·복사·판정 기록(hitrate-plan 1·2절, 시안 rel=5.1).
 * cases 응답은 목업(fetch 스텁). 문구는 키로 본다(테스트는 i18n 을 초기화하지 않아 t 가 키를 돌려준다).
 */
import { useViewStore } from '../../../stores/view-store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { parseDocsHealth, type DocsHealth } from '../../../lib/docs-health-api';
import { mergedData } from '../../../test-support/docs-health-fixture';
import { DocsHealthDetail } from '../DocsHealthDetail';
import { CARD_SETTLE_MS, highlight } from '../judge/JudgeCard';
import { setPrivacyMask } from '../../../lib/privacy-mask';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const data = (): DocsHealth => parseDocsHealth(mergedData())!;
const pending = (i: number, extra: Record<string, unknown> = {}) => ({
  turn_id: `t${i}`, session_id: `sess-${i}-abcdef`, at: 1_765_300_000_000 + i,
  excerpt: `원격 브랜치에도 반영해 줘 ${i}`, excerpt_source: 'raw', score: 0.6, name_hit: false,
  overlap: ['원격', '반영'], instead_tools: ['Bash git push -u origin feat', 'Read CHANGELOG.md'], ...extra,
});
const casesRaw = (over: Record<string, unknown> = {}) => ({
  doc_id: 11, auto_invocable: true, description_empty: false, human_turns: 46, human_turns_min: 20, direct_calls: 3,
  pending: [pending(1), pending(2)],
  judged: [{ turn_id: 't0', session_id: 's0', at: 1, excerpt: '원격 반영하고 링크 줘', excerpt_source: 'raw', verdict: 'yes', judged_at: 2 }],
  rate: { called: 9, rule_miss: 2, recall_miss: 1, judged_miss: 1, misfire: 0, held: 1 },
  suggest: { add_words: ['푸쉬해', '원격'], counter_words: ['커밋 메시지만'], missed_excerpts: ['원격 반영'], counter_excerpts: ['커밋만'] },
  description: 'push 할 때 쓴다', ...over,
});

let root: Root | null = null;
let host: HTMLDivElement;
let calls: Array<{ url: string; init?: RequestInit }> = [];
let respond: (url: string, init?: RequestInit) => Response;

function stubFetch(): void {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return respond(String(url), init);
  }));
}
const ok = (d: unknown) => new Response(JSON.stringify({ success: true, data: d }), { status: 200 });

async function render(d: DocsHealth = data()): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<MemoryRouter><DocsHealthDetail dateRange={{ from: d.range.from, to: d.range.to }} data={d} docId={11} onClose={() => {}} onOpenDoc={() => {}} project="hub" /></MemoryRouter>);
  });
  await act(async () => { await Promise.resolve(); });
}
const q = (sel: string) => host.querySelector(sel);
const text = () => host.textContent ?? '';
async function click(el: Element | null): Promise<void> {
  await act(async () => { (el as HTMLElement).click(); });
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  useViewStore.setState({ views: new Map() });
  calls = [];
  respond = (url) => (url.includes('/cases') ? ok(casesRaw()) : ok({ ok: true }));
  stubFetch();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  act(() => setPrivacyMask(false));
});

describe('5.1 순서와 히트율 칸', () => {
  it('cases 를 기간·프로젝트로 읽고, 히트율 → 판정 카드 → 넣을 말 → 근거 → 규칙 출처 → 판정 기록 → 정보 순서', async () => {
    await render();
    expect(calls.find((c) => c.url.includes('/cases'))?.url).toMatch(/^\/api\/docs-health\/docs\/11\/cases\?from=\d+&to=\d+&project=hub$/);
    const order = [...host.querySelectorAll('[data-dh51], .dhd-sec h3, .dhd-fold summary')].map((e) => (e as HTMLElement).dataset.dh51 ?? e.textContent);
    const at = (k: string) => order.findIndex((x) => x?.includes(k));
    expect(at('hit')).toBeLessThan(at('judge'));
    expect(at('judge')).toBeLessThan(at('suggest'));
    expect(at('suggest')).toBeLessThan(at('ui:docs-health.detail.evidence.title'));
    expect(at('ui:docs-health.detail.rules.title')).toBeLessThan(at('log'));
    expect(at('log')).toBeLessThan(at('ui:docs-health.detail.facts.title'));
    // 5.0 판정 칸은 5.1 칸이 대신한다.
    expect(text()).not.toContain('ui:docs-health.detail.rate-label');
  });

  it('칸 이름 "제때 불림" 에 뜻 툴팁(용어 결정, D4 가 막는 히트율 대신)', async () => {
    await render();
    const label = q('[data-dh51="hit"] .dhd-verdict > [data-tip="ui:docs-health.judge.rate.label-tip"]');
    expect(label?.textContent).toBe('ui:docs-health.judge.rate.label');
  });

  it('K1 분모 = 불림 + 규칙 놓침 + 다시 부름 + 판정 놓침(13), % 는 문턱 색 없음(K10)', async () => {
    await render();
    const big = q('[data-dh51="hit"] .dhd-big')!;
    expect(big.getAttribute('data-ratio')).toBe('rate');
    expect(big.textContent).toContain(String(Math.round((9 / 13) * 100)));
    expect(big.className).not.toMatch(/warn|danger|good|ok/);
    // 규칙 놓침 칸 = 규칙 놓침 2 + 다시 부름 1.
    const cells = [...host.querySelectorAll('[data-dh51="hit"] dl.dhd-counts:first-of-type > div > dd:first-of-type')].map((e) => e.textContent);
    expect(cells).toEqual(['9', '3', '1']);
    // 둘째 줄 = 오발 · 중단(K12, ops InterruptCount) · 보류.
    const second = [...host.querySelectorAll('[data-dh51="hit"] dl.dhd-counts')][1];
    expect(second.className).toContain('dhd-counts-3');
    expect([...second.querySelectorAll('dt')].map((e) => e.textContent)).toEqual([
      'ui:docs-health.judge.count.misfire', 'ui:docs-health.detail.count.interrupts', 'ui:docs-health.judge.count.held',
    ]);
  });

  it('K5: 분모 1~9 사례 n/10, 0 은 사례 없음, 구성 칸 없는 옛 서버는 -', async () => {
    respond = () => ok(casesRaw({ rate: { called: 2, rule_miss: 1, recall_miss: 0, judged_miss: 0, misfire: 0, held: 0 } }));
    await render();
    expect(q('[data-dh51="hit"] .dhd-big')!.getAttribute('data-ratio')).toBe('count');
    expect(text()).toContain('ui:docs-health.ratio.cases');
    act(() => root?.unmount());

    respond = () => ok(casesRaw({ rate: { called: 0, rule_miss: 0, recall_miss: 0, judged_miss: 0, misfire: 0, held: 2 } }));
    await render();
    expect(q('[data-dh51="hit"] .dhd-big')!.getAttribute('data-ratio')).toBe('empty');
    expect(text()).toContain('ui:docs-health.ratio.empty');
    act(() => root?.unmount());

    const { rate: _r, ...noRate } = casesRaw();
    respond = () => ok(noRate);
    await render();
    expect(q('[data-dh51="hit"] .dhd-big')!.getAttribute('data-ratio')).toBe('none');
    expect(q('[data-dh51="hit"] .dhd-counts')).toBeNull();
  });

  it('규칙 없는 문서는 규칙 놓침 칸이 0 이 아니라 —', async () => {
    const d = data();
    d.rules = d.rules.filter((r) => r.doc !== 'push');
    await render(d);
    const strong = [...host.querySelectorAll('[data-dh51="hit"] .dhd-counts-3 > div > dd:first-of-type')][1];
    expect(strong.textContent).toBe('—');
    expect(strong.getAttribute('data-tip')).toBe('ui:docs-health.judge.count.no-rule-tip');
  });

  it('규칙 파일을 다 읽지 못했으면 「규칙이 없는 문서」라고 하지 않는다', async () => {
    await render({ ...data(), rules: [], rules_unread: true });
    expect(q('[data-tip="ui:docs-health.judge.count.no-rule-tip"]')).toBeNull();
    expect(q('[data-dh51="hit"] [data-tip="ui:docs-health.detail.no-rule.unread-body"]')!.textContent).toBe('—');
  });

  it('K2 직접 부르는 문서는 히트율 대신 직접 호출 수, 판정 카드·넣을 말 없음', async () => {
    respond = () => ok(casesRaw({ auto_invocable: false, pending: [] }));
    await render();
    expect(text()).toContain('ui:docs-health.judge.manual.title');
    expect(q('[data-dh51="judge"]')).toBeNull();
    expect(q('[data-dh51="suggest"]')).toBeNull();
  });

  it('서버에 기능이 없으면(404) 5.0 판정 칸 그대로', async () => {
    respond = () => new Response('', { status: 404 });
    await render();
    expect(text()).toContain('ui:docs-health.detail.rate-label');
    expect(q('[data-dh51]')).toBeNull();
  });
});

describe('판정 카드', () => {
  it('질문·발췌(겹친 말 강조)·세 단추·개발자 칸·근거 턴 링크·남은 수', async () => {
    await render();
    const card = q('.dhd-card')!;
    expect(card.querySelector('.dhd-q b')!.textContent).toBe('push');
    expect([...card.querySelectorAll('.dhd-excerpt mark')].map((m) => m.textContent)).toEqual(['원격', '반영']);
    expect([...card.querySelectorAll('[data-action="judge"]')].map((b) => b.getAttribute('data-value'))).toEqual(['yes', 'no', 'unknown']);
    expect(card.querySelector('a[data-action="open-turn"]')!.getAttribute('href')).toBe('/sessions/sess-1-abcdef?turn=t1');
    expect(card.querySelectorAll('.dhd-did li')).toHaveLength(2);
    expect(text()).toContain('ui:docs-health.judge.card.left');
  });

  it('맞음을 누르면 저장하고 다음 사례로, 띠 5초 뒤 사라짐, 되돌리기는 DELETE', async () => {
    let judged = false;
    respond = (url, init) => {
      if (url.includes('/cases')) return ok(judged ? casesRaw({ pending: [pending(2)] }) : casesRaw());
      if (init?.method === 'POST') { judged = true; return ok({ ok: true }); }
      return ok({ ok: true });
    };
    await render();
    vi.useFakeTimers();
    await click(q('[data-action="judge"][data-value="yes"]'));
    const post = calls.find((c) => c.init?.method === 'POST')!;
    expect(post.url).toBe('/api/docs-health/verdicts');
    expect(JSON.parse(String(post.init!.body))).toEqual({ turn_id: 't1', doc_id: 11, verdict: 'yes' });
    expect(q('.dhd-card')!.getAttribute('data-turn')).toBe('t2');
    expect(q('.dhd-done')).not.toBeNull();
    // 저장 뒤 cases 를 다시 읽는다(판정은 서버 캐시 없음).
    expect(calls.filter((c) => c.url.includes('/cases')).length).toBe(2);
    await click(q('[data-action="undo"]'));
    const del = calls.find((c) => c.init?.method === 'DELETE')!;
    expect(del.url).toBe('/api/docs-health/verdicts?turn_id=t1&doc_id=11');
    expect(q('.dhd-done')).toBeNull();

    // 새 카드가 뜬 직후에는 답 단추가 잠깐 막힌다(연속 클릭 방지).
    await act(async () => { vi.advanceTimersByTime(CARD_SETTLE_MS); });
    await click(q('[data-action="judge"][data-value="no"]'));
    expect(q('.dhd-done')).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(q('.dhd-done')).toBeNull();
  });

  it('맞음을 빠르게 두 번 눌러도 POST 는 한 번, 바로 뜬 다음 카드는 판정되지 않는다(5.1.0 검증)', async () => {
    let release: () => void = () => {};
    respond = (url, init) => {
      if (url.includes('/cases')) return ok(casesRaw());
      if (init?.method === 'POST') return ok({ ok: true });
      return ok({ ok: true });
    };
    // POST 응답을 붙잡아 '요청 중' 상태를 만든다.
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (init?.method === 'POST') await new Promise<void>((r) => { release = r; });
      return respond(String(url), init);
    }));
    await render();
    const yes = () => q('[data-action="judge"][data-value="yes"]') as HTMLButtonElement;
    await act(async () => { yes().click(); yes().click(); });
    expect(calls.filter((c) => c.init?.method === 'POST')).toHaveLength(1);
    expect(q('.dhd-card')!.getAttribute('data-turn')).toBe('t2');
    expect(yes().disabled).toBe(true);
    await act(async () => { release(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(calls.filter((c) => c.init?.method === 'POST')).toHaveLength(1);
    expect(JSON.parse(String(calls.find((c) => c.init?.method === 'POST')!.init!.body)).turn_id).toBe('t1');
  });

  it('판정을 저장하거나 되돌리면 프로젝트 비교를 다시 읽는다 — 보던 표는 새 값이 올 때까지 둔다', async () => {
    let judgedMiss = 1;
    const row = (project: string, judged_miss: number) => ({ project, called: 20, rule_miss: 0, recall_miss: 0, judged_miss, human_turns: 40, has_rule: true });
    let hold: Promise<void> | null = null;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { judgedMiss = 2; return ok({ ok: true }); }
      if (init?.method === 'DELETE') { judgedMiss = 1; return ok({ ok: true }); }
      if (String(url).includes('/projects')) { await hold; return ok({ rows: [row('hub', judgedMiss), row('toy', 0)] }); }
      return ok(casesRaw());
    }));
    await render();
    const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await settle();
    const hubMiss = () => q('.dhd-compare-table tbody tr')?.children[2]!.textContent;
    expect(hubMiss()).toBe('1');
    let release: () => void = () => {};
    hold = new Promise((r) => { release = r; });
    await click(q('[data-action="judge"][data-value="yes"]'));
    await settle();
    expect(hubMiss()).toBe('1');
    release();
    await settle();
    expect(hubMiss()).toBe('2');
    await click(q('[data-action="undo"]'));
    await settle();
    expect(hubMiss()).toBe('1');
  });

  it('저장이 실패하면 사례를 되돌리고 안내', async () => {
    respond = (_url, init) => (init?.method === 'POST' ? new Response('', { status: 500 }) : ok(casesRaw()));
    await render();
    await click(q('[data-action="judge"][data-value="yes"]'));
    expect(q('.dhd-card')!.getAttribute('data-turn')).toBe('t1');
    expect(text()).toContain('ui:docs-health.judge.failed');
  });

  it('상태 변형: 설명 없음·사람 턴 부족·후보 0건·원문 정리됨(요약·없음)', async () => {
    respond = () => ok(casesRaw({ description_empty: true, pending: [] }));
    await render();
    expect(q('[data-dh51="judge"]')!.getAttribute('data-state')).toBe('no-desc');
    expect(q('[data-action="copy-desc"]')).not.toBeNull();
    expect(q('[data-dh51="suggest"]')).toBeNull();
    act(() => root?.unmount());

    respond = () => ok(casesRaw({ human_turns: 12 }));
    await render();
    expect(q('[data-dh51="judge"]')!.getAttribute('data-state')).toBe('few');
    expect(text()).toContain('ui:docs-health.judge.few.turns');
    act(() => root?.unmount());

    respond = () => ok(casesRaw({ pending: [], judged: [] }));
    await render();
    expect(q('[data-dh51="judge"]')!.getAttribute('data-state')).toBe('empty');
    expect(text()).toContain('ui:docs-health.judge.empty.none');
    // 판정 기록이 없으면 [판정 기록 보기]도 없다.
    expect(q('[data-action="open-log"]')).toBeNull();
    act(() => root?.unmount());

    respond = () => ok(casesRaw({ pending: [pending(1, { excerpt: '{path} 의 원격 반영', excerpt_source: 'summary' }), pending(2, { excerpt: null, excerpt_source: null })] }));
    await render();
    expect(text()).toContain('ui:docs-health.judge.card.summary-tag');
    // 요약 발췌의 경로 표지는 화면 말로 바꾼다.
    expect(q('.dhd-excerpt')!.textContent).toContain('ui:docs-health.judge.card.path-word 의 원격 반영');
    await click(q('[data-action="case-next"]'));
    expect(text()).toContain('ui:docs-health.judge.card.purged');
  });

  it('가리기 켜짐이면 발췌·겹친 말·대신 한 일만 가리고 단추는 그대로', async () => {
    act(() => setPrivacyMask(true));
    await render();
    const card = q('.dhd-card')!;
    expect(card.textContent).not.toContain('원격 브랜치');
    expect(card.textContent).not.toContain('git push');
    expect(card.querySelectorAll('[data-action="judge"]')).toHaveLength(3);
  });
});

describe('넣을 말·복사·판정 기록', () => {
  it('넣을 말·쓰지 않을 때 후보, 복사 글에 넣을 말·요청 한 줄', async () => {
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    await render();
    const sg = q('[data-dh51="suggest"]')!;
    expect(sg.textContent).toContain('푸쉬해');
    expect(sg.textContent).toContain('커밋 메시지만');
    await click(q('[data-action="copy"]'));
    const copied = String((write.mock.calls[0] as unknown[])[0]);
    expect(copied).toContain('ui:docs-health.judge.copy.ask');
    expect(copied).toContain('push 할 때 쓴다');
    expect(text()).toContain('ui:docs-health.judge.suggest.copied');
  });

  it('가리기 켜짐이면 복사 글에서 설명·발췌·규칙 문장을 가린다', async () => {
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    act(() => setPrivacyMask(true));
    await render();
    await click(q('[data-action="copy"]'));
    const copied = String((write.mock.calls[0] as unknown[])[0]);
    expect(copied).not.toContain('push 할 때 쓴다');
    expect(copied).not.toContain('원격 반영');
    expect(copied).not.toContain('Skill(');
    expect(copied).toContain('ui:docs-health.judge.copy.rules-hidden');
  });

  it('판정이 부족하면 넣을 말 대신 안내 + 판정하러 가기', async () => {
    respond = () => ok(casesRaw({ suggest: {} }));
    await render();
    expect(q('[data-dh51="suggest"]')!.getAttribute('data-state')).toBe('wait');
    expect(q('[data-action="to-judge"]')).not.toBeNull();
  });

  it('판정 기록: 바꾸기 → 다른 판정을 누르면 같은 턴으로 저장', async () => {
    await render();
    await click(q('[data-dh51="log"] [data-action="change"]'));
    await click(q('[data-dh51="log"] [data-action="rejudge"][data-value="no"]'));
    const post = calls.find((c) => c.init?.method === 'POST')!;
    expect(JSON.parse(String(post.init!.body))).toEqual({ turn_id: 't0', doc_id: 11, verdict: 'no' });
  });
});

describe('highlight', () => {
  it('앞에서부터, 같은 자리면 긴 말을 강조', () => {
    const out = highlight('커밋해 줘 커밋해', ['커밋', '커밋해']);
    expect(out.filter((x) => typeof x !== 'string')).toHaveLength(2);
    expect(out[1]).toBe(' 줘 ');
  });
});

describe('5.1 고친 뒤 효과·프로젝트 비교 붙임(효과 부품 3009fc99)', () => {
  const side = (human_turns: number, miss: number | null) => ({ human_turns, miss, judged_rate: null, candidates_per_100: null });
  const effect = (over: Record<string, unknown>) => ({
    status: 'ready', changed_at: Date.UTC(2026, 10, 28, 3), window_days: 14, min_turns: 20, days_left: null, n: null, project: 'hub',
    before: side(41, 5), after: side(38, 1), held: 0, same_doc_changes: 0, other_changed_docs: 0, other_changed: [], ...over,
  });
  const projRow = (project: string) => ({ project, called: 12, rule_miss: 2, recall_miss: 0, judged_miss: 0, human_turns: 40, has_rule: true });
  const wire = (eff: unknown, rows: unknown[] = []) => {
    respond = (url) => {
      if (url.includes('/cases')) return ok(casesRaw());
      if (url.includes('/effect')) return ok(eff);
      if (url.includes('/projects')) return ok({ rows });
      return ok({ ok: true });
    };
  };

  it('효과·비교를 선택 프로젝트로 한 번씩 읽는다', async () => {
    wire(effect({}));
    await render();
    expect(calls.filter((c) => c.url.includes('/docs/11/effect'))).toHaveLength(1);
    expect(calls.find((c) => c.url.includes('/docs/11/effect'))?.url).toContain('project=hub');
    expect(calls.filter((c) => c.url.includes('/docs/11/projects'))).toHaveLength(1);
  });

  it('표본 부족은 제때 불림 칸 맨 아래 한 줄, 효과 절은 없음', async () => {
    wire(effect({ status: 'short', n: 9, before: side(26, null), after: side(9, null) }));
    await render();
    const hit = q('[data-dh51="hit"]');
    expect(hit?.querySelector('.dhd-fx-line[data-effect="short"]')).not.toBeNull();
    expect(q('section[data-effect="ready"]')).toBeNull();
  });

  it('비교가 되면 넣을 말 다음 효과 절, 그 다음 프로젝트 비교', async () => {
    wire(effect({}), [projRow('hub'), projRow('toy')]);
    await render();
    expect(q('[data-dh51="hit"] .dhd-fx-line')!.textContent).toContain('ui:docs-health.effect.changed-on');
    const suggest = q('[data-dh51="suggest"]');
    const fx = q('section[data-effect="ready"]');
    expect(suggest && fx && (suggest.compareDocumentPosition(fx) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
    const compare = [...host.querySelectorAll('.dhd-sec')].find((s) => s.textContent?.includes('ui:docs-health.projects.'));
    expect(compare && (fx!.compareDocumentPosition(compare) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  });

  it('효과 404(옛 서버)·고친 적 없음이면 절은 없고 줄에는 「-」 만 있다', async () => {
    respond = (url) => (url.includes('/cases') ? ok(casesRaw()) : new Response('', { status: 404 }));
    await render();
    expect(q('.dhd-fx-line')!.lastElementChild!.textContent).toBe('-');
    expect(q('section[data-effect]')).toBeNull();
  });
});

describe('판정 카드 — 넓은 규칙 사례(source broad-rule)와 분모에서 뺀 수', () => {
  it('넓은 규칙 사례는 명령용 질문, 점수 대신 찾은 곳 = 넓은 규칙', async () => {
    respond = (url) => (url.includes('/cases')
      ? ok(casesRaw({ pending: [pending(1, { source: 'broad-rule', score: null, excerpt: 'git push --force', overlap: [] })] }))
      : ok({ ok: true }));
    await render();
    const card = q('.dhd-card');
    expect(card?.querySelector('.dhd-q')?.textContent).toContain('ui:docs-health.judge.card.question-broad');
    expect(card?.textContent).not.toContain('ui:docs-health.judge.card.score');
    expect(card?.querySelector('.dhd-dev')?.textContent).toContain('ui:docs-health.judge.card.source');
    expect(card?.querySelector('.dhd-dev')?.textContent).toContain('ui:docs-health.broad.label');
  });

  it('매칭 사례는 그대로 부탁 질문과 점수', async () => {
    await render();
    const card = q('.dhd-card');
    expect(card?.querySelector('.dhd-q')?.textContent).not.toContain('question-broad');
    expect(card?.querySelector('.dhd-dev')?.textContent).toContain('0.60');
  });

  it('excluded 가 오면 개발자 표에 자동 턴·겹침 없는 다시 부름 수, 옛 서버면 줄 없음', async () => {
    respond = (url) => (url.includes('/cases') ? ok(casesRaw({ excluded: { auto_turns: 27, recall_no_overlap: 3 } })) : ok({ ok: true }));
    await render();
    const dev = q('.dhd-dev')?.textContent ?? '';
    expect(dev).toContain('ui:docs-health.judge.card.excluded-auto27');
    expect(dev).toContain('ui:docs-health.judge.card.excluded-recall3');
    act(() => root?.unmount()); host.remove();
    respond = (url) => (url.includes('/cases') ? ok(casesRaw()) : ok({ ok: true }));
    await render();
    expect(q('.dhd-dev')?.textContent).not.toContain('excluded');
  });
});
