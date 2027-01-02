/**
 * context-chart-compaction.test.ts — 컨텍스트 차트의 압축 경계·측정 안 된 턴 처리(순수 계산).
 *
 * 검증 핵심:
 *  - 압축 경계는 "완료 시각 이후 첫 턴" 앞에 놓인다(압축 중 입력한 턴은 압축 전 값이라 경계 앞).
 *  - 마지막 턴 뒤에 일어난 압축은 오른쪽 끝(beforeIndex = n)에 놓인다.
 *  - 토큰을 못 채운 턴(0)은 점·선에서 빠진다 — 0 으로 떨어져 압축처럼 보이는 가짜 하락을 막는다.
 *  - 호버한 점 바로 앞에 경계가 있으면 툴팁 detail 에 압축 전→후 값이 실린다(측정 대기면 post null).
 */
import { describe, it, expect } from 'vitest';
import {
  computeContextChartModel,
  computePoints,
  placeCompactionMarkers,
  buildCtxPointHoverDetail,
  windowAt,
  type ContextTurn,
  type ContextCompaction,
} from '../context-chart-data';
import { drawContextChartToCanvas } from '../ContextChart';

function turn(i: number, ts: number, ctx: number): ContextTurn {
  return { turn_index: i, prompt: { model: 'claude-opus-5-5', context_tokens: ctx, window_max: 1_000_000, timestamp: ts } };
}

const COMPACT: ContextCompaction = {
  at: 2_000, completed_at: 3_000, trigger: 'auto',
  pre_tokens: 965_923, post_tokens: 67_217, window_max: 1_000_000,
};

describe('placeCompactionMarkers', () => {
  it('완료 시각 이후 첫 턴 앞에 놓는다 — 압축 중 입력한 턴은 경계 앞', () => {
    const model = computeContextChartModel([turn(1, 1_000, 900_000), turn(2, 2_500, 965_923), turn(3, 4_000, 90_000)])!;
    expect(placeCompactionMarkers(model.sortedTurns, [COMPACT])).toEqual([{ beforeIndex: 2, compaction: COMPACT }]);
  });

  it('마지막 턴 뒤의 압축은 오른쪽 끝(beforeIndex = n)', () => {
    const model = computeContextChartModel([turn(1, 1_000, 900_000)])!;
    expect(placeCompactionMarkers(model.sortedTurns, [COMPACT])[0].beforeIndex).toBe(1);
  });

  it('완료 전(completed_at null)이면 시작 시각 기준', () => {
    const pending = { ...COMPACT, completed_at: null, post_tokens: null };
    const model = computeContextChartModel([turn(1, 1_000, 900_000), turn(2, 2_500, 950_000)])!;
    expect(placeCompactionMarkers(model.sortedTurns, [pending])[0].beforeIndex).toBe(1);
  });

  it('압축이 없으면 빈 배열', () => {
    const model = computeContextChartModel([turn(1, 1_000, 900_000)])!;
    expect(placeCompactionMarkers(model.sortedTurns, [])).toEqual([]);
  });
});

it('점마다 그 턴의 한도로 나눈다 — 압축 뒤의 기준이 작아도 앞의 점이 100%를 넘지 않는다', () => {
  const small = turn(2, 2_000, 100_000);
  const turns = [turn(1, 1_000, 500_000), { ...small, prompt: { ...small.prompt, window_max: 400_000 } }];
  const at = (i: number, value: number) => buildCtxPointHoverDetail({ cx: 0, cy: 0, turnIndex: i, value, delta: null }, windowAt(turns, i), 0, 0);
  expect([at(0, 500_000), at(1, 100_000)].map((d) => [d.windowLabel, d.usagePercent])).toEqual([['1M', '50.0'], ['400K', '25.0']]);
});

describe('computeContextChartModel — 측정 안 된 턴', () => {
  it('context 0 인 턴은 점에서 빠진다', () => {
    const model = computeContextChartModel([turn(1, 1_000, 900_000), turn(2, 2_000, 0), turn(3, 3_000, 950_000)])!;
    expect(model.sortedTurns.map((t) => t.turn_index)).toEqual([1, 3]);
    expect(model.values).toEqual([900_000, 950_000]);
  });
});

describe('buildCtxPointHoverDetail — 압축 정보', () => {
  const dims = { width: 400, height: 80, pad: { top: 4, right: 6, bottom: 4, left: 6 } };

  it('경계 바로 뒤 점이면 압축 전→후 값과 비율을 싣는다', () => {
    const model = computeContextChartModel([turn(1, 1_000, 965_923), turn(2, 4_000, 90_000)])!;
    const pts = computePoints(model, dims);
    const d = buildCtxPointHoverDetail(pts[1], model.window, 0, 0, COMPACT);
    expect(d.compaction).toEqual({ trigger: 'auto', pre: '965.9K (97%)', post: '67.2K (7%)' });
  });

  it('측정 대기(post null)면 post 는 null', () => {
    const model = computeContextChartModel([turn(1, 1_000, 965_923)])!;
    const pts = computePoints(model, dims);
    const d = buildCtxPointHoverDetail(pts[0], model.window, 0, 0, { ...COMPACT, post_tokens: null });
    expect(d.compaction).toEqual({ trigger: 'auto', pre: '965.9K (97%)', post: null });
  });

  it('압축이 없으면 compaction 필드 없음', () => {
    const model = computeContextChartModel([turn(1, 1_000, 900_000)])!;
    const pts = computePoints(model, dims);
    expect(buildCtxPointHoverDetail(pts[0], model.window, 0, 0).compaction).toBeUndefined();
  });
});

describe('drawContextChartToCanvas — 압축 경계 그리기', () => {
  /** ctx 호출을 기록하는 가짜 2D context — 세로 점선이 경계 x 에 그려지는지 본다. */
  function fakeCanvas() {
    const calls: Array<[string, number[]]> = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, key: string) => {
        if (key in target) return target[key];
        return (...args: number[]) => { calls.push([key, args]); };
      },
      set: (target, key: string, v) => { target[key] = v; return true; },
    });
    const canvas = {
      getContext: () => ctx,
      getBoundingClientRect: () => ({ width: 412, height: 88 }),
      offsetWidth: 412, offsetHeight: 88, style: {}, width: 0, height: 0,
    } as unknown as HTMLCanvasElement;
    return { canvas, calls };
  }

  it('경계를 직전·직후 점의 가운데에 위→아래 세로선으로 그리고 markers 를 돌려준다', () => {
    const { canvas, calls } = fakeCanvas();
    const turns = [turn(1, 1_000, 900_000), turn(2, 2_500, 965_923), turn(3, 4_000, 90_000)];
    const r = drawContextChartToCanvas(canvas, turns, -1, [COMPACT])!;
    expect(r.markers).toEqual([{ beforeIndex: 2, compaction: COMPACT }]);
    const x = (r.pts[1].cx + r.pts[2].cx) / 2;
    // PAD.top=4 → PAD.top + cH = 88 - 4 = 84
    expect(calls).toContainEqual(['moveTo', [x, 4]]);
    expect(calls).toContainEqual(['lineTo', [x, 84]]);
  });

  it('압축이 없으면 markers 는 빈 배열', () => {
    const { canvas } = fakeCanvas();
    const r = drawContextChartToCanvas(canvas, [turn(1, 1_000, 900_000), turn(2, 2_000, 950_000)])!;
    expect(r.markers).toEqual([]);
  });
});
