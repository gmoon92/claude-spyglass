/**
 * DocsHealthDetail — 문서 건강 상세 패널(5.0, 시안 docs-health-detail [놓침 근거] 탭).
 *
 *  - 판정: 규칙 기반 히트율(분모 10 미만이면 '사례 n/10'), 네 칸(불린 턴·지침 적용 중·손으로 한 턴·직접 호출·보류).
 *  - 근거 턴: 손으로 한 턴 목록 — 묶음의 사람 턴으로 세션 상세(/sessions/:id)를 연다. 명령 발췌는 가리기 대상.
 *  - 규칙 출처: 규칙 문장·근거 파일·찾는 명령(가리기 대상). 넓은 규칙·자동 호출 대상 아님 꼬리표.
 *  - 규칙 없음·미사용·찾을 수 없음·불러오는 중 상태. Esc 는 onClose.
 * 문구는 키로 본다(테스트는 i18n 을 초기화하지 않아 t 가 키를 돌려준다).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { parseDocsHealth, type DocsHealth } from '../../../lib/docs-health-api';
import { mergedData } from '../../../test-support/docs-health-fixture';
import { DocsHealthDetail } from '../DocsHealthDetail';

// 판정 사례를 주지 않는 서버(404) — 5.0 판정 칸을 그린다. 응답 전에는 본문이 스켈레톤이다(docs-health-frame.test).
vi.mock('../judge/use-doc-cases', () => ({
  useDocCases: () => ({ status: 'unavailable', data: null, done: null, failed: false, busy: false, judge: () => {}, undo: () => {}, reload: () => {}, revision: 0 }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const data = (): DocsHealth => parseDocsHealth(mergedData())!;
const html = (d: DocsHealth | null, docId: number) =>
  renderToStaticMarkup(<MemoryRouter><DocsHealthDetail dateRange={{}} data={d} docId={docId} onClose={() => {}} onOpenDoc={() => {}} /></MemoryRouter>);

describe('규칙 파일을 다 읽지 못했을 때', () => {
  it('규칙이 안 보이는 문서를 「규칙이 없습니다」라고 하지 않는다', () => {
    const d = { ...data(), rules: [], rule_hits: [] };
    expect(html(d, 11)).toContain('ui:docs-health.detail.no-rule.title');
    const h = html({ ...d, rules_unread: true }, 11);
    expect(h).toContain('ui:docs-health.detail.no-rule.unread-title');
    expect(h).not.toContain('ui:docs-health.detail.no-rule.title');
  });
});

describe('DocsHealthDetail — 규칙 문서(push)', () => {
  it('판정: 히트율 %·네 칸·지침 적용 중·손볼 문서', () => {
    const h = html(data(), 11);
    expect(h).toContain('push');
    expect(h).toContain('data-ratio="rate"');
    expect(h).toContain('14'); // 4/29 = 13.8% → 14
    expect(h).toContain('ui:docs-health.detail.count.called');
    expect(h).toContain('ui:docs-health.detail.count.guided');
    expect(h).toContain('ui:docs-health.detail.count.manual');
    expect(h).toContain('ui:docs-health.detail.count.direct');
    expect(h).toContain('ui:docs-health.detail.count.held');
    expect(h).toContain('ui:docs-health.detail.needs-fix');
  });

  it('근거 턴: 세션 상세로 가는 링크, 명령 발췌는 가리기 클래스', () => {
    const h = html(data(), 11);
    // 묶음의 사람 턴까지 주소에 싣는다 — 세션 상세가 그 턴을 골라 연다(5.0.0 D4).
    expect(h).toContain('href="/sessions/s-1?turn=t-9"');
    expect(h).toMatch(/class="[^"]*dh-masked[^"]*"[^>]*>git push origin main</);
  });

  it('규칙 출처: 문장·파일·찾는 명령, 문장과 파일은 가리기', () => {
    const h = html(data(), 11);
    expect(h).toContain('ui:docs-health.detail.rules.title');
    expect(h).toMatch(/class="[^"]*dh-masked[^"]*"[^>]*>[^<]*Skill\(&quot;push&quot;\)/);
    expect(h).toContain('git push');
    expect(h).toMatch(/dh-masked[^>]*>\/repo\/hub\/CLAUDE\.md/);
  });

  it('분모 10 미만이면 % 대신 사례 n/10', () => {
    const d = data();
    const hit = d.rule_hits.find((x) => x.doc === 'push')!;
    hit.called_turns = 2; hit.manual_turns = 3;
    const h = html(d, 11);
    expect(h).toContain('data-ratio="count"');
    expect(h).toContain('ui:docs-health.ratio.cases');
    expect(h).not.toContain('data-ratio="rate"');
  });

  it('넓은 규칙·자동 호출 대상 아님 꼬리표', () => {
    const d = data();
    d.rule_hits.find((x) => x.doc === 'push')!.broad = true;
    d.overview!.docs.find((r) => r.id === 11)!.auto_invocable = false;
    const h = html(d, 11);
    expect(h).toContain('ui:docs-health.broad.label');
    expect(h).toContain('ui:docs-health.manual-only.label');
    expect(h).not.toContain('ui:docs-health.detail.needs-fix');
  });

  it('놓친 턴이 없으면 빈 근거 안내', () => {
    const d = data();
    const hit = d.rule_hits.find((x) => x.doc === 'push')!;
    hit.manual_turns = 0; hit.evidence = [];
    expect(html(d, 11)).toContain('ui:docs-health.detail.evidence.none');
  });
});

describe('DocsHealthDetail — 시안 대조(디자이너 3 #5·#15)', () => {
  /** 홈 아래 실제 경로(사용자 이름 포함)를 가진 데이터. */
  const homeData = (): DocsHealth => {
    const d = data();
    d.overview!.docs.find((r) => r.id === 11)!.real_path = '/Users/alice/hub/.claude/skills/push/SKILL.md';
    const rule = d.rules.find((r) => r.doc === 'push')!;
    rule.source_file = '/Users/alice/hub/CLAUDE.md';
    rule.repo_root = '/home/alice/hub';
    return d;
  };

  it('#5 머리·저장소 범위·규칙 출처의 홈 경로를 ~/ 로 줄인다(사용자 이름을 보이지 않는다)', () => {
    // data-copy-path 는 앱의 「경로 복사」가 읽는 전체 경로라 화면에 보이지 않는다.
    const h = html(homeData(), 11).replace(/ data-copy-path="[^"]*"/g, '');
    expect(h).not.toContain('alice');
    expect(h).toContain('~/hub/.claude/skills/push/SKILL.md');
    expect(h).toContain('~/hub/CLAUDE.md');
    expect(h).toMatch(/dh-masked[^>]*>~\/hub</);
  });

  it('#15 근거 턴 날짜는 월·일·시:분(초 없음)', () => {
    const h = html(data(), 11);
    const turn = /<li data-dhd-turn="true"[^>]*>([\s\S]*?)<\/li>/.exec(h)?.[1] ?? '';
    expect(turn).not.toMatch(/\d{1,2}:\d{2}:\d{2}/);
    expect(turn).toMatch(/\d{1,2}:\d{2}/);
  });

  it('#15 규칙 문장 안 백틱은 code 로 그린다', () => {
    const h = html(data(), 11);
    expect(h).toMatch(/<p class="[^"]*dh-masked[^"]*">[^<]*<code[^>]*>git push<\/code>/);
    expect(h).not.toContain('`git push`');
  });

  it('제목에 tabIndex=-1 — 본 화면이 열 때 초점을 옮긴다', () => {
    expect(html(data(), 11)).toMatch(/<h2[^>]*tabindex="-1"/);
  });
});

