/** tools-panel.test.tsx — 「도구와 걸린 시간」. 값은 모두 지어냈고 번역을 읽지 않아 문구는 열쇠로 온다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { TalkTool, TalkTools } from '@spyglass/types';
import { i18next } from '../../../lib/i18n';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { useViewStore } from '../../../stores/view-store';
import { ToolsPanel, tookName } from '../ToolsPanel';
import type { PanelPlace } from '../types';

const tool = (kind: TalkTool['kind'], calls: number, ms: number | null, more: Partial<TalkTool> = {}): TalkTool => ({ kind, name: null, calls, failed: 0, ms, ...more });
const SLOW = { turnId: 't3', kind: 'run' as const, name: '시험 돌리기', ms: 252_000 };

let answer: TalkTools;
let urls: string[];
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  urls = [];
  vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(String(u)); return new Response(JSON.stringify({ success: true, data: answer })); }));
  useViewStore.setState({ views: new Map() });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setPrivacyMask(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = async (place: PanelPlace): Promise<void> => {
  await act(async () => { root.render(<MemoryRouter><ToolsPanel place={place} /></MemoryRouter>); });
  await act(async () => { await new Promise((done) => setTimeout(done)); });
};
const rows = (): string[] => [...host.querySelectorAll('.tool-rows li')].map((li) => li.textContent!);
const bars = (): string[] => [...host.querySelectorAll<HTMLElement>('.meter b')].map((b) => b.style.width);
const button = (words: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(words));

it('막대는 잰 시간의 몫이고, 시간을 모르는 것은 횟수만 적는다', async () => {
  answer = { tools: [tool('run', 78, 300_000, { failed: 3 }), tool('edit', 24, 100_000), tool('agent', 2, null)], slowest: null };
  await show({ talkId: 's 1' });
  expect(urls).toContain('/api/talks/tools?id=s%201');
  expect(rows()).toEqual([expect.stringContaining('ui:panels.tool-run'), expect.stringContaining('ui:panels.tool-edit'), 'ui:panels.tool-agentui:panels.times']);
  expect(rows().map((r) => r.includes('ui:panels.tool-failed'))).toEqual([true, false, false]);
  expect(bars()).toEqual(['75%', '25%']);
  expect(host.querySelector('.tool-slow')).toBeNull();
});

it('가장 오래 걸린 하나를 누르면 그 차례로 간다. 가리는 동안은 이름 대신 종류만 적는다', async () => {
  answer = { tools: [tool('run', 1, 252_000)], slowest: SLOW };
  await show({ talkId: 's1' });
  const slow = host.querySelector('.tool-slow')!;
  expect([slow.textContent, slow.getAttribute('href')]).toEqual([expect.stringContaining('시험 돌리기'), '/sessions/s1?turn=t3']);
  await act(async () => setPrivacyMask(true));
  expect(host.textContent).not.toContain('시험 돌리기');
  expect(host.querySelector('.tool-slow')!.textContent).toContain('ui:panels.tool-run');
});

it('도구가 많으면 여섯까지 보이고 나머지는 펼친다', async () => {
  answer = { tools: Array.from({ length: 9 }, (_, i) => tool('use', 1, 1000, { name: `도구 ${i}` })), slowest: null };
  await show({ talkId: 's1' });
  expect(rows()).toHaveLength(6);
  await act(async () => button('ui:panels.more')!.click());
  expect(rows()).toHaveLength(9);
});

it('고른 대화가 없으면 읽지 않고, 쓴 도구가 없으면 그렇게 말한다', async () => {
  answer = { tools: [], slowest: null };
  await show({ talkId: null });
  expect([host.textContent, urls.filter((u) => u.startsWith('/api'))]).toEqual(['ui:panels.pick', []]);
  await show({ talkId: 's1' });
  await vi.waitFor(() => expect(host.textContent).toBe('ui:panels.tool-none'));
});

it('기록이 정리된 대화면 없었다고 하지 않는다', async () => {
  const cleaned = { calls: 9, usage_weight: 100, model: null, first_at: 1, last_at: 2, project_name: null, project_alias_no: null };
  vi.stubGlobal('fetch', vi.fn(async (u: string) => (String(u).endsWith('/summary')
    ? new Response(JSON.stringify({ success: false, cleaned }), { status: 404 })
    : new Response(JSON.stringify({ success: true, data: { tools: [], slowest: null } })))));
  await show({ talkId: 's1' });
  await vi.waitFor(() => expect(host.textContent).toBe('ui:talks.cleaned'));
});

it.each([[400, '0.4초'], [14_000, '14초'], [552_000, '9분 12초'], [600_000, '10분'], [7_500_000, '2시간 5분']])('걸린 시간을 적는다: %i', (ms, wanted) => {
  vi.spyOn(i18next, 'language', 'get').mockReturnValue('ko');
  expect(tookName(ms)).toBe(wanted);
});
