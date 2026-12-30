/**
 * 문서 건강 본 화면 — 요약 띠·손볼 문서·상태(dev-plan 6-1 ①~⑦)·정리 후보.
 * 데이터는 test-support/docs-health-fixture 를 parseDocsHealth 로 읽은 실제 모양.
 * t 는 키를 그대로 돌려주고 {{var}} 만 바꾼다(vitest.setup) — 그래서 문구 대신 키로 확인한다.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDom } from '../../../test-support/ensure-dom';
import { mergedData, ruleOnlyData } from '../../../test-support/docs-health-fixture';
import { parseDocsHealth, type DocsHealth, type DocsHealthState } from '../../../lib/docs-health-api';
import { DocsHealthOverview } from '../DocsHealthOverview';
import { DocsHealthCleanup } from '../DocsHealthCleanup';

function parsed(raw: Record<string, unknown>): DocsHealth {
  const d = parseDocsHealth(raw);
  if (!d) throw new Error('fixture did not parse');
  return d;
}
const ready = (data: DocsHealth, extra: Partial<DocsHealthState> = {}): DocsHealthState => ({
  status: 'ready', data, refreshing: false, refresh: () => {}, ...extra,
});
const html = (state: DocsHealthState, onOpenDoc = () => {}) =>
  renderToStaticMarkup(<DocsHealthOverview health={state} onOpenDoc={onOpenDoc} />);

describe('상태', () => {
  it('읽는 중 — aria-busy 와 안내', () => {
    const h = html({ status: 'loading', data: null, refreshing: false, refresh: () => {} });
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain('ui:docs-health.state.loading');
  });
  it('읽지 못함 — 없음과 구분되는 문장과 다시 시도(CON-019)', () => {
    const h = html({ status: 'unreadable', data: null, refreshing: false, refresh: () => {} });
    expect(h).toContain('ui:docs-health.state.failed-title');
    expect(h).toContain('ui:docs-health.state.failed-body');
    expect(h).toContain('ui:docs-health.state.retry');
    expect(h).not.toContain('ui:docs-health.state.empty-title');
  });
  it('데이터 없음 — 시작 안내만', () => {
    const raw = { ...ruleOnlyData(), rules: [], rule_hits: [], rule_summary: { human_turns: 0, auto_only_turns: 0, unknown_turns: 0, decoded_commands: 0 } };
    const h = html(ready(parsed(raw)));
    expect(h).toContain('ui:docs-health.state.empty-title');
    expect(h).not.toContain('ui:docs-health.fix.title');
  });
  it('① 규칙 없음 — 손볼 문서 칸은 빈 값, 규칙 안내 문장', () => {
    const raw = { ...mergedData(), rules: [], rule_hits: [] };
    const h = html(ready(parsed(raw)));
    expect(h).toContain('ui:docs-health.fix.no-rule-title');
    expect(h).toContain('data-tip="ui:docs-health.strip.fix-none-tip"');
  });
  it('② 놓침 0 — 모든 규칙이 지켜졌습니다', () => {
    const raw = mergedData();
    raw.rule_hits = (raw.rule_hits as Array<Record<string, unknown>>).map((x) => ({ ...x, manual_turns: 0 }));
    raw.summary = { ...(raw.summary as object), needs_fix: 0 };
    expect(html(ready(parsed(raw)))).toContain('ui:docs-health.fix.zero');
  });
  it('사람 입력이 0턴이면 모든 규칙이 지켜졌습니다 대신 사람 입력이 없다고(직접 대조 #5)', () => {
    const raw = mergedData();
    raw.rule_hits = (raw.rule_hits as Array<Record<string, unknown>>).map((x) => ({ ...x, manual_turns: 0, called_turns: 0, guided_turns: 0 }));
    raw.rule_summary = { ...(raw.rule_summary as object), human_turns: 0 };
    raw.summary = { ...(raw.summary as object), needs_fix: 0 };
    const h = html(ready(parsed(raw)));
    expect(h).toContain('ui:docs-health.fix.no-human');
    expect(h).not.toContain('ui:docs-health.fix.zero');
  });
  it('다시 계산 중 표시', () => {
    expect(html(ready(parsed(mergedData()), { refreshing: true }))).toContain('ui:docs-health.strip.refreshing');
  });
});

describe('요약 띠와 손볼 문서', () => {
  const h = html(ready(parsed(mergedData())));
  it('네 칸: 손볼 1, 불린 2, 안 불린 1, 헛도는 2', () => {
    const cells = [...h.matchAll(/data-cell="(\w+)"[^>]*>[\s\S]*?<b class="dh-num">(\d+|-)<\/b>/g)].map((m) => [m[1], m[2]]);
    expect(cells).toEqual([['fix', '1'], ['called', '2'], ['unused', '1'], ['ghost', '2']]);
  });
  it('기준 줄: 사람 입력 500턴, 자동 입력 12턴, 판정 보류', () => {
    expect(h).toContain('ui:docs-health.strip.basis-value');
    expect(h).toContain('data-basis="human" data-count="500"');
    expect(h).toContain('data-basis="auto" data-count="12"');
    expect(h).toContain('data-basis="held" data-count="9"');
  });
  it('다른 세션 메시지·예약이 있으면 사람 입력과 나눠 두 수를 적고, 없으면 사람 입력만 적는다', () => {
    const raw = mergedData();
    raw.rule_summary = { ...(raw.rule_summary as object), human_turns: 4480, instructed_turns: 2418 };
    expect(html(ready(parsed(raw)))).toContain('ui:docs-health.strip.basis-value-instructed');
    expect(h).not.toContain('basis-value-instructed');
  });
  it('손볼 문서: push 는 손볼 묶음, gchat 은 넓은 규칙 묶음(K9)', () => {
    const fix = h.slice(h.indexOf('data-group="fix"'), h.indexOf('data-group="broad"'));
    const broad = h.slice(h.indexOf('data-group="broad"'), h.indexOf('data-group="ghost"'));
    expect(fix).toContain('push');
    expect(fix).not.toContain('gchat');
    expect(broad).toContain('gchat');
    expect(broad).toContain('ui:docs-health.broad.label');
    expect(broad).toContain('ui:docs-health.fix.broad-go');
  });
  it('불린 턴과 지침 적용 중은 두 칸(가운데점 없음)', () => {
    const row = h.slice(h.indexOf('data-doc="push"'));
    expect(row).toMatch(/data-col="called"[^>]*>4</);
    expect(row).toMatch(/data-col="guided"[^>]*>1</);
    expect(row).not.toContain('·');
  });
  it('규칙 범위는 가리기 대상, 찾는 명령(일반 명령)은 가리지 않는다(5.0.1 기획 결정 C)', () => {
    expect(h).toMatch(/class="dh-sig"[^>]*>git push</);
    expect(h).toMatch(/data-basis="scope"[\s\S]*?dh-masked/);
  });
  it('긴 명령 서명은 칸을 넘지 않고 말줄임, 전체는 툴팁(검증 발견 1)', () => {
    expect(h).toMatch(/class="dh-sig" data-tip="git push"/);
    const css = readFileSync(join(__dirname, '../../../../assets/css/meta-docs.css'), 'utf8');
    expect(css).toMatch(/\.dh-sig\s*\{[^}]*max-width:\s*100%[^}]*\}/);
    expect(css).toMatch(/\.dh-sig\s*\{[^}]*text-overflow:\s*ellipsis[^}]*\}/);
    expect(css).toMatch(/\.dh-sigs\s*\{[^}]*min-width:\s*0[^}]*\}/);
  });
  it('이름이 바뀐 문서 묶음', () => {
    const g = h.slice(h.indexOf('data-group="ghost"'));
    expect(g).toContain('commit-old');
    expect(g).toContain('ui:docs-health.fix.ghost-unregistered');
  });
  it('판정 보류는 기준 줄 한 곳에만(시안 대조 #10), 사유는 툴팁', () => {
    expect(h).toContain('data-tip="ui:docs-health.strip.held-tip"');
    expect(h).not.toContain('class="dh-held"');
  });
  it('이름 줄과 문장 줄을 나누고, 불린 턴 칸에 미터와 분모(시안 대조 #4)', () => {
    const row = h.slice(h.indexOf('data-doc="push"'));
    expect(row).toMatch(/class="dh-name-line"[\s\S]*?push[\s\S]*?class="dh-sentence-line"/);
    expect(row).toMatch(/class="dh-called-cell"[^>]*>[\s\S]*?class="dh-meter"[\s\S]*?data-col="called"[^>]*>4<[\s\S]*?\/ 29/);
  });
  it('기간 칸 툴팁이 고른 기간과 기본 30일을 밝힌다(시안 대조 #8)', () => {
    expect(h).toContain('data-tip="ui:docs-health.strip.period-tip"');
  });
});

describe('판정 보류 — 서버 held_groups', () => {
  it('held_groups 가 있으면 기준 줄 보류 수가 그 값', () => {
    const raw = mergedData();
    raw.rule_summary = { ...(raw.rule_summary as object), held_groups: 4 };
    const h = html(ready(parsed(raw)));
    expect(h).toContain('data-basis="held" data-count="4"');
  });
});

describe('클릭', () => {
  let root: Root | null = null;
  let host: HTMLElement;
  beforeAll(() => {
    ensureDom();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host?.remove();
  });
  const mount = (el: JSX.Element) => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(el));
  };

  it('손볼 문서 행을 누르면 그 문서(id·종류·이름)를 연다', () => {
    const onOpenDoc = vi.fn();
    mount(<DocsHealthOverview health={ready(parsed(mergedData()))} onOpenDoc={onOpenDoc} />);
    act(() => (host.querySelector('[data-doc="push"] button') as HTMLButtonElement).click());
    expect(onOpenDoc).toHaveBeenCalledWith({ id: 11, kind: 'skill', name: 'push' });
  });
  it('버튼은 공용 control 클래스(시안 대조 #6)', () => {
    mount(<DocsHealthOverview health={{ status: 'unreadable', data: null, refreshing: false, refresh: () => {} }} onOpenDoc={() => {}} />);
    expect((host.querySelector('button') as HTMLElement).className).toBe('control quiet');
  });
  it('다시 시도는 refresh 를 부른다', () => {
    const refresh = vi.fn();
    mount(<DocsHealthOverview health={{ status: 'unreadable', data: null, refreshing: false, refresh }} onOpenDoc={() => {}} />);
    act(() => (host.querySelector('button') as HTMLButtonElement).click());
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('정리 후보: 근거·제안, 파일은 고치지 않음, 목록 복사', async () => {
    const copy = vi.fn(async () => true);
    mount(<DocsHealthCleanup data={parsed(mergedData())} copy={copy} />);
    // 시안대로 처음엔 접혀 있다(직접 대조 #11).
    expect((host.querySelector('details.dh-cleanup') as HTMLDetailsElement).open).toBe(false);
    const text = host.textContent ?? '';
    expect(text).toContain('old-report');
    expect(text).toContain('ui:docs-health.cleanup.why-unused');
    expect(text).toContain('ui:docs-health.cleanup.action-rename');
    expect(text).toContain('ui:docs-health.cleanup.no-edit');
    await act(async () => (host.querySelector('[data-action="copy"]') as HTMLButtonElement).click());
    expect(copy).toHaveBeenCalledWith(expect.stringContaining('old-report'));
    expect(host.textContent).toContain('ui:docs-health.cleanup.copied');
  });
  // 5.0.0 #8(디자이너 4 반복 동작 대조): 접힘 표시가 CSS 글자 '▸/▾' 였다 — 공용 Chevron 으로.
  it('정리 후보 접힘 머리에 공용 Chevron(글자 삼각형 아님)', () => {
    mount(<DocsHealthCleanup data={parsed(mergedData())} copy={async () => true} />);
    const sum = host.querySelector('details.dh-cleanup > summary')!;
    expect(sum.querySelector('svg.dh-cleanup-chevron[data-dir]')).not.toBeNull();
  });
  it('이름이 바뀐 문서는 3줄만 보이고 나머지는 더 보기로 편다', () => {
    const raw = mergedData();
    raw.ghost = Array.from({ length: 5 }, (_, i) => ({ kind: 'skill', name: `old-${i}`, calls: 5 - i, last_used_at: null }));
    mount(<DocsHealthOverview health={ready(parsed(raw))} onOpenDoc={() => {}} />);
    const rows = () => host.querySelectorAll('[data-group="ghost"] [role="row"]').length;
    expect(rows()).toBe(3);
    const more = host.querySelector('[data-group="ghost"] [data-action="more"]') as HTMLButtonElement;
    expect(more.textContent).toContain('ui:docs-health.fix.ghost-more');
    act(() => more.click());
    expect(rows()).toBe(5);
    expect((host.querySelector('[data-group="ghost"] [data-action="more"]') as HTMLElement).textContent).toContain('ui:docs-health.fix.ghost-less');
  });
  it('정리 후보가 없으면 빈 문장', () => {
    const raw = { ...mergedData(), cleanup: [] };
    mount(<DocsHealthCleanup data={parsed(raw)} copy={async () => true} />);
    expect(host.textContent).toContain('ui:docs-health.cleanup.empty');
  });
});
