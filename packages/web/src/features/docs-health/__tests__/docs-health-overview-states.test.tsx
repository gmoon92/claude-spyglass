/**
 * 문서 건강 본 화면 — 상태 변형(검증 팀). docs-health-overview.test.tsx 가 덮지 않는 자리만 본다:
 *  - 개요 없는 옛 서버(overview null): 불린·안 불린·헛도는 칸은 "-", 손볼 칸은 규칙 결과로 화면이 센다.
 *    (broad 필드가 없는 더 옛 서버는 넓은 규칙도 손볼 수에 들어간다 — 판정은 서버 몫이라 파서가 정하지 않는다.)
 *  - 판정 보류만 있고 놓침 0: '모든 규칙이 지켜졌습니다' 와 보류 줄이 함께, 손볼 칸은 0·주의 색 없음.
 *  - 자동 호출 대상 아님(K2): 놓침이 있어도 손볼 수·손볼 행·넓은 규칙 묶음 어디에도 안 들어간다.
 *  - 사례 n/10(K5): 행마다 분모(불림+놓침) 10 미만은 사례 수, 이상은 %(문턱 색 없음, K10).
 *  - 넘침: 손볼 행이 많고 이름이 길어도 잘리지 않고 모두 그리며(놓침 많은 순), 긴 이름은 CSS 말줄임 규칙이 있다.
 *  - 규칙 파일을 다 읽지 못함(rules_unread): 기준 줄에 밝히고, 규칙 없음·모두 지켜짐이라고 하지 않는다.
 * 데이터는 test-support/docs-health-fixture(서버 응답 모양)를 고쳐 쓴다. t 는 키를 그대로 돌려준다(vitest.setup).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { mergedData } from '../../../test-support/docs-health-fixture';
import { parseDocsHealth, type DocsHealth, type DocsHealthState } from '../../../lib/docs-health-api';
import { DocsHealthOverview } from '../DocsHealthOverview';

type Raw = Record<string, unknown>;
type Hit = Record<string, unknown>;

function parsed(raw: Raw): DocsHealth {
  const d = parseDocsHealth(raw);
  if (!d) throw new Error('fixture did not parse');
  return d;
}
const ready = (data: DocsHealth): DocsHealthState => ({ status: 'ready', data, refreshing: false, refresh: () => {} });
const html = (raw: Raw): string => renderToStaticMarkup(<DocsHealthOverview health={ready(parsed(raw))} onOpenDoc={() => {}} />);

/** 요약 띠 한 칸의 숫자(없으면 '-'). */
function cell(h: string, id: string): string {
  const m = new RegExp(`data-cell="${id}"[^>]*>.*?<b class="dh-num">([^<]*)</b>`).exec(h);
  if (!m) throw new Error(`cell ${id} not found`);
  return m[1];
}
/** 묶음(fix·broad·ghost) 안 행의 문서 이름 순서. */
function groupDocs(h: string, group: string): string[] {
  const start = h.indexOf(`data-group="${group}"`);
  if (start < 0) return [];
  const next = h.slice(start + 1).search(/data-group="/);
  const part = next < 0 ? h.slice(start) : h.slice(start, start + 1 + next);
  return [...part.matchAll(/class="dh-row[^"]*" role="row" data-doc="([^"]+)"/g)].map((m) => m[1]);
}
/** 행 하나의 비율 칸(data-ratio 와 글자). */
function ratioOf(h: string, doc: string): { kind: string; text: string } {
  const row = h.slice(h.indexOf(`data-doc="${doc}"`));
  const m = /data-col="rate"><span class="dh-ratio[^"]*" data-ratio="([a-z]+)"[^>]*>(.*?)<\/span><\/span>/.exec(row);
  if (!m) throw new Error(`rate of ${doc} not found`);
  return { kind: m[1], text: m[2].replace(/<[^>]+>/g, '') };
}

/** 개요(docs·summary·ghost·cleanup)만 빠진 응답 — HR2 필드·broad 는 있다(개요를 붙이기 전 서버). */
function withoutOverview(raw: Raw): Raw {
  const r = { ...raw };
  delete r.docs; delete r.summary; delete r.ghost; delete r.cleanup;
  return r;
}

describe('규칙 파일을 다 읽지 못함(rules_unread)', () => {
  const NOTE = 'data-basis="rules-unread"';
  it('기준 줄에 밝힌다 — 다 읽었거나 표시가 없는 옛 서버면 없다', () => {
    expect(html({ ...mergedData(), rules_unread: true })).toContain(NOTE);
    expect(html({ ...mergedData(), rules_unread: false })).not.toContain(NOTE);
    expect(html(mergedData())).not.toContain(NOTE);
  });
  it('규칙이 하나도 안 읽혔으면 「규칙이 없습니다」 대신 읽지 못했다고 한다', () => {
    const h = html({ ...mergedData(), rules: [], rule_hits: [], rules_unread: true });
    expect(h).toContain('ui:docs-health.fix.unread-title');
    expect(h).not.toContain('ui:docs-health.fix.no-rule-title');
    expect(h).not.toContain('ui:docs-health.strip.fix-none-tip');
  });
  it('놓침이 0 이어도 「모든 규칙이 지켜졌습니다」라고 하지 않는다', () => {
    const raw = mergedData();
    const hits = (raw.rule_hits as Hit[]).map((h) => ({ ...h, manual_turns: 0 }));
    const text = (rules_unread: boolean) => html({ ...raw, rule_hits: hits, rules_unread }).match(/ui:docs-health\.fix\.zero[a-z-]*/)?.[0];
    expect(text(false)).toBe('ui:docs-health.fix.zero');
    expect(text(true)).toBe('ui:docs-health.fix.zero-unread');
  });
});

describe('개요 없는 옛 서버(overview null)', () => {
  const h = html(withoutOverview(mergedData()));

  it('불린·안 불린·헛도는 칸은 "-" — 0 으로 바꿔 보이지 않는다', () => {
    expect(cell(h, 'called')).toBe('-');
    expect(cell(h, 'unused')).toBe('-');
    expect(cell(h, 'ghost')).toBe('-');
  });

  it('손볼 칸은 규칙 결과로 센다 — 넓은 규칙(gchat)은 빼고 push 1', () => {
    expect(cell(h, 'fix')).toBe('1');
    expect(groupDocs(h, 'fix')).toEqual(['push']);
    expect(groupDocs(h, 'broad')).toEqual(['gchat']);
    expect(h).not.toContain('data-group="ghost"');
  });
});

describe('판정 보류만 있고 놓침 0', () => {
  const raw = mergedData();
  raw.rule_hits = (raw.rule_hits as Hit[]).map((x) => ({ ...x, manual_turns: 0, held_turns: 3, evidence: [] }));
  raw.rule_summary = { ...(raw.rule_summary as object), unknown_turns: 2 };
  raw.summary = { ...(raw.summary as object), needs_fix: 0 };
  const h = html(raw);

  it("'모든 규칙이 지켜졌습니다' 와 보류 줄이 함께 보인다(보류는 놓침이 아니다, CON-030)", () => {
    expect(h).toContain('ui:docs-health.fix.zero');
    // 보류 = 규칙 문서별 held 합(3+3) + 출처 모름 묶음 2
    expect(h).toContain('data-basis="held" data-count="8"');
    expect(groupDocs(h, 'fix')).toEqual([]);
    expect(groupDocs(h, 'broad')).toEqual([]);
  });

  it('손볼 칸은 0, 주의 색·손볼 표식 없음', () => {
    expect(cell(h, 'fix')).toBe('0');
    expect(h).not.toContain('dh-cell-alert');
    expect(h).not.toContain('dh-fix-mark');
  });
});

describe('자동 호출 대상 아님(K2)', () => {
  /** push 를 수동 전용으로 — 서버가 놓침을 비우지 않은 경우(옛 서버·계산 차이)에도 화면이 손볼 수에 넣지 않는지. */
  const manualOnly = (raw: Raw): Raw => ({
    ...raw,
    rule_hits: (raw.rule_hits as Hit[]).map((x) => (x.doc === 'push' ? { ...x, auto_invocable: false } : x)),
  });

  it('개요 없을 때 화면이 세는 손볼 수에서 빠지고 행도 없다', () => {
    const h = html(withoutOverview(manualOnly(mergedData())));
    expect(cell(h, 'fix')).toBe('0');
    expect(groupDocs(h, 'fix')).toEqual([]);
    expect(groupDocs(h, 'broad')).toEqual(['gchat']);
  });

  it('작업 복사본에만 있는 문서는 손볼 목록에 없다 — 눌러도 열 문서가 없다', () => {
    const raw = mergedData();
    const hit = (raw.rule_hits as Hit[]).find((x) => x.doc === 'push')!;
    raw.rule_hits = [hit, { ...hit, doc: 'draft' }, { ...hit, doc: 'wide-draft', broad: true }];
    raw.copy_only_docs = [{ kind: 'skill', name: 'draft' }, { kind: 'skill', name: 'wide-draft' }];
    const h = html(raw);
    expect(h).toContain('push');
    expect(h).not.toContain('draft');
  });
  it('개요가 있으면 서버 needs_fix 를 쓰고, 행 목록도 같은 기준이라 손볼 행이 없다', () => {
    const raw = manualOnly(mergedData());
    raw.summary = { ...(raw.summary as object), needs_fix: 0 };
    const h = html(raw);
    expect(cell(h, 'fix')).toBe('0');
    expect(groupDocs(h, 'fix')).toEqual([]);
    expect(h).toContain('ui:docs-health.fix.zero');
  });
});

describe('사례 n/10(K5) — 행마다', () => {
  it('분모 10 미만은 사례 수, 이상은 %, 문턱 색 없음(K10)', () => {
    const raw = mergedData();
    raw.rule_hits = [
      ...(raw.rule_hits as Hit[]).filter((x) => x.doc === 'push'), // 4 + 25 = 29 → %
      { doc: 'deploy', kind: 'skill', signatures: ['fly deploy'], called_turns: 2, guided_turns: 0, direct_turns: 0,
        manual_turns: 4, held_turns: 0, hit_rate: 2 / 6, evidence: [], broad: false, auto_invocable: true }, // 6 → 사례
      { doc: 'release', kind: 'skill', signatures: ['npm publish'], called_turns: 0, guided_turns: 0, direct_turns: 0,
        manual_turns: 9, held_turns: 0, hit_rate: 0, evidence: [], broad: false, auto_invocable: true }, // 9 → 사례(경계 아래)
      { doc: 'ship', kind: 'skill', signatures: ['ship it'], called_turns: 1, guided_turns: 0, direct_turns: 0,
        manual_turns: 9, held_turns: 0, hit_rate: 0.1, evidence: [], broad: false, auto_invocable: true }, // 10 → %(경계)
    ];
    raw.summary = { ...(raw.summary as object), needs_fix: 4 };
    const h = html(raw);
    expect(ratioOf(h, 'push')).toEqual({ kind: 'rate', text: expect.stringContaining('14') });
    expect(ratioOf(h, 'deploy').kind).toBe('count');
    expect(ratioOf(h, 'release').kind).toBe('count');
    expect(ratioOf(h, 'ship')).toEqual({ kind: 'rate', text: expect.stringContaining('10') });
    // 히트율 칸에는 주의·위험 색 클래스가 없다.
    const rates = [...h.matchAll(/data-col="rate">(.*?)<\/span><\/span>/g)].map((m) => m[1]).join('');
    expect(rates).not.toMatch(/warn|danger|alert/);
  });
});

describe('넘침 — 행 많음·긴 이름', () => {
  const LONG = 'very-long-document-name-'.repeat(8); // 192자
  const raw = mergedData();
  raw.rule_hits = Array.from({ length: 40 }, (_, i) => ({
    doc: `${LONG}${String(i).padStart(2, '0')}`, kind: 'skill', signatures: [`tool-${i} --with --many --flags`],
    called_turns: 1, guided_turns: 0, direct_turns: 0, manual_turns: (i % 7) + 1, held_turns: 0,
    hit_rate: null, evidence: [], broad: false, auto_invocable: true,
  }));
  raw.summary = { ...(raw.summary as object), needs_fix: 40 };
  const h = html(raw);

  it('손볼 행 40개를 자르지 않고 모두 그린다 — 놓침 많은 순, 같으면 이름 순', () => {
    const docs = groupDocs(h, 'fix');
    expect(docs).toHaveLength(40);
    const manual = (d: string) => (Number(d.slice(-2)) % 7) + 1;
    for (let i = 1; i < docs.length; i += 1) {
      const a = manual(docs[i - 1]);
      const b = manual(docs[i]);
      expect(a > b || (a === b && docs[i - 1] < docs[i])).toBe(true);
    }
    expect(cell(h, 'fix')).toBe('40');
  });

  it('긴 이름은 글자를 다 담고(화면은 CSS 말줄임), 행 칸은 줄어들 수 있다', () => {
    expect(h).toContain(`<span class="dh-doc-name">${LONG}00</span>`);
    const css = readFileSync(join(__dirname, '../../../../assets/css/meta-docs.css'), 'utf8');
    expect(css).toMatch(/\.dh-doc-name\s*\{[^}]*text-overflow:\s*ellipsis/);
    expect(css).toMatch(/\.dh-row-main\s*\{[^}]*min-width:\s*0/);
  });
});

describe('손볼 줄 비율 칸 — 서버 제때 불림(5.1 기획 결정 2)', () => {
  const withRate = (rate: Record<string, number> | null): Raw => {
    const r = mergedData();
    r.docs = (r.docs as Array<Record<string, unknown>>).map((d) => (d.name === 'push' ? { ...d, rate } : d));
    return r;
  };
  it('서버가 rate 를 주면 비율 칸을 그것으로(분모 서버 값), 머리도 제때 불림', () => {
    const h = html(withRate({ called: 9, rule_miss: 3, judged_miss: 1, recall_miss: 0, denominator: 13 }));
    expect(ratioOf(h, 'push')).toEqual({ kind: 'rate', text: '69%' });
    expect(h).toContain('data-tip="ui:docs-health.judge.rate.label-tip">ui:docs-health.judge.rate.label<');
    expect(h).not.toContain('ui:docs-health.fix.col-rate');
  });
  it('옛 서버(rate 없음)는 5.0 규칙 기반 비율과 머리 그대로', () => {
    const h = html(withRate(null));
    expect(ratioOf(h, 'push').kind).toBe('rate');
    expect(ratioOf(h, 'push').text).toBe('14%');
    expect(h).toContain('ui:docs-health.fix.col-rate');
  });
});
