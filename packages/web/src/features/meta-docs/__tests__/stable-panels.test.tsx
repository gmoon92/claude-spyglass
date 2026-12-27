/**
 * 문서 표·도구 탭 — 틀은 그대로 두고 값만 채운다.
 *
 * 단정: ① 값이 오기 전과 뒤에 머리 줄이 같은 요소다(떼었다 붙이지 않는다). ② 다시 들어오면 첫 그림부터 지난 값이다.
 *   ③ 다시 읽는 동안·읽다 실패해도 보던 값을 둔다. ④ 읽기 전에 「데이터 없음」을 보이지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useViewStore } from '../../../stores/view-store';
import { MetaDocsBlockedCard } from '../MetaDocsBlockedCard';
import { MetaDocsCatalog } from '../MetaDocsCatalog';
import { MetaDocsBehaviorBars, MetaDocsSummaryCards } from '../MetaDocsSummaryCards';
import { MetaDocsToolStats } from '../MetaDocsToolStats';
import { useBlockedRuns } from '../blocked-runs';
import type { MetaDocRow } from '../meta-docs-sort';
import { useToolStats } from '../use-tool-stats';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
let answers: Array<(body: unknown) => Promise<void>>;
const RANGE = null;

beforeEach(() => {
  useViewStore.setState({ views: new Map() });
  localStorage.clear();
  answers = [];
  vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
    answers.push(async (body) => {
      await act(async () => {
        resolve(body === null ? new Response('', { status: 500 }) : new Response(JSON.stringify(body)));
        await new Promise((r) => setTimeout(r, 0));
      });
    });
  })));
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
});
afterEach(async () => {
  act(() => root.unmount());
  for (const answer of answers) await answer(null); // 떠나도 끊지 않는 읽기를 다음 시험에 남기지 않는다
  box.remove();
  vi.unstubAllGlobals();
});
const show = (el: ReactElement): void => act(() => root.render(<MemoryRouter>{el}</MemoryRouter>));
const reopen = (el: ReactElement): void => {
  act(() => root.unmount());
  root = createRoot(box);
  show(el);
};

function Tools({ project = null }: { project?: string | null }): ReactElement {
  const s = useToolStats(true, project, RANGE);
  return <MetaDocsToolStats stats={s.stats} loading={s.loading} failed={s.failed} onRetry={s.retry} view={s.view} />;
}
const tools = (name: string): unknown => ({ success: true, data: [{ tool_name: name, call_count: 3, error_count: 0 }] });

/** 받아 둔 값을 모두 1분 전에 센 것으로 만든다. */
const age = (): void => useViewStore.setState(({ views }) => ({
  views: new Map([...views].map(([k, v]) => [k, { ...v, at: Date.now() - 60_000 }])),
}));

describe('도구 표', () => {
  it('첫 그림부터 머리 줄과 스켈레톤이고, 값이 와도 머리 줄은 같은 요소다', async () => {
    show(<Tools />);
    const head = box.querySelector('.ts-mx-head');
    expect(head).not.toBeNull();
    expect(box.querySelectorAll('.ts-mx-row .sk').length).toBeGreaterThan(0);
    expect(box.textContent).not.toContain('ui:tool-stats.no-data');
    await answers[0]!(tools('Bash'));
    expect(box.textContent).toContain('Bash');
    expect(box.querySelector('.sk')).toBeNull();
    expect(box.querySelector('.ts-mx-head')).toBe(head);
  });

  it('다시 들어오면 첫 그림부터 지난 값이고, 다시 읽다 실패하면 값을 둔 채 실패를 알린다', async () => {
    show(<Tools />);
    await answers[0]!(tools('Bash'));
    reopen(<Tools />);
    expect(box.textContent).toContain('Bash');
    expect(box.querySelector('.sk')).toBeNull();
    await answers[1]!(null);
    expect(box.textContent).toContain('Bash');
    expect(box.querySelector('.ts-mx-note')?.textContent).toContain('ui:load-failed.message');
    act(() => box.querySelector<HTMLButtonElement>('.ts-mx-note .load-failed-retry')!.click());
    await answers[2]!(tools('Read'));
    expect(box.textContent).toContain('Read');
    expect(box.textContent).not.toContain('ui:load-failed.message');
  });

  it('답이 오기 전에 떠나도 그 답을 받아 두어, 다시 열면 첫 그림부터 값이다', async () => {
    show(<Tools />);
    act(() => root.unmount());
    await answers[0]!(tools('Bash'));
    root = createRoot(box);
    show(<Tools />);
    expect(box.textContent).toContain('Bash');
    expect(box.querySelector('.sk')).toBeNull();
  });

  it('답이 오기 전에 돌아오면 읽던 것을 이어 쓰고, 조건을 바꾸면 앞의 읽기를 끊는다', async () => {
    show(<Tools />);
    reopen(<Tools />);
    expect(answers).toHaveLength(1);
    const signal = vi.mocked(fetch).mock.calls[0]![1]!.signal!;
    expect(signal.aborted).toBe(false);
    show(<Tools project="hub" />);
    expect(answers).toHaveLength(2);
    expect(signal.aborted).toBe(true);
    await answers[1]!(tools('Read'));
    expect(box.textContent).toContain('Read');
  });

  it('센 지 10초가 넘은 값에는 시각이 붙고, 시각 줄은 값이 없을 때도 있다', async () => {
    show(<Tools />);
    expect(box.querySelector('.ts-mx-note')).not.toBeNull();
    await answers[0]!(tools('Bash'));
    expect(box.querySelector('.as-of')).toBeNull();
    age();
    reopen(<Tools />);
    expect(box.querySelector('.ts-mx-note .as-of')).not.toBeNull();
  });

  it('다른 프로젝트의 값을 보이지 않고, 한 번도 못 읽었으면 실패로 알린다', async () => {
    show(<Tools />);
    await answers[0]!(tools('Bash'));
    show(<Tools project="hub" />);
    expect(box.textContent).not.toContain('Bash');
    await answers[1]!(null);
    expect(box.textContent).toContain('ui:load-failed.message');
  });
});

