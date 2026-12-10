/**
 * keyboard-a11y.test.tsx — 키보드로 행·정렬 머리·턴 마커를 쓸 수 있는지 (ux-clarity ops #29, 4.16.2)
 *
 * 예전: 클릭만 되는 <tr onClick>·<span onClick> 이 tabIndex·키 처리가 없어 키보드로 닿지 않았고,
 *   정렬 머리는 tabIndex={0} 인데 Enter 가 먹지 않았다(ops.md 6장).
 * 고친 뒤: Tab 으로 닿고 Enter·Space 로 펼치기·고르기·정렬, 위·아래 화살표로 행 사이 이동,
 *   턴 마커는 좌·우 화살표로 이동. 상태는 aria-expanded·aria-selected·aria-sort 로 알린다.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../test-support/ensure-dom';
import { RequestRow } from '../../components/render/RequestRow';
import { ProjectList, SessionList } from '../../features/browse/Sidebar';
import { TurnSpine } from '../../features/session-detail/TurnSpine';
import { MetaDocsCatalog } from '../../features/meta-docs/MetaDocsCatalog';
import { ToolStatsMatrix } from '../../features/dashboard/ToolStatsMatrix';
import type { ToolStatRow } from '../../features/dashboard/tool-stats-sort';

ensureDom();
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

const render = (el: ReactElement): void => act(() => root.render(el));
const key = (el: Element, k: string): void =>
  act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });

const promptRow = (id: string) => ({
  id,
  type: 'prompt',
  session_id: 'sess-abcdef0123456789',
  project_name: 'my-project',
  timestamp: 0,
  payload: JSON.stringify({ prompt: `full prompt body ${id}\nline two` }),
  preview: `full prompt body ${id}`,
});

describe('요청 표 행', () => {
  const table = (): ReactElement => (
    <table>
      <tbody>
        <RequestRow r={promptRow('r1')} opts={{ showSession: true, onGotoSession: () => {} }} />
        <RequestRow r={promptRow('r2')} opts={{ showSession: true }} />
      </tbody>
    </table>
  );

  it('Tab 으로 닿고, Enter 로 펼치고 Space 로 접는다(aria-expanded)', () => {
    render(table());
    const row = host.querySelector<HTMLElement>('tr[data-request-id="r1"]')!;
    expect(row.tabIndex).toBe(0);
    expect(row.getAttribute('aria-expanded')).toBe('false');
    key(row, 'Enter');
    expect(host.querySelector('tr.prompt-expand-row[data-expand-for="r1"]')).toBeTruthy();
    expect(row.getAttribute('aria-expanded')).toBe('true');
    key(row, ' ');
    expect(host.querySelector('tr.prompt-expand-row[data-expand-for="r1"]')).toBeNull();
  });

  it('위·아래 화살표로 행 사이를 옮긴다(펼친 본문 행은 건너뛴다)', () => {
    render(table());
    const r1 = host.querySelector<HTMLElement>('tr[data-request-id="r1"]')!;
    const r2 = host.querySelector<HTMLElement>('tr[data-request-id="r2"]')!;
    key(r1, 'Enter'); // 사이에 펼친 본문 행이 생긴다
    r1.focus();
    key(r1, 'ArrowDown');
    expect(document.activeElement).toBe(r2);
    key(r2, 'ArrowUp');
    expect(document.activeElement).toBe(r1);
  });

  it('세션 링크도 키보드로 연다 — 행 펼침으로 번지지 않는다', () => {
    let got: string | null = null;
    render(
      <table><tbody>
        <RequestRow r={promptRow('r1')} opts={{ showSession: true, onGotoSession: (s) => { got = s; } }} />
      </tbody></table>,
    );
    const link = host.querySelector<HTMLElement>('.sess-id-link')!;
    expect(link.tabIndex).toBe(0);
    expect(link.getAttribute('role')).toBe('button');
    key(link, 'Enter');
    expect(got).toBe('sess-abcdef0123456789');
    expect(host.querySelector('tr.prompt-expand-row')).toBeNull();
  });
});

describe('왼쪽 프로젝트·세션 행', () => {
  const PROJECTS = [
    { project_name: 'alpha', total_tokens: 10, session_count: 1 },
    { project_name: 'beta', total_tokens: 5, session_count: 1 },
  ];
  it('프로젝트 행: Enter 로 고르고, 고른 행은 aria-selected', () => {
    let picked: string | null = null;
    render(
      <table><tbody>
        <ProjectList projects={PROJECTS} selectedProject="beta" isMetaMode={false} metaCounts={null} onSelectProject={(p) => { picked = p; }} />
      </tbody></table>,
    );
    const alpha = host.querySelector<HTMLElement>('tr[data-project="alpha"]')!;
    const beta = host.querySelector<HTMLElement>('tr[data-project="beta"]')!;
    expect(alpha.tabIndex).toBe(0);
    expect(alpha.getAttribute('aria-selected')).toBe('false');
    expect(beta.getAttribute('aria-selected')).toBe('true');
    key(alpha, 'Enter');
    expect(picked).toBe('alpha');
    alpha.focus();
    key(alpha, 'ArrowDown');
    expect(document.activeElement).toBe(beta);
  });

  it('세션 행: Space 로 고르고, 고른 행은 aria-selected', () => {
    let picked: string | null = null;
    const SESSIONS = [
      { id: 'aaaaaaaa-1', project_name: 'alpha', ended_at: null, started_at: '2026-05-31', last_activity_at: 100 },
      { id: 'bbbbbbbb-2', project_name: 'alpha', ended_at: null, started_at: '2026-05-31', last_activity_at: 90 },
    ];
    render(
      <table><tbody>
        <SessionList sessions={SESSIONS} selectedProject={null} selectedSession="bbbbbbbb-2" onSelectSession={(id) => { picked = id; }} />
      </tbody></table>,
    );
    const a = host.querySelector<HTMLElement>('[data-session-id="aaaaaaaa-1"]')!;
    expect(a.tabIndex).toBe(0);
    expect(a.getAttribute('aria-selected')).toBe('false');
    expect(host.querySelector('[data-session-id="bbbbbbbb-2"]')!.getAttribute('aria-selected')).toBe('true');
    key(a, ' ');
    expect(picked).toBe('aaaaaaaa-1');
  });
});

describe('턴 마커(탭)', () => {
  const TURNS = [
    { turn_id: 't1', turn_index: 1 },
    { turn_id: 't2', turn_index: 2 },
    { turn_id: 't3', turn_index: 3 },
  ];
  it('고른 턴만 Tab 으로 닿고(나머지 -1), 좌·우 화살표로 옮겨 Enter 로 고른다', () => {
    let picked: string | null = null;
    render(
      <div role="tablist">
        <TurnSpine turns={TURNS} activeTurnId="t3" onMarkerClick={(id) => { picked = id; }} />
      </div>,
    );
    const tab = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[role="tab"][data-turn="${id}"]`)!;
    expect(tab('t3').tabIndex).toBe(0);
    expect(tab('t2').tabIndex).toBe(-1);
    // 최신(t3)이 왼쪽 — 오른쪽 화살표는 다음(오래된) 턴.
    tab('t3').focus();
    key(tab('t3'), 'ArrowRight');
    expect(document.activeElement).toBe(tab('t2'));
    key(tab('t2'), 'Enter');
    expect(picked).toBe('t2');
    key(tab('t2'), 'End');
    expect(document.activeElement).toBe(tab('t1'));
    key(tab('t1'), 'Home');
    expect(document.activeElement).toBe(tab('t3'));
  });
});

describe('정렬 머리', () => {
  it('메타 문서 표 머리: Enter·Space 로 정렬한다(aria-sort 유지)', () => {
    const sorted: string[] = [];
    render(
      <MetaDocsCatalog
        rows={[{ id: 1, type: 'skill', name: 'commit', invocations: 3 }]}
        onSort={(k) => sorted.push(k)}
      />,
    );
    const th = host.querySelector<HTMLElement>('th[data-meta-sort="name"]')!;
    expect(th.getAttribute('aria-sort')).toBeTruthy();
    key(th, 'Enter');
    key(th, ' ');
    expect(sorted).toEqual(['name', 'name']);
  });

  it('메타 문서 행: Enter 로 고르고, 고른 행은 aria-selected', () => {
    const picked: string[] = [];
    render(
      <MetaDocsCatalog
        rows={[
          { id: 1, type: 'skill', name: 'commit', invocations: 3 },
          { id: 2, type: 'skill', name: 'push', invocations: 1 },
        ]}
        activeRowName="push"
        onRowClick={(r) => picked.push(String(r.name))}
      />,
    );
    const commit = host.querySelector<HTMLElement>('tr[data-name="commit"]')!;
    expect(commit.tabIndex).toBe(0);
    expect(commit.getAttribute('aria-selected')).toBe('false');
    expect(host.querySelector('tr[data-name="push"]')!.getAttribute('aria-selected')).toBe('true');
    key(commit, 'Enter');
    expect(picked).toEqual(['commit']);
  });

  it('도구 탭 머리: Enter 로 정렬한다', () => {
    const sorted: string[] = [];
    const rows: ToolStatRow[] = [
      { tool_name: 'Bash', avg_duration_ms: 500, call_count: 10, total_tokens: 1000, pct_of_total_tokens: 40, error_count: 2 },
    ];
    render(<ToolStatsMatrix stats={rows} onSort={(k) => sorted.push(k)} />);
    key(host.querySelector<HTMLElement>('[data-ts-sort="calls"]')!, 'Enter');
    expect(sorted).toEqual(['calls']);
  });
});
