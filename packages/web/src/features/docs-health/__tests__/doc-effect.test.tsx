/**
 * 문서 건강 5.1 고친 뒤 효과(HR6, 기획 6절·K6) — judge/DocEffect 부품 셋.
 *   - useDocEffect: 문서·프로젝트마다 효과를 한 번 읽는다. 404 는 unavailable(칸 숨김), 고친 적 없음은 ready + null.
 *   - DocEffectLine: 표본 부족(short)이면 절 없이 한 줄 셋('고친 뒤 효과' · '{날짜}에 고침' · '사람 턴 n/20'),
 *     툴팁 문장은 화면 읽기 프로그램에도 읽힌다(aria-describedby). 고친 지 창 길이가 안 지남(waiting)은 '비교까지 n일'.
 *   - DocEffectSection: ready 일 때만 절(놓침 전후, 전후 표, 같은 기간 바뀐 문서 경고). 그 밖은 아무것도 그리지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { parseDocEffect, type DocEffect } from '../../../lib/docs-health-cases-api';
import { DocEffectLine, DocEffectSection, useDocEffect, type DocEffectState } from '../judge/DocEffect';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CHANGED_AT = Date.UTC(2026, 10, 28, 3); // 11월 28일(어느 시간대든 같은 날)
const side = (human_turns: number, miss: number | null = null) => ({ human_turns, miss, judged_rate: null, candidates_per_100: null });
const rawEffect = (over: Record<string, unknown> = {}) => ({
  status: 'ready', changed_at: CHANGED_AT, window_days: 14, min_turns: 20, days_left: null, n: null, project: 'hub',
  before: { human_turns: 41, miss: 5, judged_rate: 0.4, candidates_per_100: 12 },
  after: { human_turns: 38, miss: 1, judged_rate: 0.75, candidates_per_100: 3 },
  held: 2, same_doc_changes: 0, other_changed_docs: 2,
  other_changed: [{ kind: 'skill', name: 'push' }, { kind: 'agent', name: 'blog-editor' }],
  ...over,
});
const effect = (over: Record<string, unknown> = {}): DocEffect => parseDocEffect(rawEffect(over))!;
const shortEffect = () => effect({ status: 'short', n: 9, before: side(26), after: side(9) });

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  // 키와 보간 값을 함께 보이는 t — 문구에 어떤 값이 들어갔는지 확인한다.
  globalThis.__setTestT?.((key, vars) => (vars ? `${key}(${Object.entries(vars).map(([k, v]) => `${k}=${String(v)}`).join(',')})` : key));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const mount = (node: ReactElement) => act(() => root.render(node));
const text = () => container.textContent ?? '';

describe('DocEffectLine — 표본 부족 한 줄', () => {
  it('short 면 고친 뒤 효과 · 고친 날 · 사람 턴 n/20 세 칸을 한 줄로 그린다', () => {
    mount(<DocEffectLine effect={shortEffect()} />);
    const line = container.querySelector('[data-effect="short"]');
    expect(line).not.toBeNull();
    const parts = [...line!.children].filter((e) => !e.classList.contains('dhd-sr')).map((e) => e.textContent);
    expect(parts[0]).toBe('ui:docs-health.effect.title');
    expect(parts[1]).toMatch(/^ui:docs-health\.effect\.changed-on\(date=.*28.*\)$/);
    expect(parts[2]).toBe('ui:docs-health.effect.turns-progress(n=9,min=20)');
    // '아직 비교할 만큼 쌓이지 않았습니다' 문장은 쓰지 않는다(기획 결정).
    expect(text()).not.toMatch(/not-enough|쌓이지/);
  });

  it('툴팁 문장은 화면 읽기 프로그램에도 읽힌다(aria-describedby 가 그 문장을 가리킨다)', () => {
    mount(<DocEffectLine effect={shortEffect()} />);
    const progress = container.querySelector('[data-effect="short"] [aria-describedby]');
    expect(progress).not.toBeNull();
    const tip = 'ui:docs-health.effect.short-tip(days=14,min=20)';
    expect(progress!.getAttribute('data-tip')).toBe(tip);
    const described = document.getElementById(progress!.getAttribute('aria-describedby')!);
    expect(described?.textContent).toBe(tip);
  });

  it('waiting 이면 고친 날과 비교까지 남은 날, 툴팁은 창이 모이면 비교한다는 문장(디자이너 4)', () => {
    mount(<DocEffectLine effect={effect({ status: 'waiting', days_left: 6, before: side(30), after: side(12) })} />);
    const line = container.querySelector('[data-effect="waiting"]');
    expect(line).not.toBeNull();
    expect(line!.textContent).toContain('ui:docs-health.effect.waiting(count=6)');
    expect(line!.textContent).toContain('ui:docs-health.effect.changed-on');
    const left = line!.querySelector('[aria-describedby]')!;
    expect(left.getAttribute('data-tip')).toBe('ui:docs-health.effect.waiting-tip(days=14)');
    expect(document.getElementById(left.getAttribute('aria-describedby')!)?.textContent).toBe('ui:docs-health.effect.waiting-tip(days=14)');
  });

  it("남은 날이 없거나 0 이면 '비교까지 0일' 대신 '-' 를 둔다", () => {
    for (const days_left of [0, null]) {
      mount(<DocEffectLine effect={effect({ status: 'waiting', days_left, before: side(30), after: side(12) })} />);
      expect(text()).not.toContain('effect.waiting(');
      expect(container.querySelector('.dhd-fx-line')!.lastElementChild!.textContent).toBe('-');
    }
  });

  it('답을 기다리는 동안에도, 고친 적이 없거나 숫자가 없어도 줄은 하나 있다 — 늦게 온 답이 아래를 밀지 않는다', () => {
    const lines = (): string[] => [...container.querySelectorAll('.dhd-fx-line')].map((e) => e.lastElementChild!.textContent!.trim());
    mount(<DocEffectLine effect={null} loading />);
    const line = container.querySelector('.dhd-fx-line');
    expect(line!.getAttribute('aria-busy')).toBe('true');
    mount(<DocEffectLine effect={null} />);
    expect(container.querySelector('.dhd-fx-line')).toBe(line);
    expect(lines()).toEqual(['-']);
    mount(<DocEffectLine effect={effect({ status: 'trimmed', before: side(0), after: side(25) })} />);
    expect(lines()).toEqual(['-']);
  });

  it('비교가 되면 숫자는 아래 절에만 있고 줄에는 고친 날만 적는다', () => {
    mount(<DocEffectLine effect={effect()} />);
    const line = container.querySelector('.dhd-fx-line')!;
    expect(line.children).toHaveLength(2);
    expect(line.lastElementChild!.textContent).toContain('ui:docs-health.effect.changed-on');
  });
});

describe('DocEffectSection — 비교 절', () => {
  it('ready 면 놓침 전후, 전후 표, 같은 기간 바뀐 문서 경고를 그린다', () => {
    mount(<DocEffectSection effect={effect()} />);
    const sec = container.querySelector('section[data-effect="ready"]');
    expect(sec).not.toBeNull();
    expect(sec!.querySelector('h3')!.textContent).toContain('ui:docs-health.effect.title');
    expect(sec!.querySelector('.dhd-verdict strong')!.textContent).toBe('5→1');
    const rows = [...sec!.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent));
    expect(rows).toContainEqual(['ui:docs-health.effect.row-turns', '41', '38']);
    expect(rows).toContainEqual(['ui:docs-health.effect.row-miss', '5', '1']);
    expect(rows).toContainEqual(['ui:docs-health.effect.row-judged-rate', '40%', '75%']);
    expect(rows).toContainEqual(['ui:docs-health.effect.row-candidates', '12', '3']);
    expect(text()).toContain('ui:docs-health.effect.held(count=2)');
    expect(text()).toContain('ui:docs-health.effect.others-title(count=2)');
    expect(text()).toContain('push');
    expect(text()).toContain('blog-editor');
  });

  it('판정·후보 숫자가 양쪽 다 없으면 그 줄을 빼고, 같은 문서가 또 바뀌었으면 알린다', () => {
    mount(<DocEffectSection effect={effect({ before: side(41, 5), after: side(38, 1), other_changed_docs: 0, other_changed: [], same_doc_changes: 1 })} />);
    const heads = [...container.querySelectorAll('tbody th')].map((th) => th.textContent);
    expect(heads).toEqual(['ui:docs-health.effect.row-turns', 'ui:docs-health.effect.row-miss']);
    expect(text()).not.toContain('others-title');
    expect(text()).toContain('ui:docs-health.effect.same-doc(count=1)');
  });

  it('short·waiting·trimmed 이면 절을 만들지 않는다', () => {
    mount(<>
      <DocEffectSection effect={shortEffect()} />
      <DocEffectSection effect={effect({ status: 'waiting', days_left: 3, before: side(30), after: side(5) })} />
      <DocEffectSection effect={effect({ status: 'trimmed', before: side(0), after: side(25) })} />
    </>);
    expect(container.innerHTML).toBe('');
  });
});

describe('useDocEffect — 읽기', () => {
  let seen: DocEffectState[] = [];
  function Probe({ docId, project }: { docId: number; project: string | null }): null {
    seen.push(useDocEffect(docId, project));
    return null;
  }
  const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  beforeEach(() => { seen = []; });

  it('문서·프로젝트마다 한 번 읽고, 바뀌면 다시 읽는다', async () => {
    const fetchMock = vi.fn(async () => ok(rawEffect()));
    vi.stubGlobal('fetch', fetchMock);
    mount(<Probe docId={11} project="hub" />);
    expect(seen.at(-1)!.status).toBe('loading');
    await flush();
    expect(seen.at(-1)!.status).toBe('ready');
    expect(seen.at(-1)!.data!.status).toBe('ready');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe('/api/docs-health/docs/11/effect?project=hub');
    mount(<Probe docId={11} project="hub" />);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    mount(<Probe docId={12} project={null} />);
    // 다른 문서로 가면 앞 문서 숫자를 남기지 않는다.
    expect(seen.at(-1)!.data).toBeNull();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String((fetchMock.mock.calls[1] as unknown[])[0])).toBe('/api/docs-health/docs/12/effect');
  });

  it('404 는 unavailable, 고친 적 없음(changed_at null)은 ready + null, 그 밖의 실패는 unreadable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    mount(<Probe docId={11} project={null} />);
    await flush();
    expect(seen.at(-1)).toEqual({ status: 'unavailable', data: null });

    vi.stubGlobal('fetch', vi.fn(async () => ok({ ...rawEffect(), changed_at: null })));
    mount(<Probe docId={13} project={null} />);
    await flush();
    expect(seen.at(-1)).toEqual({ status: 'ready', data: null });

    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    mount(<Probe docId={14} project={null} />);
    await flush();
    expect(seen.at(-1)).toEqual({ status: 'unreadable', data: null });
  });
});
