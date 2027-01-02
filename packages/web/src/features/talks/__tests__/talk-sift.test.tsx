/**
 * talk-sift.test.tsx — 대화를 도구로 거르기
 *
 * 그림의 밝은 칸, 목록, 패널의 수가 같은지, 남은 요청이 모두 그 도구를 쓴 것인지, 넷 가운데 어느 길로도 풀리는지 본다. 값은 모두 지어낸 것이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Talk, TalkCell, TalkTool, TalkTurn, TalkTurnStep } from '@spyglass/types';
import { dropSift } from '../../../components/panels/talk-sift';
import { ToolsPanel } from '../../../components/panels/ToolsPanel';
import type { PictureProps } from '../../../components/picture/Picture';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { screenKeys } from '../../../lib/screen-keys';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';
import { useViewStore } from '../../../stores/view-store';
import { watchSlides } from '../../../test-support/slid-rows';
import { msg } from '../../../test-support/locales';
import { countIn } from '../SiftedTurns';
import { TalksScreen } from '../TalksScreen';

let drawn: PictureProps<'talk'>;
vi.mock('../../../components/picture/Picture', () => ({ Picture: (props: PictureProps<'talk'>) => { drawn = props; return null; } }));

const NOW = Date.now();
const KINDS = ['read', 'edit', 'run', 'search'] as const;
/** n 번째 요청이 쓴 도구. 3의 배수는 아무것도 쓰지 않았다. */
const usedIn = (n: number): TalkTurnStep['kind'][] => (n % 3 === 0 ? [] : KINDS.filter((_, k) => (n * 7 + k) % 5 < 2));
const stepsOf = (n: number): TalkTurnStep[] => usedIn(n).map((kind, k) => ({ id: `s${n}-${k}`, at: NOW + n, kind, name: `파일 ${n}`, ms: 1, error: null }));
const placesOf = (tool: string, of: number): number[] => Array.from({ length: of }, (_, i) => i + 1).filter((n) => (usedIn(n) as string[]).includes(tool));

/** 대화마다의 요청 수와, 그림의 한 칸에 드는 요청 수. */
const TALKS: Record<string, [of: number, size: number]> = { a: [40, 1], b: [2, 1], big: [95, 10], one: [1, 1] };
const talk = (id: string): Talk => ({ sessionId: id, at: NOW, name: `이름 ${id}`, lastAsk: null, tellingAsk: null, project: 'shop', projectAliasNo: 1, aliasNo: 4, folder: 'shop', state: 'answered', live: false, waiting: null, left: null, full: null, basis: null, answer: null, rest: null });
const cellsOf = ([of, size]: [number, number]): TalkCell[] => Array.from({ length: Math.ceil(of / size) }, (_, i) => ({
  at: NOW + i * size + 1, turnId: `t${i * size + 1}`, turns: Math.min(size, of - i * size), human: 1, weight: 100, model: null, peak: null, window_max: null, window_why: null, tools: {}, edits: 0, failed: 0, compacted: 0, rest_before_min: 0,
}));
const turnOf = (n: number, of: number): TalkTurn => ({
  turnId: `t${n}`, place: n, at: NOW + n, index: n, to: n, last: n, turns: of, prev: n > 1 ? `t${n - 1}` : null, next: n < of ? `t${n + 1}` : null, origin: 'human', asks: [{ turnId: `t${n}`, at: NOW + n, text: `요청 ${n}` }], notices: [], end: 'done', error: null, answer: '답', midway: null,
  steps: stepsOf(n), more: 0, weight: 1, calls: 1, model: null, peak: null, window_max: null, window_why: null, ms: 1,
});