describe("DocsHealthDetail — '턴 기준' 표시(5.0.1 기획 확인 #4)", () => {
  it('판정 숫자 옆에 턴 기준 표지와 뜻 툴팁(규칙 문서·규칙 없는 문서 모두)', () => {
    for (const id of [11, 12]) {
      const h = html(data(), id);
      expect(h).toMatch(/class="dhd-basis"[^>]*>ui:docs-health\.detail\.turn-basis</);
    }
  });
  it('툴팁은 용어 도움말의 사람 턴 문장(제목 + 뜻) 다음 줄에 단위 차이 (5.1 C9)', () => {
    const h = html(data(), 11);
    const tag = /<small class="dhd-basis"[^>]*>/.exec(h)![0];
    expect(tag).toContain('data-tip-title="ui:help.glossary.person-turn.term"');
    expect(tag).toMatch(/data-tip="ui:help\.glossary\.person-turn\.desc\nui:docs-health\.detail\.turn-basis-tip"/);
  });
});

describe('DocsHealthDetail — 다른 상태', () => {
  it('규칙 없는 문서(pm): 규칙 없음 안내와 불린 턴', () => {
    const h = html(data(), 12);
    expect(h).toContain('ui:docs-health.detail.no-rule.title');
    expect(h).not.toContain('ui:docs-health.detail.rules.title');
  });
  it('미사용 문서(old-report): 정리 후보 안내', () => {
    expect(html(data(), 13)).toContain('ui:docs-health.detail.unused.title');
  });
  it('없는 문서', () => {
    expect(html(data(), 999)).toContain('ui:docs-health.detail.not-found.title');
  });
  it('데이터 받기 전(null)은 불러오는 중', () => {
    expect(html(null, 11)).toContain('aria-busy="true"');
  });
});

