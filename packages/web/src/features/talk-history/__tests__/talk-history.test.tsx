/**
 * talk-history.test.tsx — 대화의 「자세히」
 *
 * 긴 대화에서도 펼친 부탁이 바로 보이는지, 기록이 말하는 만큼만 말하는지, 돌아가는 곳이 맞는지 본다. 값은 모두 지어낸 것이다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { AskDid, TalkAsk, TalkLengthResponse, TalkStep } from '@spyglass/types';
import { LINE_HEIGHT } from '../../../components/pane/pane-window';
import { PaneScreen } from '../../../components/pane/PaneScreen';
import { useLeave } from '../../../app/window/use-return';
import type { PrivacyAlias } from '../../../lib/privacy-alias';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { useViewStore } from '../../../stores/view-store';
import { LANGS, msg } from '../../../test-support/locales';
import { historyPath, historyPlace, lengthPath, rawPath } from '../paths';
import { askRows, lengthWords, stepLines, type T } from '../history-words';
import { useOpenHistory, useTalkHistory } from '../use-talk-history';

describe('주소', () => {
  it('만든 주소를 그대로 읽는다. 한글과 빈칸, 빗금이 든 id 도 같다', () => {
    const id = '대화 1/2';
    expect(historyPlace(historyPath(id))).toEqual({ sessionId: id, tab: 'all', turn: null });
    expect(historyPlace(historyPath(id, '턴/1'))).toEqual({ sessionId: id, tab: 'all', turn: '턴/1' });
    expect([historyPlace(rawPath(id))?.tab, historyPlace(lengthPath(id))?.tab]).toEqual(['raw', 'full']);
  });
  it('다른 화면과 깨진 주소는 null 이다', () => {
    expect(['/sessions/a', '/sessions/a/etc', '/sessions/a/all/%E0%A4%A', '/'].map(historyPlace)).toEqual([null, null, null, null]);
  });
});

/** 시험의 화면에는 문구 대신 열쇠가 나온다. */
const ko = (key: string): string => `ui:${key}`;
/** 실제 문구. 빠진 값이 있으면 {{}} 가 남는다. */
const say = (lang: string): T => (key, vars = {}) => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{{${k}}}`, String(v)), msg(lang, key) ?? `없음 ${key}`);
const hide = (x: string | null | undefined): string => (x ? '가림' : '');
const MASKED: PrivacyAlias = { masked: true, session: () => '가림', project: () => '가림', input: hide, path: hide, content: hide };
const shown = (x: string | null | undefined): string => x ?? '';
const OPEN: PrivacyAlias = { masked: false, session: (_, x) => shown(x), project: (_, x) => shown(x), input: shown, path: shown, content: shown };
const ask = (i: number, over: Partial<TalkAsk> = {}): TalkAsk => ({ id: `a${i}`, turnId: `t${i}`, at: i, text: `부탁 ${i}`, ...over });
const KINDS: TalkStep[] = [
  { kind: 'skill', name: 'commit' }, { kind: 'agent', name: 'Explore' }, { kind: 'read', count: 1, name: 'a.ts' }, { kind: 'read', count: 40, name: null },
  { kind: 'edit', name: 'cart.ts' }, { kind: 'write', name: 'b.md' }, { kind: 'use', name: 'chrome' }, { kind: 'run', text: 'bun test' }, { kind: 'web', text: '날씨' },
  { kind: 'question', text: '어느 쪽?' }, { kind: 'permission', text: 'rm x' }, { kind: 'failed', text: 'bun x', count: 1 }, { kind: 'failed', text: 'bun y', count: 4 },
];

describe('화면', () => {
  let container: HTMLDivElement;
  let root: Root;
  let answers: Record<string, unknown>;
  let asked: string[];
  let at = '';
  const texts = (s: string): string[] => [...document.querySelectorAll(s)].map((e) => e.textContent ?? '');
  const click = async (label: string): Promise<void> => {
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.startsWith(label));
    await act(async () => button!.click());
  };

  function Talk(): ReactElement {
    const { pathname } = useLocation();
    at = pathname;
    const { on, detail, back } = useTalkHistory();
    const open = useOpenHistory('s');
    const leave = useLeave();
    if (pathname === '/') return <button onClick={() => leave(historyPath('s', 't3'))}>바로</button>;
    return <PaneScreen items={[{ id: 's', name: '대화', why: '' }]} selected="s" onSelect={() => {}} detail={on ? detail : { head: '마지막 답의 글', more: { run: open } }} back={back} />;
  }
  const show = (path: string): Promise<void> => act(async () => root.render(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Talk /></MemoryRouter>,
  ));

  beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
  beforeEach(() => {
    useViewStore.setState({ views: new Map() });
    asked = [];
    answers = { asks: { rows: [3, 2, 1].map((i) => ask(i)) }, did: { did: { a3: 'edit', a2: 'answer' } }, steps: { ask: 'a2', steps: [{ kind: 'run', text: 'bun test' }], more: 0, answer: '고쳤습니다.' } };
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const what = /\/api\/talks\/(\w+)/.exec(input)![1];
      asked.push(what);
      const data = answers[what];
      return { ok: data !== undefined, status: data === undefined ? 500 : data === null ? 404 : 200, json: async () => ({ success: true, data }) };
    }));
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    setPrivacyMask(false);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('부탁 1,252개에서도 펼친 부탁을 보이는 자리로 데려오고, 보이는 줄만 그린다', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    answers.asks = { rows: Array.from({ length: 1252 }, (_, i) => ask(1252 - i)) };
    answers.steps = { ...(answers.steps as object), ask: 'a300' };
    await show(historyPath('s', 't300'));
    const top = (1252 - 300) * LINE_HEIGHT;
    const scrolled = document.querySelector('.pane-detail')!.scrollTop;
    expect(scrolled).toBeLessThanOrEqual(top);
    expect(scrolled + 700).toBeGreaterThan(top + LINE_HEIGHT);
    expect(texts('[data-open] button')).toEqual(['부탁 300']);
    expect(texts('[data-open] li')).toEqual(['bun test', '고쳤습니다.']);
    expect(document.querySelectorAll('.pane-line').length).toBeLessThan(60);
  });

  it('글과 단계를 먼저 읽고 한 일은 그 뒤에 읽는다. 다른 부탁을 펼쳐도 한 일은 남아 있다', async () => {
    await show(historyPath('s', 't2'));
    expect(asked).toEqual(['asks', 'steps', 'did']);
    expect(texts('.pane-line')).toEqual([`부탁 3${ko('history.did.edit')}`, '부탁 2', '부탁 1']);
    await click('부탁 1');
    expect([at, asked.filter((a) => a === 'did').length]).toEqual([historyPath('s', 'a1'), 1]);
    expect(texts('.pane-line')).toEqual([`부탁 3${ko('history.did.edit')}`, `부탁 2${ko('history.did.answer')}`, '부탁 1']);
    await click('부탁 1');
    expect([at, document.querySelector('[data-open]')]).toEqual([historyPath('s'), null]);
  });

  it('자동으로 이어 간 턴이면 서버가 찾아 준 부탁을 펼치고, 모르는 턴이면 접힌 채 둔다', async () => {
    await show(historyPath('s', 'auto'));
    expect(texts('[data-open] button')).toEqual(['부탁 2']);
    act(() => root.unmount());
    root = createRoot(container);
    useViewStore.setState({ views: new Map() });
    answers.steps = null;
    await show(historyPath('s', 'gone'));
    expect([texts('.pane-line').length, document.querySelector('[data-open]')]).toEqual([3, null]);
  });

  it('부탁이 하나도 없으면 까닭 한 줄, 읽지 못했으면 다시 시도다', async () => {
    answers.asks = { rows: [] };
    await show(historyPath('s'));
    expect([texts('h1'), texts('.pane-todo')]).toEqual([[ko('history.asks.none')], [ko('history.asks.none-why')]]);
    act(() => root.unmount());
    root = createRoot(container);
    useViewStore.setState({ views: new Map() });
    delete answers.asks;
    await show(historyPath('s'));
    expect(texts('h1')).toEqual([ko('history.down.head')]);
    answers.asks = { rows: [ask(1)] };
    await click(ko('history.down.button'));
    expect(texts('h1')).toEqual([ko('history.asks.head')]);
  });

  it('「자세히」로 열었으면 마지막 답으로, 다른 화면에서 바로 왔으면 그 화면으로 돌아간다', async () => {
    await show('/sessions/s');
    await click(ko('pane.more'));
    expect(at).toBe(historyPath('s'));
    await click(ko('history.raw.head'));
    await click(ko('history.back'));
    expect([at, texts('h1')]).toEqual(['/sessions/s', ['마지막 답의 글']]);
    act(() => root.unmount());
    root = createRoot(container);
    await show('/');
    await click('바로');
    expect(texts('.pane-back')).toEqual([ko('window.now')]);
    await click(ko('window.now'));
    expect(at).toBe('/');
  });

  it('길이 막대를 그린다. 칸이 하나면 견줄 것이 없어 그리지 않는다', async () => {
    answers.length = { share: 0.5, stage: null, bars: [1, 2] };
    await show(lengthPath('s'));
    expect([texts('h1'), document.querySelectorAll('.pane-bars rect').length]).toEqual([[ko('history.length.ok')], 2]);
    act(() => root.unmount());
    root = createRoot(container);
    useViewStore.setState({ views: new Map() });
    answers.length = { share: 0.5, stage: null, bars: [1] };
    await show(lengthPath('s'));
    expect(document.querySelector('.pane-bars')).toBeNull();
  });

  it('원본: 잘랐으면 그렇다고 하고, 없으면 없다고 한다', async () => {
    answers.raw = { text: '{"role":"user"}', cut: true };
    await show(rawPath('s'));
    expect([texts('.pane-todo'), texts('code')]).toEqual([[ko('history.raw.todo-cut')], ['{"role":"user"}']]);
    act(() => root.unmount());
    root = createRoot(container);
    useViewStore.setState({ views: new Map() });
    answers.raw = { text: null, cut: false };
    await show(rawPath('s'));
    expect([texts('h1'), texts('code')]).toEqual([[ko('history.raw.none')], []]);
  });

  it('가리면 부탁과 단계의 글이 화면에 남지 않는다', async () => {
    setPrivacyMask(true);
    await show(historyPath('s', 't2'));
    const all = document.querySelector('.pane-detail')!.textContent!;
    for (const word of ['부탁', 'bun test', '고쳤습니다']) expect(all).not.toContain(word);
  });
});

describe('말', () => {
  const answer = { ask: 'a2', steps: KINDS, more: 3, answer: '고쳤습니다.' };
  const WORDS = ['commit', 'Explore', 'a.ts', 'cart.ts', 'b.md', 'chrome', 'bun', '날씨', '어느 쪽', 'rm x', '고쳤습니다'];

  it('단계를 네 언어의 말로 바꾸고, 가리면 업무 글이 하나도 남지 않는다', () => {
    for (const lang of LANGS) {
      const lines = stepLines(say(lang), OPEN, answer).join('\n');
      for (const word of WORDS) expect(lines, lang).toContain(word);
      expect(lines).not.toMatch(/\{\{|없음 ui:/);
      const masked = stepLines(say(lang), MASKED, answer);
      expect(masked).toHaveLength(KINDS.length + 2);
      for (const word of WORDS) expect(masked.join('\n')).not.toContain(word);
    }
    expect(stepLines(say('ko'), OPEN, answer).slice(3, 5)).toEqual(['파일 40개를 읽음', 'cart.ts 를 고침']);
    expect(stepLines(say('ko'), OPEN, { ask: 'a', steps: [], more: 0, answer: null })).toEqual([msg('ko', 'ui:history.step.none')]);
  });

  it('한 일의 말이 네 언어에 모두 있다', () => {
    const kinds: AskDid[] = ['edit', 'write', 'agent', 'run', 'read', 'use', 'answer', 'permission', 'question', 'stuck', 'running', 'stopped'];
    for (const lang of LANGS) for (const kind of kinds) {
      const [row] = askRows({ t: say(lang), privacy: OPEN, asks: [ask(1)], did: { a1: kind }, open: null, steps: undefined, go: () => {} });
      expect(row!.why).not.toContain('없음 ui:');
    }
  });

  it('길이: 길면 새 대화를 권하고, 아니면 이어서 써도 된다고 한다. 모르면 수를 말하지 않는다', () => {
    const of = (x: TalkLengthResponse): string => Object.values(lengthWords(say('ko'), x)).join(' ');
    expect(of({ share: 0.738, stage: 'warn', bars: [1, 2] })).toBe('이 대화는 너무 길어졌습니다 담을 수 있는 길이의 74%를 썼습니다. 다음 부탁은 새 대화에서 시작하세요.');
    expect(of({ share: 0.41, stage: null, bars: [1] })).toBe('이어서 써도 됩니다 담을 수 있는 길이의 41%를 썼습니다.');
    expect(of({ share: null, stage: null, bars: [1, 2] })).toBe(msg('ko', 'ui:history.length.shrunk')!);
    expect(of({ share: null, stage: null, bars: [] })).toBe(msg('ko', 'ui:history.length.none')!);
  });
});
