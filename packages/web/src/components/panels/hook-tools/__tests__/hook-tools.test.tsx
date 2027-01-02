/** hook-tools.test.tsx — 훅·도구별 시간과 토큰의 패널과 크게 연 판. 값은 모두 지어냈고 번역을 읽지 않아 문구는 열쇠로 온다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { HookRow, HookToolsAnswer, ToolServer } from '@spyglass/types';
import { DocsScreen } from '../../../../features/docs/DocsScreen';
import { setPrivacyMask } from '../../../../lib/privacy-mask';
import { initialSSEState, useSSEStore } from '../../../../stores/sse-store';
import { useViewStore } from '../../../../stores/view-store';
import { REREAD_MS } from '../Filling';
import { HookToolsPanel } from '../HookToolsPanel';
import { daysOf, eventName, eventShort, HOOK_TOOLS_PATH, hookToolsText, scaleOf, serverSize, spentText, toolSize } from '../hook-words';

const AT = new Date(2026, 4, 12, 10, 0).getTime();
const DAY = 86_400_000;
const t = (key: string, vars: Record<string, unknown> = {}): string => [key.replace('ui:', ''), ...Object.entries(vars).filter(([k]) => k !== 'count').map(([, v]) => String(v))].join(' ');

const server = (name: string | null, more: Partial<ToolServer> = {}): ToolServer => ({
  name, tokens: 4000, left_out: 0, uses: 0, since: null, tools: [{ name: `${name ?? 'Read'}-tool`, chars: 9000, tokens: 2200, uses: 0, last: null }], ...more,
});
const hook = (name: string, more: Partial<HookRow> = {}): HookRow => ({
  id: name, event: 'PreToolUse', name, command: `bash /made/up/${name}`, tools: ['Bash'], late: 2, times: null, slow: [{ at: AT, sessionId: 's1', turnId: 't1', ms: 60_000, late: true }], ...more,
});
const some = (): HookToolsAnswer => ({
  asOf: AT, filling: false, since: null, tokens: 20_000, unused: 4000, talks: 5, waited: 90_000, top: 300_000,
  servers: [server('maps'), server(null, { tokens: 16_000, uses: 640, tools: [{ name: 'Read', chars: 3000, tokens: 800, uses: 640, last: { at: AT, sessionId: 's2', turnId: null } }] })],
  hooks: [
    hook('lint.sh', { event: 'PostToolUse', late: 0, times: { runs: 96, median: 200, p95: 31_000, top: 300_000, total: 80_000, without: 70_000, dots: [100, 200, 300_000] } }),
    hook('check.sh'),
  ],
});

let answer: HookToolsAnswer | null;
let root: Root;
let host: HTMLElement;
let here: string;
const Where = (): null => { const l = useLocation(); here = l.pathname + l.search; return null; };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  answer = some();
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    if (new URL(input, 'http://x').pathname !== '/api/hook-tools') return new Promise<Response>(() => {});
    return answer === null ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ success: true, data: answer }));
  }));
  useViewStore.setState({ views: new Map() });
  useSSEStore.setState({ ...initialSSEState });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  act(() => setPrivacyMask(false));
  vi.unstubAllGlobals();
});

const settle = (): Promise<void> => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
const show = async (screen: 'panel' | 'board'): Promise<void> => {
  await act(async () => root.render(<MemoryRouter initialEntries={[screen === 'panel' ? '/docs' : HOOK_TOOLS_PATH]}><Where /><Routes><Route path="/docs/*" element={screen === 'panel' ? <HookToolsPanel /> : <DocsScreen />} /><Route path="*" element={null} /></Routes></MemoryRouter>));
  await settle();
};
const all = (selector: string): string[] => [...host.querySelectorAll(selector)].map((el) => el.textContent!);
const click = async (words: string): Promise<void> => {
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(words))!.click());
  await settle();
};

it('패널은 사용하지 않은 몫과 시간 초과를 보이고, 누르면 크게 열린다', async () => {
  await show('panel');
  expect(all('.hook-go')).toEqual([expect.stringContaining('ui:load.unused'), expect.stringContaining('check.sh')]);
  expect([...host.querySelectorAll('.hook-bar i')].map((i) => i.hasAttribute('data-unused'))).toEqual([true, false]);
  await click('check.sh');
  expect(here).toBe(HOOK_TOOLS_PATH);
});

it('아직 모으는 중이면 없다고 하지 않는다', async () => {
  answer = { ...some(), servers: [], hooks: [], tokens: null, unused: 0, waited: 0, filling: true };
  await show('panel');
  expect(host.textContent).toBe('ui:talks.filling');
  act(() => root.unmount());
  root = createRoot(host);
  await show('board');
  expect(host.textContent).toContain('ui:again.filling');
  expect(host.textContent).not.toMatch(/ui:load\.none|ui:dev\.export/);
});

it('일부만 모였으면 모인 것과 함께 그렇다고 하고, 다 모이면 저절로 바뀐다', async () => {
  const tick = vi.spyOn(globalThis, 'setInterval');
  answer = { ...some(), filling: true };
  await show('panel');
  expect(host.textContent).toContain('check.sh');
  expect(host.textContent).toContain('ui:talks.filling');
  answer = some();
  const reread = tick.mock.calls.find(([, ms]) => ms === REREAD_MS)![0] as () => void;
  tick.mockRestore();
  act(() => reread());
  await settle();
  expect(host.textContent).toContain('check.sh');
  expect(host.textContent).not.toContain('ui:talks.filling');
});

it('횟수와 그림은 빠짐없이 기록된 훅에만 있고, 나머지는 시간 초과만 적는다', async () => {
  await show('board');
  expect(all('button.hook-row.times')).toEqual([expect.stringContaining('lint.sh')]);
  expect(all('button.hook-row.late')).toEqual([expect.stringMatching(/check\.sh.*ui:load\.timeout/)]);
  expect(host.querySelectorAll('.hook-row.late .axis')).toHaveLength(0);
  expect(host.querySelectorAll('button.hook-row.times .axis i')).toHaveLength(3);
  expect(host.textContent).toContain('ui:load.silent');
});

it('줄을 펴면 명령 원문과 오래 걸린 요청이 있고, 누르면 그 요청으로 간다', async () => {
  await show('board');
  expect(host.textContent).not.toContain('bash /made/up/check.sh');
  await click('check.sh');
  expect(all('.hook-in .whole')).toEqual(['bash /made/up/check.sh']);
  await act(async () => host.querySelector<HTMLElement>('.hook-in .hook-turn')!.click());
  expect(here).toBe('/sessions/s1/all/t1');
});

it('어느 요청인지 모르는 기록은 그 대화로 간다', async () => {
  await show('board');
  await click('ui:load.builtin');
  await act(async () => host.querySelector<HTMLElement>('.hook-in .hook-turn')!.click());
  expect(here).toBe('/sessions/s2');
});

it('닫으면 문서의 한눈이고, 읽지 못하면 그렇다고 한다', async () => {
  answer = null;
  await show('board');
  expect(all('.load-failed')).toHaveLength(1);
  await click('ui:now.close');
  expect(here).toBe('/docs');
});

it('가리는 동안에는 이름과 명령이 없고 복사와 내보내기도 없다', async () => {
  act(() => setPrivacyMask(true));
  answer!.hooks[1]!.tools = ['Bash', 'mcp__maps__find'];
  await show('board');
  for (const row of host.querySelectorAll<HTMLElement>('button.hook-row')) await act(async () => row.click());
  expect(host.innerHTML).not.toMatch(/maps|lint\.sh|check\.sh|Read/);
  expect(host.textContent).not.toMatch(/ui:dev\.export|ui:main\.expand\.copy/);
});

it('눈금은 가장 큰 값까지 늘어나고 벗어나는 점이 없다', () => {
  const long = scaleOf(540_000);
  expect([long.at(10), long.at(50), long.at(540_000)]).toEqual([0, 0, 100]);
  expect(long.ticks).toEqual([100, 1000, 10_000, 60_000]);
  expect(scaleOf(0).ticks).toEqual([100, 1000, 10_000]);
});

it('몇십 ms 도 0 초가 아니고, 기록이 짧으면 그 날수다', () => {
  expect(spentText(30)).toContain('0.03');
  expect([daysOf(null, AT), daysOf(AT - 4.2 * DAY, AT), daysOf(AT, AT), daysOf(AT - 90 * DAY, AT)]).toEqual([30, 5, 1, 30]);
});

it('서버의 몫과 도구의 크기를 다른 말로 적고, 어림할 수 없으면 글자 수다', () => {
  expect(serverSize(t, { tokens: 0.2, left_out: 0 })).toBe('load.size <1');
  expect(serverSize(t, { tokens: null, left_out: 900 })).toBe('load.desc-chars 900');
  expect(toolSize(t, { tokens: 500, chars: 2000 })).toMatch(/^dev\.about /);
  expect(toolSize(t, { tokens: null, chars: 900 })).toBe('load.desc-chars 900');
});

it('아는 때만 이름을 풀고 나머지는 원문이다', () => {
  expect(eventName(t, { event: 'Stop', tools: [] })).toBe('load.at-stop');
  expect(eventName(t, { event: 'PreCompact', tools: [] })).toBe('PreCompact');
  expect(eventName(t, { event: 'PostToolBatch', tools: [] })).toBe('load.after-batch');
  expect(eventName(t, { event: 'PreToolUse', tools: ['Bash', 'Edit'] })).toBe('load.before-tool (Bash, Edit)');
});

it('도구가 넷부터는 앞의 셋과 나머지의 수다. 셋까지는 그대로 적는다', () => {
  const of = (tools: string[]): string => eventShort(t, { event: 'Stop', tools });
  expect(of(['Bash', 'Edit', 'Read'])).toBe('load.at-stop (Bash, Edit, Read)');
  expect(of(['Bash', 'Edit', 'Read', 'Write', 'Grep'])).toBe('load.at-stop (Bash, Edit, Read docs-detail.near-more 2)');
});

it('복사한 글에 서버와 훅이 모두 있다', () => {
  expect(hookToolsText(t, some())).toMatch(/maps[\s\S]*load\.builtin[\s\S]*lint\.sh[\s\S]*check\.sh/);
});