describe('DocsHealthDetail — 동작', () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('Esc 와 닫기 단추는 onClose', () => {
    const onClose = vi.fn();
    act(() => root.render(<MemoryRouter><DocsHealthDetail dateRange={{}} data={data()} docId={11} onClose={onClose} onOpenDoc={() => {}} /></MemoryRouter>));
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    (container.querySelector('[data-action="close"]') as HTMLButtonElement).click();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('근거 턴이 5개를 넘으면 처음 5개, [모두 보기] 로 펼친다', () => {
    const d = data();
    const hit = d.rule_hits.find((x) => x.doc === 'push')!;
    hit.evidence = Array.from({ length: 8 }, (_, i) => ({ session_id: `s-${i}`, turn_id: `t-${i}`, at: 1_765_000_000_000 - i * 1000, command_excerpt: `git push ${i}` }));
    act(() => root.render(<MemoryRouter><DocsHealthDetail dateRange={{}} data={d} docId={11} onClose={() => {}} onOpenDoc={() => {}} /></MemoryRouter>));
    expect(container.querySelectorAll('[data-dhd-turn]')).toHaveLength(5);
    act(() => { (container.querySelector('[data-action="all"]') as HTMLButtonElement).click(); });
    expect(container.querySelectorAll('[data-dhd-turn]')).toHaveLength(8);
    // 디자이너 3 직접 대조 #13: 펼친 뒤에는 [접기] 로 처음 5개로 돌아간다(단추가 사라지지 않는다).
    const collapse = container.querySelector('[data-action="collapse"]') as HTMLButtonElement | null;
    expect(collapse?.textContent).toContain('ui:docs-health.detail.evidence.collapse');
    act(() => { collapse!.click(); });
    expect(container.querySelectorAll('[data-dhd-turn]')).toHaveLength(5);
    expect(container.querySelector('[data-action="all"]')).not.toBeNull();
  });

  it('[연계 흐름] 슬롯이 있으면 두 탭, 고르면 그 내용을 그린다 / 없으면 탭이 없다', () => {
    act(() => root.render(<MemoryRouter><DocsHealthDetail dateRange={{}} data={data()} docId={11} onClose={() => {}} onOpenDoc={() => {}}
      renderFlow={(row) => <div data-testid="flow">{row.name}-flow</div>} /></MemoryRouter>));
    const tabs = container.querySelectorAll('[data-action="tab"]');
    expect(tabs).toHaveLength(2);
    act(() => { (tabs[1] as HTMLButtonElement).click(); });
    expect(container.querySelector('[data-testid="flow"]')?.textContent).toBe('push-flow');
    act(() => root.render(<MemoryRouter><DocsHealthDetail dateRange={{}} data={data()} docId={11} onClose={() => {}} onOpenDoc={() => {}} /></MemoryRouter>));
    expect(container.querySelectorAll('[data-action="tab"]')).toHaveLength(0);
  });
});