let root: Root;
let host: HTMLElement;
let here = '';
let lateSteps: TalkTurnStep[] | null;
/** 도구마다 첫 요청에서만 썼다고 한다. */
let lone: boolean;
/** 그림의 칸 사이. */
let apart: number;
const Spy = (): null => { const l = useLocation(); here = l.pathname; return null; };
const settle = (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const open = async (path: string): Promise<void> => {
  const id = path.split('/')[2]!;
  await act(async () => root.render(<MemoryRouter key={id} initialEntries={[path]}><Spy /><TalksScreen /><ToolsPanel place={{ talkId: id }} /></MemoryRouter>));
  await settle();
};
const all = (s: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(s)];
const press = async (button: HTMLElement | undefined): Promise<void> => { await act(async () => button!.click()); await settle(); };
const find = (words: string, within = 'button'): HTMLElement | undefined => all(within).find((b) => b.textContent!.includes(words));
const tool = (words: string): HTMLElement | undefined => find(words, '.tool-rows button');
const lines = (): HTMLElement[] => all('.talks-sifted button');
const isSifted = (): boolean => host.querySelector('.talks-body[data-sifted]') !== null;
const lit = (): number | null => drawn.lit?.length ?? null;
const esc = async (): Promise<void> => { await act(async () => { screenKeys()!.back!(); }); await settle(); };
/** 「요청 40개 중 11개」처럼 글에 적힌 수. */
const numbers = (text: string): number[] => (text.match(/\d+/g) ?? []).map(Number);

const say = (key: string, vars: Record<string, unknown> = {}): string => (msg('ko', key) ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name]));

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as unknown as { __setTestT: (t: typeof say) => void }).__setTestT(say);
  lateSteps = null;
  lone = false;
  apart = 0;
  const ok = (data: unknown): Response => new Response(JSON.stringify({ success: true, data }), { status: 200 });
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input, 'http://x');
    const p = url.searchParams;
    const shape = TALKS[p.get('id') ?? 'a']!;
    switch (url.pathname) {
      case '/api/talks': return ok({ asOf: NOW, filling: false, rows: Object.keys(TALKS).map(talk), next: null });
      case '/api/talks/folds': return ok({ once: 0, given: 0 });
      case '/api/picture/talk': return ok({ talkId: p.get('id'), live: false, cells: cellsOf(shape).map((c, i) => ({ ...c, at: c.at + i * apart })), tail: [], compactions: [], one: null, scale: null, marks: [] });
      case '/api/talks/turn': { const turn = turnOf(Number(p.get('turn')!.slice(1)), shape[0]); return ok(lateSteps ? { ...turn, steps: lateSteps } : turn); }
      case '/api/talks/asks': return ok({ rows: Array.from({ length: shape[0] }, (_, i) => shape[0] - i).filter((n) => n !== 7).map((n) => ({ id: `a${n}`, turnId: `t${n}`, at: NOW + n, text: `요청 ${n}` })) });
      case '/api/talks/tools': return ok({ tools: KINDS.map((kind): TalkTool => ({ key: kind, kind, name: null, calls: 1, failed: 0, ms: 1, turns: lone ? [1] : placesOf(kind, shape[0]) })), slowest: null, of: shape[0] });
      case '/api/talks/tool-turns': {
        const [from, to] = [Number(p.get('from')), Number(p.get('to'))];
        const places = [...new Set(p.getAll('tool').flatMap((t) => placesOf(t, shape[0])))].filter((n) => n >= from && n <= to).sort((x, y) => x - y);
        return ok({ rows: places.map((place) => ({ place, turnId: `t${place}`, at: NOW + place, did: [{ kind: 'edit', name: `/w/파일 ${place}` }] })) });
      }
      default: return new Promise<Response>(() => {});
    }
  }));
  useViewStore.setState({ views: new Map() });
  useSSEStore.setState({ ...initialSSEState });
  dropSift();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); setPrivacyMask(false); });

it('패널의 수, 목록의 줄, 그림의 밝은 칸이 같고, 남은 요청은 모두 그 도구를 쓴 것이다', async () => {
  for (const [id, kind, name] of [['a', 'edit', '파일 고치기'], ['a', 'run', '명령 실행'], ['b', 'run', '명령 실행']] as const) {
    dropSift();
    await open(`/sessions/${id}`);
    const button = tool(name)!;
    const n = numbers(button.querySelector('small')!.textContent!)[0];
    await press(button);
    const right = placesOf(kind, TALKS[id]![0]);
    expect([n, lines().length, lit(), numbers(host.querySelector('.talks-nav h2')!.textContent!)]).toEqual([right.length, right.length, right.length, [TALKS[id]![0], right.length]]);
    expect(drawn.lit).toEqual(right.map((place) => `t${place}`));
    for (const [i, place] of right.entries()) {
      await press(lines()[i]);
      expect([here, all('.step[data-fits]').length]).toEqual([`/sessions/${id}/all/t${place}`, 1]);
      await esc();
    }
  }
});

