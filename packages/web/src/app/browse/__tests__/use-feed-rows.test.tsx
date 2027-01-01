/**
 * useFeedRows — 최근 요청 표 행 병합 규칙(BrowseLayout 에서 옮긴 그대로, 4.17 P4).
 * 홈·세션 화면으로 나눌 때 이 규칙이 그대로인지 지킨다.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { useFeedRows, type FeedRows, type FeedRowsArgs } from '../use-feed-rows';
import { FEED_SEED_LIMIT } from '../use-feed-seed';
import type { RequestRow as RequestRowData } from '../../../api/fetchers';

function run(args: Partial<FeedRowsArgs>): FeedRows {
  let out: FeedRows = { feedTimestamps: [], filteredFeedRows: [] };
  function Probe(): null {
    out = useFeedRows({
      feed: [], seedRequests: [], feedBeforeSeed: new WeakSet(), seedProject: null, projectFilter: null, sidebarSessions: [],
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

  describe('끊겼다 다시 이은 뒤 — 그동안의 행은 라이브로 오지 않고 시드에만 있다', () => {
    const ids = (r: FeedRows) => r.filteredFeedRows.map((x) => x.id);
    const before = [{ id: 'b', type: 'prompt', timestamp: 20 }, { id: 'a', type: 'prompt', timestamp: 10 }];
    const missed = [{ id: 'd', type: 'prompt', timestamp: 40 }, { id: 'c', type: 'prompt', timestamp: 30 }, ...before];

    it('그동안의 행이 먼저 있던 라이브 행 위에, 이은 뒤 온 행은 그 위에 놓인다', () => {
      expect(ids(run({ feed: live(before), seedRequests: seed(missed) }))).toEqual(['d', 'c', 'b', 'a']);
      expect(ids(run({ feed: live([{ id: 'e', type: 'prompt', timestamp: 50 }, ...before]), seedRequests: seed(missed) }))).toEqual(['e', 'd', 'c', 'b', 'a']);
    });

    it('같은 시각의 행은 시드에서 왔든 라이브로 왔든 순서가 같다', () => {
      const x = { id: 'x', type: 'prompt', timestamp: 5 };
      const y = { id: 'y', type: 'prompt', timestamp: 5 };
      const orders = [
        run({ seedRequests: seed([y, x]) }),
        run({ feed: live([x]), seedRequests: seed([y, x]) }),
        run({ feed: live([y]), seedRequests: seed([y, x]) }),
        run({ feed: live([x, y]), seedRequests: seed([y, x]) }),
      ].map((r) => ids(r).join());
      expect(new Set(orders).size).toBe(1);
    });

    it('같은 행은 시드를 읽기 전에 온 것이면 시드 값, 읽기 시작한 뒤에 온 것이면 라이브 값이다', () => {
      const early = live([{ id: 't', type: 'tool_call', timestamp: 10, model: null }]);
      const filled = seed([{ id: 't', type: 'tool_call', timestamp: 10, model: 'opus' }]);
      const models = (r: FeedRows) => r.filteredFeedRows.map((x) => x.model);
      expect(models(run({ feed: early, feedBeforeSeed: new WeakSet(early), seedRequests: filled }))).toEqual(['opus']);
      const later = live([{ id: 't', type: 'tool_call', timestamp: 10, model: 'sonnet' }]);
      expect(models(run({ feed: later, feedBeforeSeed: new WeakSet(early), seedRequests: filled }))).toEqual(['sonnet']);
    });

    it('시드가 상한까지 찼으면 시드보다 옛 라이브 행은 버린다 — 그 사이가 빠졌을 수 있다', () => {
      const old = live([{ id: 'old', type: 'prompt', timestamp: 1 }]);
      const rows = Array.from({ length: FEED_SEED_LIMIT }, (_, i) => ({ id: `s${i}`, type: 'prompt', timestamp: 1000 - i }));
      const full = ids(run({ feed: old, feedBeforeSeed: new WeakSet(old), seedRequests: seed(rows) }));
      expect(full).toHaveLength(FEED_SEED_LIMIT);
      expect(full).not.toContain('old');
      expect(ids(run({ feed: old, feedBeforeSeed: new WeakSet(old), seedRequests: seed(rows.slice(1)) })).at(-1)).toBe('old');
      // 먼저 시작해 조회 뒤에 끝난 긴 도구는 빠진 사이의 줄이 아니라 방금 온 줄이다.
      expect(ids(run({ feed: old, seedRequests: seed(rows) })).at(-1)).toBe('old');
    });
  });
});
