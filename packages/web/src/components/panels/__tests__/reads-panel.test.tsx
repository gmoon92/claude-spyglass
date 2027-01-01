/** reads-panel.test.tsx — 「이 대화가 읽은 규칙과 스킬」. 값은 모두 지어냈고 번역을 읽지 않아 문구는 열쇠로 온다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useViewStore } from '../../../stores/view-store';
import { ReadsPanel } from '../ReadsPanel';

let reads: { rules: string[]; skills: { name: string; calls: number }[] };
let docs: { id: number; kind: string; name: string }[];
let misses: { judged_to: number | null; turns: object[] } | null;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  reads = { rules: [], skills: [] };
  docs = [];
  misses = { judged_to: 9, turns: [] };
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    const health = { range: { from: 0, to: 1 }, rule_summary: {}, summary: {}, rules: [], rule_hits: [], copy_only_docs: [], docs: docs.map((d) => ({ ...d, locations: [], calls: 0 })) };
    const data = String(u).includes('/misses') ? misses : String(u).includes('/docs-health') ? health : reads;
    return new Response(JSON.stringify({ success: data !== null, status: 'ready', data }), { status: data === null ? 500 : 200 });
  }));
  useViewStore.setState({ views: new Map() });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const go = vi.fn();
const show = async (): Promise<string> => {
  await act(async () => { root.render(<MemoryRouter><ReadsPanel place={{ talkId: 's1' }} go={go} /></MemoryRouter>); });
  await act(async () => { await new Promise((done) => setTimeout(done)); });
  return host.textContent!;
};

it('놓친 것이 먼저이고, 누르면 그 차례로 간다', async () => {
  reads = { rules: ['/w/shop/CLAUDE.md'], skills: [{ name: '보고서 쓰는 법', calls: 2 }] };
  misses = { judged_to: 9, turns: [{ turn_id: 't4', turn_at: 5, misses: [{ doc: '화면 문구 기준', kind: 'skill' }] }] };
  await show();
  expect([...host.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['ui:panels.read-missed', 'ui:panels.read-skills', 'ui:panels.read-rules']);
  const missed = host.querySelector('a')!;
  expect([missed.textContent, missed.getAttribute('href')]).toEqual(['화면 문구 기준', '/sessions/s1?turn=t4']);
  expect(host.textContent).toContain('shop/CLAUDE.md');
});

it('아직 가리기 전이면 그렇다고 적고, 못 읽었으면 아무 말도 하지 않는다', async () => {
  reads = { rules: [], skills: [{ name: '보고서 쓰는 법', calls: 2 }] };
  misses = { judged_to: null, turns: [] };
  expect(await show()).toContain('ui:panels.read-waiting');
  act(() => root.unmount());
  useViewStore.setState({ views: new Map() });
  root = createRoot(host);
  misses = null;
  expect(await show()).not.toContain('ui:panels.read-waiting');
});

it('읽은 것이 없으면 그렇게 말한다', async () => {
  await show();
  await vi.waitFor(() => expect(host.textContent).toBe('ui:panels.read-none'));
});

it('스킬을 누르면 그 문서로 간다. 「문서」에 없는 것과 규칙 파일은 글이다', async () => {
  reads = { rules: ['/w/shop/CLAUDE.md'], skills: [{ name: '보고서 쓰는 법', calls: 2 }, { name: '표 만들기', calls: 1 }, { name: '지운 문서', calls: 1 }] };
  docs = [{ id: 7, kind: 'skill', name: '보고서 쓰는 법' }, { id: 8, kind: 'command', name: '표 만들기' }, { id: 9, kind: 'agent', name: '지운 문서' }];
  await show();
  await vi.waitFor(() => expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['보고서 쓰는 법', '표 만들기']));
  await act(async () => host.querySelector('button')!.click());
  expect(go.mock.calls).toEqual([['/docs/7']]);
});
