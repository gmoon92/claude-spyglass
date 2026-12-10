/**
 * useFeedRows — 최근 요청 표 행 병합 규칙(BrowseLayout 에서 옮긴 그대로, 4.17 P4).
 * 홈·세션 화면으로 나눌 때 이 규칙이 그대로인지 지킨다.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { useFeedRows, type FeedRows, type FeedRowsArgs } from '../use-feed-rows';
import type { RequestRow as RequestRowData } from '../../../api/fetchers';

function run(args: Partial<FeedRowsArgs>): FeedRows {
  let out: FeedRows = { feedTimestamps: [], filteredFeedRows: [] };
  function Probe(): null {
    out = useFeedRows({
      feed: [], seedRequests: [], seedProject: null, projectFilter: null, sidebarSessions: [],
      feedFilter: 'all', searchQuery: '', ...args,
    });
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return out;
}

const seed = (rows: Array<Record<string, unknown>>) => rows as unknown as RequestRowData[];
/** SSE 피드 행 — 실제 스토어 행처럼 id 밖의 필드(type·timestamp·session_id)를 더 갖는다. */
const live = (rows: Array<Record<string, unknown>>) => rows as FeedRowsArgs['feed'];

describe('useFeedRows', () => {
  it('라이브 행이 앞, 같은 id 는 라이브 우선으로 한 번만', () => {
    const r = run({
      feed: live([{ id: 'b', type: 'prompt', timestamp: 3, v: 'live' }]),
      seedRequests: seed([{ id: 'b', type: 'prompt', timestamp: 2, v: 'seed' }, { id: 'a', type: 'prompt', timestamp: 1 }]),
    });
    expect(r.filteredFeedRows.map((x) => [x.id, x.v ?? null])).toEqual([['b', 'live'], ['a', null]]);
    expect(r.feedTimestamps).toEqual([3, 1]);
  });

  it('다른 프로젝트 필터로 받은 시드는 쓰지 않는다(프로젝트 전환 직후)', () => {
    const r = run({ seedRequests: seed([{ id: 'a', type: 'prompt', timestamp: 1 }]), seedProject: 'p1', projectFilter: 'p2' });
    expect(r.filteredFeedRows).toEqual([]);
  });

  it('프로젝트 필터는 세션 id 로 거른다(SSE 행에는 project_name 이 없다)', () => {
    const r = run({
      projectFilter: 'p1',
      seedProject: 'p1',
      sidebarSessions: [{ id: 's1', project_name: 'p1' }, { id: 's2', project_name: 'p2' }],
      feed: live([{ id: 'x', type: 'prompt', session_id: 's2', timestamp: 2 }]),
      seedRequests: seed([{ id: 'y', type: 'prompt', session_id: 's1', timestamp: 1 }]),
    });
    expect(r.filteredFeedRows.map((x) => x.id)).toEqual(['y']);
  });

  it('종류 필터는 표 행만 거르고 타임라인 입력은 그대로', () => {
    const r = run({
      feed: live([{ id: 'p', type: 'prompt', timestamp: 2 }, { id: 't', type: 'tool_call', timestamp: 1 }]),
      feedFilter: 'prompt',
    });
    expect(r.filteredFeedRows.map((x) => x.id)).toEqual(['p']);
    expect(r.feedTimestamps).toEqual([2, 1]);
  });
});