describe('막힌 곳 카드', () => {
  function Card({ project }: { project: string }): ReactElement {
    const b = useBlockedRuns(project);
    return <MetaDocsBlockedCard project={project} runs={b.runs} loading={b.loading} failed={b.failed} onRetry={b.retry} />;
  }
  const friction = { success: true, data: { repeated_failures: [{ session_id: 's1', tool_name: 'Bash', streak: 4, project_name: 'hub' }] } };

  it('프로젝트를 바꾸거나 다시 들어와도 받아 둔 값에서 바로 보인다', async () => {
    show(<Card project="other" />);
    const body = box.querySelector('.blocked-card-body');
    expect(body?.getAttribute('aria-busy')).toBe('true');
    await answers[0]!(friction);
    expect(box.querySelector('[data-blocked-state="none"]')).not.toBeNull();
    show(<Card project="hub" />);
    expect(box.querySelector('[data-blocked-state="rows"]')).not.toBeNull();
    expect(box.querySelector('.blocked-card-body')).toBe(body);
    reopen(<Card project="hub" />);
    expect(box.querySelector('[data-blocked-state="rows"]')).not.toBeNull();
  });

  it('답이 오기 전에 떠나도 그 답을 받아 둔다', async () => {
    show(<Card project="hub" />);
    act(() => root.unmount());
    await answers[0]!(friction);
    root = createRoot(box);
    show(<Card project="hub" />);
    expect(box.querySelector('[data-blocked-state="rows"]')).not.toBeNull();
  });

  it('다시 읽다 실패하면 지난 줄을 둔 채 머리에 센 시각과 실패를 보인다', async () => {
    show(<Card project="hub" />);
    await answers[0]!(friction);
    age();
    reopen(<Card project="hub" />);
    await answers[1]!(null);
    expect(box.querySelector('[data-blocked-state="rows"]')).not.toBeNull();
    const head = box.querySelector('.blocked-card-head')!;
    expect(head.querySelector('.as-of')).not.toBeNull();
    expect(head.textContent).toContain('ui:load-failed.message');
  });
});

describe('문서 표와 왼쪽 요약', () => {
  const rows = [{ id: 1, type: 'skill', name: 'commit', invocations: 2 }] as unknown as MetaDocRow[];

  it('문서 표의 머리 줄은 읽는 중·값·0건에서 같은 요소다', () => {
    show(<MetaDocsCatalog rows={[]} loading />);
    const head = box.querySelector('thead');
    expect(box.querySelectorAll('tbody .sk').length).toBeGreaterThan(0);
    expect(box.querySelector('.state-empty')).toBeNull();
    show(<MetaDocsCatalog rows={rows} />);
    expect(box.querySelector('thead')).toBe(head);
    expect(box.querySelector('.sk')).toBeNull();
    show(<MetaDocsCatalog rows={[]} />);
    expect(box.querySelector('thead')).toBe(head);
    expect(box.querySelector('.state-empty')).not.toBeNull();
  });

  it('표시 필터로 0줄이 된 표는 다시 읽는 동안에도 스켈레톤으로 바뀌지 않는다', () => {
    show(<MetaDocsCatalog rows={rows} display="unused" loading />);
    expect(box.querySelector('.sk')).toBeNull();
    expect(box.querySelector('.state-empty')).not.toBeNull();
  });

  it('요약 카드는 다시 읽는 동안 0 인 칩의 색을 바꾸지 않는다', () => {
    show(<MetaDocsSummaryCards rows={rows} onSelectDisplay={() => {}} />);
    const before = box.innerHTML;
    show(<MetaDocsSummaryCards rows={rows} loading onSelectDisplay={() => {}} />);
    expect(box.innerHTML).toBe(before);
  });

  it('많이 부른 문서는 읽는 동안에도 제목과 줄 자리가 있다', () => {
    show(<MetaDocsBehaviorBars rows={[]} loading />);
    const title = box.querySelector('.meta-docs-top-calls-title');
    expect(title).not.toBeNull();
    expect(box.querySelectorAll('.obs-meta-row')).toHaveLength(8);
    show(<MetaDocsBehaviorBars rows={rows} />);
    expect(box.querySelector('.meta-docs-top-calls-title')).toBe(title);
    expect(box.querySelectorAll('.obs-meta-row')).toHaveLength(1);
  });
});
