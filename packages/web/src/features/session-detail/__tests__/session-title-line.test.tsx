/**
 * session-title-line.test.tsx — 세션을 갈아타도 제목 줄의 높이가 같다.
 *
 * 재현한 문제: 긴 제목이 한 줄을 다 써서 상태·배지가 둘째 줄로 내려가고, 제목이 짧은 세션으로 갈아타면 한 줄로 돌아와
 *   아래 차트가 오르내렸다(5.4.3).
 * 전략: 실제 스타일시트를 문서에 넣고 SessionDetailHead 를 그려 계산된 스타일을 본다.
 *   단정 둘 — 제목·상태·배지는 줄을 바꿀 수 없다, 폭이 모자라면 줄어드는 것은 제목이다.
 * 못 잡는 것: jsdom 은 배치를 셈하지 않는다 — 실제 높이(px), 배지가 얼마나 잘리는지, 글꼴·언어에 따른 차이는 브라우저에서 잰다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SessionDetailHead } from '../SessionDetailHead';

const CSS = ['design-system/badges/badge.css', 'detail-view.css', 'default-view.css']
  .map((f) => readFileSync(join(__dirname, '../../../../assets/css', f), 'utf8'))
  .join('\n');
const LONG = 'abcdefghij'.repeat(16);
const FRICTION = {
  totals: { permission_denied: 2 },
  by_session: [{ session_id: 's1', permission_denied: 2 }],
  top_failing_tools: [],
  repeated_failures: [{ session_id: 's1', tool_name: 'Bash', streak: 4, first_at: 1, last_at: 4 }],
};

const realFetch = globalThis.fetch;
let style: HTMLStyleElement;
let container: HTMLDivElement;
let root: Root;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  style.remove();
  globalThis.fetch = realFetch;
});

async function draw(title: string, liveState: 'live' | null, friction: boolean): Promise<HTMLElement> {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ success: true, data: friction ? FRICTION : { ...FRICTION, by_session: [], repeated_failures: [], totals: { permission_denied: 0 } } }))) as unknown as typeof fetch;
  await act(async () => {
    root.render(
      <SessionDetailHead sessionId="s1" title={{ state: 'text', text: title }} alias={{ session: null, project: null }}
        projectName="alpha" liveState={liveState} turnCount={3} facts={null} onBack={() => {}} onShowRequests={() => {}} />,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return container.querySelector<HTMLElement>('.session-title-line')!;
}

/** 격자의 열 정의를 열마다 나눈다 — 괄호 안의 공백에서는 나누지 않는다. */
const columnsOf = (line: HTMLElement): string[] => getComputedStyle(line).gridTemplateColumns.match(/(?:[^\s(]|\((?:[^()]|\([^()]*\))*\))+/g) ?? [];

describe.each([
  ['긴 제목', LONG],
  ['짧은 제목', '짧음'],
])('제목 줄 — %s', (_name, title) => {
  it.each([
    ['상태와 배지가 있다', 'live', true],
    ['상태만 있다', 'live', false],
    ['배지만 있다', null, true],
    ['둘 다 없다', null, false],
  ] as const)('%s: 한 줄에 있고 제목만 줄어든다', async (_case, liveState, friction) => {
    const line = await draw(title, liveState, friction);
    const items = [...line.children] as HTMLElement[];
    expect(items).toHaveLength(1 + (liveState ? 1 : 0) + (friction ? 1 : 0));

    // 줄을 바꿀 수 없다 — 열이 정해진 격자이고, 요소마다 자기 열이 따로 있다.
    expect(getComputedStyle(line).display).toBe('grid');
    const columns = columnsOf(line);
    expect(columns).toHaveLength(3);
    const at = items.map((el, i) => (i === 0 ? 1 : Number(getComputedStyle(el).gridColumnStart || getComputedStyle(el).gridColumn)));
    expect(at).toEqual([1, ...(liveState ? [2] : []), ...(friction ? [3] : [])]);

    // 줄어드는 것은 제목뿐이다 — 제목 열만 0 까지 줄고, 제목은 넘친 글을 말줄임한다.
    expect(columns.map((c) => /^minmax\(0(px)?,/.test(c))).toEqual([true, false, false]);
    const text = getComputedStyle(line.querySelector('.detail-session-title')!);
    expect([text.whiteSpace, text.overflow, text.textOverflow]).toEqual(['nowrap', 'hidden', 'ellipsis']);
  });
});

it('배지를 눌러 연 카드는 제목 줄 옆이 아니라 다음 줄 전체를 쓴다', async () => {
  const line = await draw(LONG, 'live', true);
  act(() => line.querySelector<HTMLElement>('.detail-friction-badge')!.click());
  const card = getComputedStyle(line.querySelector('.detail-friction-card')!);
  expect((card.gridColumn || `${card.gridColumnStart} / ${card.gridColumnEnd}`).replace(/\s/g, '')).toBe('1/-1');
});
