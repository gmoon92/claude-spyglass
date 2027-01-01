/** sent-panel.test.tsx — 「Claude 가 받은 글」. 값은 모두 지어냈고 번역을 읽지 않아 문구는 열쇠로 온다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { FirstCall, SentPart, SentResponse } from '@spyglass/types';
import { textSize } from '../../../lib/formatters';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { panels } from '../list';
import { SentPanel } from '../SentPanel';
import type { PanelPlace } from '../types';

const part = (id: string, bytes: number, more: Partial<SentPart> = {}): SentPart => ({ id, kind: 'result', name: null, step: null, bytes, ...more });
const SENT: SentResponse = {
  bytes: 227_000, images: 2, groups: [
    { group: 'always', bytes: 157_000, parts: [part('skills', 64_000, { kind: 'skills' }), part('file-1', 9_000, { kind: 'file', name: '/w/shop/CLAUDE.md' })] },
    { group: 'asks', bytes: 3_000, parts: [part('ask-9', 3_000, { kind: 'ask', name: '표를 고쳐 줘' })] },
    { group: 'results', bytes: 41_000, parts: Array.from({ length: 9 }, (_, i) => part(`result-${i}`, 4_000, { name: `cart-${i}.ts`, step: 'read' })) },
    { group: 'rest', bytes: 0, parts: [] },
  ],
};

let first: FirstCall;
let sent: SentResponse;
let urls: string[];
let root: Root;
let host: HTMLElement;
const go = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  first = { turn: { id: 't14', nth: 14 }, callId: 'c 1' };
  sent = SENT;
  urls = [];
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    urls.push(String(u));
    const data = String(u).includes('/first?') ? first : String(u).includes('part=') ? { text: '# 쇼핑몰 저장소', more: 1_200 } : sent;
    return new Response(JSON.stringify({ success: true, data }));
  }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setPrivacyMask(false);
  go.mockReset();
  vi.unstubAllGlobals();
});

const settle = async (): Promise<void> => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((done) => setTimeout(done)); }); };
const show = async (place: PanelPlace = { talkId: 's1' }): Promise<void> => {
  await act(async () => { root.render(<SentPanel place={{ turnPath: (turn) => `/go/${turn}`, ...place }} go={go} />); });
  await settle();
};
const press = async (words: string): Promise<void> => {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(words));
  await act(async () => { found!.click(); });
  await settle();
};
const rows = (): string[] => [...host.querySelectorAll('.panel-in .panel-pair')].map((e) => e.textContent!);

it('메뉴에 있고 처음에는 꺼져 있다', () => {
  const own = panels.find((p) => p.id === 'sent')!;
  expect([own.scenes, own.first]).toEqual([['talk'], undefined]);
});

it('고르지 않았으면 마지막 요청을, 고르면 그 요청을 묻는다', async () => {
  await show();
  expect(urls[0]).toBe('/api/proxy-requests/first?session_id=s1');
  await show({ talkId: 's1', turnId: 't3' });
  expect(urls).toContain('/api/proxy-requests/first?session_id=s1&turn_id=t3');
});

it('머리 줄에 요청과 크기를, 그 밑에 빈 묶음을 뺀 줄을 세운다. 누르면 그 요청으로 간다', async () => {
  await show();
  expect([...host.querySelectorAll('.panel-fold .panel-pair')].map((e) => e.textContent)).toEqual([
    `ui:sent.always${textSize(157_000)}`, `ui:talks.asks${textSize(3_000)}`, `ui:sent.results${textSize(41_000)}`,
  ]);
  expect(host.textContent).toContain(textSize(227_000));
  expect(host.textContent).toContain('ui:sent.images');
  await press('ui:talks.turn.nth');
  expect(go).toHaveBeenCalledWith('/go/t14');
});

it('줄을 누르면 그때 전문을 읽고, 잘린 것과 복사를 둔다', async () => {
  await show();
  await press('ui:sent.always');
  expect(urls.some((u) => u.includes('part='))).toBe(false);
  await press('CLAUDE.md');
  expect(urls.at(-1)).toBe('/api/proxy-requests/c%201/sent?part=file-1');
  expect(host.querySelector('.panel-text')!.textContent).toBe('# 쇼핑몰 저장소');
  expect(host.textContent).toContain('ui:talks.step-body.cut');
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  await press('ui:main.expand.copy');
  expect(writeText).toHaveBeenCalledWith('# 쇼핑몰 저장소');
  expect(host.textContent).toContain('ui:now.copied');
});

it('여섯 줄까지 보이고 나머지는 누르면 나온다', async () => {
  await show();
  await press('ui:sent.results');
  expect(rows()).toHaveLength(6);
  expect(rows()[0]).toContain('ui:talks.step.read · cart-0.ts');
  await press('ui:panels.more');
  expect(rows()).toHaveLength(9);
});

it('수집을 거치지 않은 요청은 까닭과 연결로 가는 길을 둔다', async () => {
  first = { turn: { id: 't2', nth: 2 }, callId: null };
  await show();
  expect(host.textContent).toContain('ui:sent.none');
  expect(urls.some((u) => u.endsWith('/sent'))).toBe(false);
  await press('ui:sent.link');
  expect(go).toHaveBeenCalledWith('/settings#link');
});

it('글이 지워졌으면 그렇게 적고 크기를 0 이라고 하지 않는다', async () => {
  sent = { bytes: 0, images: 0, groups: [] };
  await show();
  expect(host.textContent).toBe('ui:talks.turn.nthui:talks.turn.gone');
});

it('가리기가 켜지면 이름을 가리고 펴기와 복사가 없다', async () => {
  setPrivacyMask(true);
  await show();
  await press('ui:sent.always');
  await press('ui:talks.asks');
  expect(host.textContent).not.toMatch(/CLAUDE\.md|표를 고쳐/);
  expect(host.querySelectorAll('.panel-in button')).toHaveLength(0);
});

it('대화를 안 골랐으면 읽지 않는다', async () => {
  await show({ talkId: null });
  expect(host.textContent).toBe('ui:panels.pick');
  expect(urls).toEqual([]);
});