it('다른 대화를 눌러도 그 대화가 설 때까지 앞 대화의 거르기가 그대로이고, 서면 풀린다', async () => {
  await open('/sessions/a');
  await press(tool('명령 실행'));
  const n = placesOf('run', 40).length;
  const answer = vi.mocked(fetch).getMockImplementation()!;
  let release = (): void => undefined;
  vi.mocked(fetch).mockImplementation((input, init) => (String(input) === '/api/picture/talk?id=b'
    ? new Promise((done) => { release = () => done(answer(input, init)); }) : answer(input, init)));
  await press(find('이름 b', '.talks-row'));
  expect([isSifted(), lines().length]).toEqual([true, n]);
  await act(async () => release());
  await settle();
  expect([host.querySelector('.talks-body h1')!.textContent, isSifted(), lines().length]).toEqual(['이름 b', false, 0]);
  await press(find('이름 a', '.talks-row'));
  expect(isSifted(), '돌아와도 풀려 있다').toBe(false);
});

it('종류는 그 종류의 도구 가운데 하나라도 쓴 요청이다', async () => {
  await open('/sessions/a');
  await press(find('파일', '.tool-groups button'));
  const right = [...new Set([...placesOf('read', 40), ...placesOf('edit', 40)])];
  expect([lines().length, lit()]).toEqual([right.length, right.length]);
});

it('이름을 가리면 거른 줄의 코드에도 요청의 글과 파일 이름이 남지 않는다', async () => {
  await open('/sessions/a');
  await press(tool('파일 고치기'));
  const code = (): string => lines().map((e) => e.outerHTML).join('');
  expect(code()).toMatch(/요청 \d+.*파일 \d+/);
  act(() => setPrivacyMask(true));
  expect(lines()).toHaveLength(placesOf('edit', 40).length);
  expect(code()).not.toMatch(/요청 \d|파일 \d/);
});

it('더 거르면 그대로 남는 요청은 옛 자리에서 미끄러지고, 풀면 사이에 줄이 끼어 바로 바뀐다', async () => {
  await open('/sessions/a');
  await press(find('파일', '.tool-groups button'));
  const edits = placesOf('edit', 40), files = [...new Set([...placesOf('read', 40), ...edits])].sort((x, y) => x - y);
  const { slid, stop } = watchSlides();
  try {
    await press(tool('파일 고치기'));
    expect(lines()).toHaveLength(edits.length);
    expect(slid).toEqual(edits.filter((n, i) => files.indexOf(n) !== i).map((n) => `t${n}`));
    slid.length = 0;
    await press(find('파일', '.tool-groups button'));
    expect([lines().length, slid]).toEqual([files.length, []]);
  } finally { stop(); }
});

it('줄에는 몇 번째인지와 내 글, 한 일이 선다. 내가 보낸 것이 아니면 그렇게 적는다', async () => {
  await open('/sessions/a');
  await press(tool('파일 고치기'));
  const at = placesOf('edit', 40).indexOf(7);
  expect(at).toBeGreaterThan(0);
  expect([...lines()[0]!.querySelectorAll('small, span > span')].map((e) => e.textContent)).toEqual([`${placesOf('edit', 40)[0]}번째 요청`, `요청 ${placesOf('edit', 40)[0]}`, expect.stringContaining('파일'), '100']);
  expect(lines()[at]!.textContent).not.toContain('요청 7');
});

describe('풀기', () => {
  const ways: [string, () => Promise<void>][] = [
    ['같은 것을 다시 누르기', () => press(tool('파일 고치기'))],
    ['Esc', esc],
    ['모두 보기', () => press(find('모두 보기'))],
  ];
  it.each(ways)('%s', async (_, drop) => {
    await open('/sessions/a');
    await press(tool('파일 고치기'));
    expect([isSifted(), lit() !== null]).toEqual([true, true]);
    await drop();
    expect([isSifted(), lit(), host.querySelector('.tool-groups [aria-pressed=true], .tool-rows [aria-pressed=true]')]).toEqual([false, null, null]);
  });
  it('다른 대화로 가면 풀리고, 돌아와도 풀려 있다', async () => {
    await open('/sessions/a');
    await press(tool('파일 고치기'));
    await press(find('이름 b'));
    expect([here, isSifted()]).toEqual(['/sessions/b', false]);
    await press(find('이름 a'));
    expect([here, isSifted()]).toEqual(['/sessions/a', false]);
  });
  it('요청을 연 채 누른 Esc 는 요청만 닫고, 한 번 더 누르면 풀린다', async () => {
    await open('/sessions/a');
    await press(tool('파일 고치기'));
    await press(lines()[0]);
    await esc();
    expect([here, isSifted()]).toEqual(['/sessions/a', true]);
    await esc();
    expect([here, isSifted()]).toEqual(['/sessions/a', false]);
  });
});

