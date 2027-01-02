/** subagents-panel.test.tsx — 「서브에이전트 작업」. 값은 모두 지어냈고 번역을 읽지 않아 문구는 열쇠로 온다. */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { TalkSubagentRun, TalkSubagents } from '@spyglass/types';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { putView, useViewStore, viewKey } from '../../../stores/view-store';
import { SubagentsPanel, subagentsBlocked } from '../SubagentsPanel';

const run = (id: string, weight: number, more: Partial<TalkSubagentRun> = {}): TalkSubagentRun =>
  ({ id, name: `${id} 모으기`, type: 'finder', turnId: `t-${id}`, weight, ms: 61_000, model: 'claude-haiku-5-5', guessed: false, ...more });

let answer: TalkSubagents;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: answer }))));
  useViewStore.setState({ views: new Map() });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  act(() => setPrivacyMask(false));
  vi.unstubAllGlobals();
});

const show = async (turnId?: string): Promise<void> => {
  await act(async () => { root.render(<MemoryRouter><SubagentsPanel place={{ talkId: 's 1', turnId, turnPath: (turn) => `/go/${turn}` }} /></MemoryRouter>); });
  await act(async () => { await new Promise((done) => setTimeout(done)); });
};
const links = (): HTMLAnchorElement[] => [...host.querySelectorAll<HTMLAnchorElement>('.tool-rows a')];
const names = (within = ''): string[] => [...host.querySelectorAll(`${within} .panel-pair b`)].map((b) => b.textContent!);

it('누르면 맡긴 요청으로 가고, 보고 있는 요청이 맡긴 것은 고른 모습이다', async () => {
  answer = { used: 300, of: 1_000, runs: [run('가', 200), run('나', 100)] };
  await show('t-나');
  expect(links().map((a) => [a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([['/go/t-가', null], ['/go/t-나', 'true']]);
  expect([...host.querySelectorAll<HTMLElement>('.meter b')].map((b) => b.style.width)).toEqual(['100%', '50%']);
});

it('합과 몫은 저마다 끊기지 않는 덩이라, 좁으면 뒤의 것이 통째로 내려간다', async () => {
  answer = { used: 300, of: 1_000, runs: [run('가', 300)] };
  await show();
  expect([...host.querySelector('.sub-sum')!.children].map((e) => e.textContent)).toEqual(['ui:panels.sub-used', 'ui:panels.sub-share']);
  expect(readFileSync('src/components/panels/panels.css', 'utf8')).toContain('.sub-sum > * { display: inline-block; }');
});

it('맡긴 요청을 모르는 것은 누를 수 없고 아래에 따로 모은다', async () => {
  answer = { used: 300, of: 1_000, runs: [run('모름', 200, { turnId: null }), run('나', 100)] };
  await show();
  expect(links()).toHaveLength(1);
  expect(names('.sub-loose')).toEqual(['모름 모으기']);
  expect(host.querySelector('.sub-loose p')!.textContent).toBe('ui:panels.sub-loose');
});

it('확인하지 못한 모델만 추정이라고 적고, 모르는 시간과 모델은 적지 않는다', async () => {
  answer = { used: 6, of: 9, runs: [run('가', 3), run('나', 2, { guessed: true }), run('다', 1, { ms: null, model: null, guessed: true })] };
  await show();
  const notes = [...host.querySelectorAll('.tool-rows small')].map((s) => s.textContent!);
  expect(notes.map((s) => s.includes('sub-guessed'))).toEqual([false, true, false]);
  expect(notes[0]).toContain('Haiku');
  expect(notes[2]).toBe('');
});

it('모델을 부른 기록이 없는 일은 쓴 양을 0 으로 적지 않고 비운다', async () => {
  answer = { used: 3, of: 9, runs: [run('가', 3), run('나', 0, { guessed: true })] };
  await show();
  expect([...host.querySelectorAll('.tool-rows .panel-pair')].map((p) => p.children.length)).toEqual([2, 1]);
  expect(host.querySelectorAll('.tool-rows .meter')).toHaveLength(1);
});

it('이름을 모르면 에이전트의 이름으로 적는다. 「정보 숨기기」면 둘 다 가린다', async () => {
  answer = { used: 2, of: 9, runs: [run('가', 3), run('나', 2, { name: null }), run('다', 1, { name: null, type: null })] };
  await show();
  expect(names()).toEqual(['가 모으기', 'finder', 'ui:panels.tool-agent']);
  act(() => setPrivacyMask(true));
  expect(host.textContent).not.toMatch(/모으기|finder/);
});

it('많으면 여섯까지 보이고, 누르면 모두 보인다', async () => {
  answer = { used: 45, of: 99, runs: Array.from({ length: 9 }, (_, i) => run(`${i}`, 9 - i)) };
  await show();
  expect(links()).toHaveLength(6);
  await act(async () => host.querySelector<HTMLButtonElement>('.panel-do')!.click());
  expect(links()).toHaveLength(9);
});

it('맡긴 일이 없다고 확인된 대화에서만 켤 수 없다', () => {
  const key = viewKey('session-summary', 's 1');
  expect(subagentsBlocked({ talkId: 's 1' })).toBeNull();
  for (const [hasSubagents, why] of [[null, null], [true, null], [false, 'ui:panels.sub-none']] as const) {
    putView(key, { hasSubagents });
    expect(subagentsBlocked({ talkId: 's 1' })).toBe(why);
  }
});
