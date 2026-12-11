/**
 * docs-health-cases-api — 5.1 문서 패널 데이터(판정 대기·기록·히트율·넣을 말, 효과 비교) 계약 테스트.
 * 계약 초안: 웹 중간 대장 상태 폴더 docs-health-51-contract.md(매칭 dev-server·판정 저장 메타와 맞추는 중).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  caseRate,
  deleteVerdict,
  effectComparable,
  fetchDocCases,
  parseDocCases,
  parseDocEffect,
  parseDocProjects,
  saveVerdict,
} from '../docs-health-cases-api';

const pendingCase = {
  turn_id: 't1', session_id: 's1', at: 1_765_400_000_000,
  excerpt: '커밋하고 푸시해 줘', excerpt_source: 'raw', score: 0.62, name_hit: true,
  overlap: ['커밋', '푸시'], instead_tools: ['Bash', 'Read', 'Edit', 'Write'],
};
const raw = {
  doc_id: 11, auto_invocable: true, description_empty: false,
  human_turns: 46, human_turns_min: 20, direct_calls: 3,
  pending: [pendingCase],
  judged: [{ ...pendingCase, turn_id: 't0', verdict: 'yes', judged_at: 1_765_400_100_000 }],
  rate: { called: 9, rule_miss: 2, recall_miss: 1, judged_miss: 1, misfire: 0, held: 1 },
  suggest: { add_words: ['푸시'], counter_words: [], missed_excerpts: ['a'], counter_excerpts: [] },
  description: '커밋할 때 쓴다',
};

describe('parseDocCases', () => {
  it('pending source: 칸 없으면 match·점수 그대로, broad-rule 은 점수 null(매칭 안 함)', () => {
    const d = parseDocCases({ ...raw, pending: [
      { turn_id: 'a', score: 0.7 },
      { turn_id: 'b', source: 'broad-rule', score: null, excerpt: 'git push -f' },
      { turn_id: 'c', source: 'broad-rule', score: 0.4 },
    ] })!;
    expect(d.pending.map((p) => [p.source, p.score])).toEqual([['match', 0.7], ['broad-rule', null], ['broad-rule', null]]);
  });

  it('excluded(분모에서 뺀 수): 있으면 읽고, 옛 서버는 null', () => {
    expect(parseDocCases({ ...raw, excluded: { auto_turns: 27, recall_no_overlap: 3 } })!.excluded).toEqual({ auto_turns: 27, recall_no_overlap: 3 });
    expect(parseDocCases(raw)!.excluded).toBeNull();
  });

  it('계약 모양을 그대로 읽고, 대신 한 일은 3개까지만 둔다', () => {
    const d = parseDocCases(raw);
    expect(d).not.toBeNull();
    expect(d!.pending[0].instead_tools).toEqual(['Bash', 'Read', 'Edit']);
    expect(d!.judged[0].verdict).toBe('yes');
    expect(d!.rate!.judged_miss).toBe(1);
    expect(d!.rate!.recall_miss).toBe(1);
    expect(d!.pending[0].name_hit).toBe(true);
    expect(d!.suggest.add_words).toEqual(['푸시']);
  });

  it('pending·judged·suggest 가 없는 서버도 읽는다(빈 목록)', () => {
    const d = parseDocCases({ doc_id: 11, rate: { called: 1, rule_miss: 0, judged_miss: 0 }, human_turns: 3 });
    expect(d).not.toBeNull();
    expect(d!.pending).toEqual([]);
    expect(d!.judged).toEqual([]);
    expect(d!.suggest.add_words).toEqual([]);
    expect(d!.auto_invocable).toBe(true);
    expect(d!.human_turns_min).toBe(20);
    expect(d!.rate!.recall_miss).toBe(0);
  });

  it('판정 값이 셋 밖이면 그 행만 버린다', () => {
    const d = parseDocCases({ ...raw, judged: [{ ...raw.judged[0], verdict: 'maybe' }, raw.judged[0]] });
    expect(d!.judged).toHaveLength(1);
  });

  it('rate 칸이 없으면 옛 서버(rate=null), 0 은 0 으로 둔다', () => {
    const { rate: _drop, ...noRate } = raw;
    expect(parseDocCases(noRate)!.rate).toBeNull();
    expect(parseDocCases({ ...raw, rate: { called: 0 } })!.rate!.called).toBe(0);
  });

  it('doc_id·rate 모양이 틀리면 읽지 못함(null)', () => {
    expect(parseDocCases({ ...raw, doc_id: 'x' })).toBeNull();
    expect(parseDocCases({ ...raw, rate: 3 })).toBeNull();
    expect(parseDocCases(null)).toBeNull();
  });

  it('원문이 정리되면 excerpt_source 가 summary 또는 null 이다', () => {
    const d = parseDocCases({ ...raw, pending: [{ ...pendingCase, excerpt: null, excerpt_source: null }] });
    expect(d!.pending[0].excerpt).toBeNull();
    expect(d!.pending[0].excerpt_source).toBeNull();
  });
});

describe('caseRate — K1 분모, K5 사례 n/10', () => {
  it('분모 = 불림 + 규칙 놓침 + 다시 부름 + 판정 놓침, 10 이상이면 %', () => {
    expect(caseRate({ called: 9, rule_miss: 2, recall_miss: 1, judged_miss: 1, misfire: 0, held: 1 }))
      .toEqual({ kind: 'rate', rate: 9 / 13, called: 9, total: 13 });
  });
  it('10 미만이면 사례 n/10 — 오발·보류는 분모에 없다', () => {
    expect(caseRate({ called: 3, rule_miss: 1, recall_miss: 0, judged_miss: 1, misfire: 2, held: 4 }))
      .toEqual({ kind: 'count', called: 3, total: 5, needed: 10 });
  });
  it('분모 0 이면 empty(사례 없음), 구성 칸이 없는 옛 서버면 none(-)', () => {
    expect(caseRate({ called: 0, rule_miss: 0, recall_miss: 0, judged_miss: 0, misfire: 0, held: 3 })).toEqual({ kind: 'empty' });
    expect(caseRate(null)).toEqual({ kind: 'none' });
  });
});

describe('parseDocEffect·effectComparable — K6, 상태는 서버가 정한다', () => {
  const eff = {
    status: 'ready', changed_at: 1_765_000_000_000, window_days: 14, min_turns: 20, project: 'hub',
    before: { human_turns: 31, miss: 5, judged_rate: 0.4, candidates_per_100: 12 },
    after: { human_turns: 24, miss: 1, judged_rate: null, candidates_per_100: 3 },
    held: 2, same_doc_changes: 1, other_changed_docs: 2,
    other_changed: [{ kind: 'skill', name: 'push' }, { kind: 'agent' }],
  };
  it('고친 날이 없거나 상태를 모르면 null(카드 숨김)', () => {
    expect(parseDocEffect({ ...eff, changed_at: null })).toBeNull();
    expect(parseDocEffect({ ...eff, status: 'odd' })).toBeNull();
  });
  it('ready 면 숫자를 그대로 두고 비교한다', () => {
    const e = parseDocEffect(eff)!;
    expect(effectComparable(e)).toBe(true);
    expect(e.before.miss).toBe(5);
    expect(e.other_changed).toEqual([{ kind: 'skill', name: 'push' }]);
  });
  it('ready 가 아니면 사람 턴만 남기고 숫자는 null(가짜 숫자 금지)', () => {
    const e = parseDocEffect({ ...eff, status: 'short', n: 9, after: { ...eff.after, human_turns: 9 } })!;
    expect(effectComparable(e)).toBe(false);
    expect(e.n).toBe(9);
    expect(e.after.human_turns).toBe(9);
    expect(e.before.miss).toBeNull();
    expect(e.after.candidates_per_100).toBeNull();
  });
  it('waiting 이면 남은 날을 준다', () => {
    expect(parseDocEffect({ ...eff, status: 'waiting', days_left: 5 })!.days_left).toBe(5);
    expect(parseDocEffect(eff)!.days_left).toBeNull();
  });
});

describe('parseDocProjects — HR5', () => {
  it('행마다 사람 턴·규칙 유무를 읽고, 이름 없는 행은 버린다', () => {
    const r = parseDocProjects({ rows: [
      { project: 'hub', called: 21, rule_miss: 3, recall_miss: 1, judged_miss: 0, human_turns: 80, has_rule: true },
      { called: 2 },
    ] });
    expect(r).toEqual([{ project: 'hub', called: 21, rule_miss: 3, recall_miss: 1, judged_miss: 0, human_turns: 80, has_rule: true }]);
  });
  it('rows 가 없으면 읽지 못함', () => {
    expect(parseDocProjects({})).toBeNull();
  });
});

describe('읽기·저장', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('404 면 unavailable(옛 서버 — 5.1 칸을 숨긴다)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    expect(await fetchDocCases(11, {})).toEqual({ kind: 'unavailable' });
  });

  it('200 이면 ready, 쿼리에 기간·프로젝트가 붙는다', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ success: true, data: raw }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    const r = await fetchDocCases(11, { from: 1, to: 2, project: 'hub' });
    expect(r.kind).toBe('ready');
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe('/api/docs-health/docs/11/cases?from=1&to=2&project=hub');
  });

  it('500·모양 틀림은 unreadable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    expect((await fetchDocCases(11, {})).kind).toBe('unreadable');
  });

  it('저장 성공은 다른 /api 와 같은 봉투 success 로 본다(data 는 verdict·judged_at, DELETE 는 deleted)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: { verdict: 'yes', judged_at: 1 } }), { status: 200 })));
    expect(await saveVerdict({ turn_id: 't1', doc_id: 11, verdict: 'yes' })).toBe(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: { deleted: false } }), { status: 200 })));
    expect(await deleteVerdict('t1', 11)).toBe(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: 'unknown doc' }), { status: 404 })));
    expect(await saveVerdict({ turn_id: 't1', doc_id: 99, verdict: 'yes' })).toBe(false);
  });

  it('saveVerdict 는 POST 본문에 turn_id·doc_id·verdict, deleteVerdict 는 DELETE 쿼리', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ success: true, data: { ok: true } }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    expect(await saveVerdict({ turn_id: 't1', doc_id: 11, verdict: 'no' })).toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/docs-health/verdicts');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ turn_id: 't1', doc_id: 11, verdict: 'no' });
    expect(await deleteVerdict('t1', 11)).toBe(true);
    const [url2, init2] = f.mock.calls[1] as unknown as [string, RequestInit];
    expect(url2).toBe('/api/docs-health/verdicts?turn_id=t1&doc_id=11');
    expect(init2.method).toBe('DELETE');
  });
});
