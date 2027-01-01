/**
 * browse-sidebar.test.tsx — 세션 화면 왼쪽 목록 마크업 계약 (5.2 4c-1 · 컨펌 시안 `sessionList`)
 *
 * 전략: renderToStaticMarkup(useEffect 미발화 → fetch·리사이즈 리스너 0). vitest.setup 기본 t 는 키를 그대로 돌려준다.
 *  - B3: 머리는 개수만 — 「세션 목록」 은 화면 읽기용 h2 로만.
 *  - S2: 프로젝트 선택·정렬(최근/컨텍스트)·검색. 프로젝트 표·상하 분할 핸들은 없다.
 *  - S8: 「모든 세션 · 최근 요청」 행 — 상세가 닫혀 있으면 눌린 상태.
 *  - B5: 열 이름 한 줄 「첫 입력 · 컨텍스트 · 사용량」.
 *  - S28: 50행 넘으면 「1–50 / n」 + 더 보기.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BrowseSidebar } from '../BrowseSidebar';
import type { SessionLike } from '../Sidebar';

beforeAll(() => {
  (globalThis as unknown as { window?: object }).window =
    ((globalThis as unknown as { window?: object }).window as never) ?? ({} as never);
});
afterAll(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

const sess = (i: number, extra: Partial<SessionLike> = {}): SessionLike => ({
  id: `s${String(i).padStart(4, '0')}-aaaa-bbbb`,
  project_name: i % 2 ? 'alpha' : 'beta',
  started_at: 1_000_000 + i,
  last_activity_at: 1_000_000 + i,
  ended_at: 2_000_000,
  live_state: 'ended',
  first_human_prompt: { text: `입력 ${i}` },
  total_tokens: 1000 * i,
  ...extra,
});

function render(props: Partial<Parameters<typeof BrowseSidebar>[0]> = {}): string {
  return renderToStaticMarkup(
    <BrowseSidebar
      projects={[{ project_name: 'alpha', total_tokens: 1000, active_count: 2 }, { project_name: 'beta' }]}
      sessions={[]}
      selectedProject={null}
      selectedSession={null}
      {...props}
    />,
  );
}

describe('BrowseSidebar — 세션 목록 골격(4c-1)', () => {
  it('left-panel.sessions-list 와 수평 리사이저 핸들, 상하 분할·프로젝트 표는 없다', () => {
    const html = render();
    expect(html).toContain('class="left-panel sessions-list"');
    expect(html).toContain('panel-resize-handle');
    expect(html).not.toContain('panel-vertical-handle');
    expect(html).not.toContain('browser-projects-table');
  });

  it('B3 — 머리는 개수만, 「세션 목록」 은 화면 읽기용 h2', () => {
    const html = render({ sessions: [sess(1), sess(2)] });
    expect(html).toMatch(/<h2 class="screen-reader">ui:sessions-list.heading<\/h2>/);
    expect(html).toContain('ui:sessions-list.count');
    expect(html).not.toContain('ui:html.session-panel.label');
  });

  it('S2 — 프로젝트 선택(모든 프로젝트 + 프로젝트들)·정렬 두 단추·검색', () => {
    const html = render();
    expect(html).toContain('<option value="" selected="">ui:sessions-list.project-all</option>');
    expect(html).toContain('<option value="alpha">alpha</option>');
    expect(html).toContain('ui:sessions-list.sort-recent');
    expect(html).toContain('ui:sessions-list.sort-context');
    expect(html).toContain('ui:sessions-list.search-placeholder');
  });

  it('S8 — 「모든 세션」 행은 상세가 닫혀 있으면 눌린 상태, 세션을 열면 풀린다', () => {
    expect(render()).toMatch(/class="sessions-all-row" aria-pressed="true"/);
    expect(render({ selectedSession: 'x' })).toMatch(/class="sessions-all-row" aria-pressed="false"/);
  });

  it('B5 — 열 이름 한 줄 「첫 입력 · 컨텍스트 · 사용량」', () => {
    const html = render({ sessions: [sess(1)] });
    const head = html.slice(html.indexOf('sessions-list-columns'), html.indexOf('</thead>'));
    expect(head.indexOf('ui:sessions-list.col-title')).toBeGreaterThan(0);
    expect(head.indexOf('ui:sessions-list.col-context')).toBeGreaterThan(head.indexOf('ui:sessions-list.col-title'));
    expect(head.indexOf('ui:sessions-list.col-usage')).toBeGreaterThan(head.indexOf('ui:sessions-list.col-context'));
  });

  it('S4 — 행 제목은 첫 입력(ID 가 아니다), 고른 행은 aria-selected', () => {
    const html = render({ sessions: [sess(1)], selectedSession: sess(1).id });
    expect(html).toContain('<b>입력 1</b>');
    expect(html).toMatch(/session-list-row row-selected/);
  });

  it('S28 — 50행 넘으면 앞 50행만 그리고 「1–50 / n」 + 더 보기', () => {
    const many = Array.from({ length: 120 }, (_, i) => sess(i + 1));
    const html = render({ sessions: many });
    expect(html.match(/class="clickable session-list-row/g)?.length).toBe(50);
    expect(html).toContain('ui:sessions-list.range');
    expect(html).toContain('ui:sessions-list.more');
  });

  it('받은 500건을 다 펼쳐도 세션이 더 있으면 전체 수를 함께 적는다', () => {
    (globalThis as unknown as { __setTestT: (fn: (key: string, vars?: Record<string, unknown>) => string) => void })
      .__setTestT((key, vars) => `${key}:${vars?.total ?? vars?.n ?? ''}`);
    const html = render({ sessions: Array.from({ length: 500 }, (_, i) => sess(i + 1)), sessionsTotal: 1525 });
    expect(html).toContain('ui:sessions-list.range:1,525');
    expect(html).toContain('ui:sessions-list.count:1,525');
  });

  it('S28 — 0건이면 「없음」, 실패면 「불러오지 못함 [다시 시도]」', () => {
    expect(render({ sessions: [] })).toContain('ui:left-panel.no-data');
    const failed = render({ sessions: [], sessionsLoadFailed: true });
    expect(failed).toContain('ui:load-failed.message');
    expect(failed).not.toContain('ui:left-panel.no-data');
  });

  it('목록을 불러오지 못하면 머리·발 개수를 숨긴다 — 가짜 「세션 0개」「0개」 없음(최종 검증 F8 · D8)', () => {
    const html = render({ sessions: [], sessionsLoadFailed: true });
    expect(html).toContain('ui:load-failed.message');
    expect(html).not.toContain('ui:sessions-list.count');
    expect(html).not.toContain('ui:sessions-list.range');
  });

  it('첫 응답 전에는 스켈레톤 — 가짜 「세션 0개」 를 보이지 않는다(H1)', () => {
    const html = render({ sessionsLoading: true });
    expect(html).toContain('sk-session-row');
    expect(html).not.toContain('ui:sessions-list.count');
  });
});