it('연 요청에는 몇 번째로 쓴 것인지 적고, 이전과 다음은 쓴 요청만 넘긴다', async () => {
  const right = placesOf('edit', 40);
  await open('/sessions/a');
  await press(tool('파일 고치기'));
  await press(lines()[1]);
  expect(host.querySelector('.talks-nav h2')!.textContent).toContain(`파일 고치기 ${right.length}개 중 2번째`);
  const [before, after] = all('.talks-nav > span button') as HTMLButtonElement[];
  await press(after);
  expect(here).toBe(`/sessions/a/all/t${right[2]}`);
  await press(before);
  await press(before);
  expect([here, before!.disabled]).toEqual([`/sessions/a/all/t${right[0]}`, true]);
});

it('열어 둔 요청이 그 도구를 쓰지 않았으면 닫고 목록을 보인다. 썼으면 그대로 둔다', async () => {
  const [first] = placesOf('edit', 40);
  await open(`/sessions/a/all/t${first}`);
  await press(tool('파일 고치기'));
  expect(here).toBe(`/sessions/a/all/t${first}`);
  await open('/sessions/b');
  await open('/sessions/a/all/t3');
  await press(tool('파일 고치기'));
  expect([here, lines().length]).toEqual(['/sessions/a', placesOf('edit', 40).length]);
});

it('고른 도구가 접힌 단계에만 있으면 펴 둔다', async () => {
  const many = Array.from({ length: 20 }, (_, i): TalkTurnStep => ({ id: `m${i}`, at: NOW + 1, kind: i === 15 ? 'edit' : 'read', name: '가', ms: 1, error: null }));
  lateSteps = many;
  await open('/sessions/a');
  await press(tool('파일 고치기'));
  await press(lines()[0]);
  expect([all('.step').length, all('.step[data-fits]').length]).toEqual([20, 1]);
});

it('묶어 그린 대화는 묶음마다 몇 개인지 적고, 묶음을 열면 그 안에서 쓴 것만 선다', async () => {
  const right = placesOf('edit', 95);
  await open('/sessions/big');
  await press(tool('파일 고치기'));
  const groups = countIn(right, Array.from({ length: 10 }, (_, i) => i * 10 + 1));
  const left = groups.filter((n) => n > 0);
  expect([lines().length, lit()]).toEqual([left.length, left.length]);
  expect(numbers(host.querySelector('.talks-nav + .talks-why')!.textContent!)).toEqual([10, left.length]);
  expect(lines().reduce((sum, b) => sum + numbers(b.querySelector('span > span')!.textContent!).at(-1)!, 0)).toBe(right.length);
  const seen: number[] = [];
  for (let i = 0; i < left.length; i++) {
    await press(lines()[i]);
    seen.push(...lines().map((b) => numbers(b.textContent!)[0]!));
    await esc();
  }
  expect(seen).toEqual(right);
});

it('거른 채 옅은 막대를 누르면 그 요청을 몇 번째라는 말 없이 연다. 묶음이면 그 안의 요청이 모두 선다', async () => {
  const draw = async (id: string): Promise<void> => { await act(async () => drawn.onOpen!({ id } as Parameters<NonNullable<typeof drawn.onOpen>>[0])); await settle(); };
  await open('/sessions/a');
  await press(tool('파일 고치기'));
  await draw('t3');
  expect([here, host.querySelector('.talks-nav h2')!.textContent]).toEqual(['/sessions/a/all/t3', '3번째 요청']);
  lone = true;
  await open('/sessions/big');
  await press(tool('파일 고치기'));
  expect(lines()).toHaveLength(1);
  await draw('t11');
  expect([lines().length, all('.talks-asks button').length]).toEqual([0, 10]);
});

it('며칠 이어진 대화의 묶음에는 날도 적는다', async () => {
  await open('/sessions/big');
  await press(tool('파일 고치기'));
  const whens = (): string[] => lines().map((b) => b.querySelector('small')!.textContent!);
  expect(whens()[0]).toMatch(/^\d+:\d+\s[AP]M$/);
  apart = 5 * 3_600_000;
  useViewStore.setState({ views: new Map() });
  await open('/sessions/a');
  await open('/sessions/big');
  await press(tool('파일 고치기'));
  expect(whens()[0]).toMatch(/^[A-Z][a-z]{2} \d+ \d+:\d+\s[AP]M$/);
});

it('요청이 하나인 대화는 거르지 않는다', async () => {
  await open('/sessions/one');
  expect([tool('파일 고치기'), host.textContent!.includes('거르지 않습니다')]).toEqual([undefined, true]);
});
