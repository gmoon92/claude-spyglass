/**
 * features/docs/doc-flow-shape.ts — 앞뒤로 사용된 문서의 물길 모양(순수). 값은 세지 않고 받은 수를 굵기로 바꾸기만 한다.
 *
 * 넓은 창은 옆으로 흐른다. 가로는 0~100 이고 그리는 쪽이 늘인다. 좁은 창은 왼쪽 홈을 따라 위아래로 흐르고 늘이지 않는다.
 * 양쪽의 굵기는 같은 눈금이라 앞과 뒤를 견줄 수 있다. 호출: DocFlow
 */
/** 한 줄의 높이. docs-flow.css 의 --row 와 같다. */
export const ROW = 32;
/** 줄 위에 선 이름의 높이. 좁은 창에서는 뒤쪽 물길이 이만큼 더 올라가 가운데에 닿는다. docs-flow.css 의 h3 와 같다. */
export const HEAD = 24;
/** 가운데 칸에 두 줄이 드는 높이. */
const MID = 64;
/** 좁은 창에서 물길이 지나는 홈의 너비. */
export const GUTTER = 32;
const WIDE = { one: 28, all: 168, least: 2 };
const SLIM = { one: 10, all: 24, least: 1.5 };
const BEND = 6;

const sum = (ns: readonly number[]): number => ns.reduce((a, n) => a + n, 0);

/** 물길마다의 굵기. 가는 것도 보이게 least 보다 얇지 않다. */
function widths(sides: readonly (readonly number[])[], { one, all, least }: typeof WIDE): number[][] {
  const scale = Math.min(one / Math.max(1, ...sides.flat()), ...sides.map((s) => all / Math.max(1, sum(s))));
  return sides.map((s) => s.map((n) => Math.max(least, n * scale)));
}

export interface FlowSide {
  /** 줄마다 넓은 창의 물길. 왼쪽이 밖, 오른쪽이 가운데다. 뒤쪽은 그리는 쪽이 뒤집는다. */
  wide: string[];
  /** 줄마다 좁은 창의 물길과 굵기. */
  slim: Array<{ d: string; width: number }>;
}

export interface FlowShape { height: number; before: FlowSide; after: FlowSide }

/** @param before·after 줄마다 요청의 수, 위에서부터. */
export function flowShape(before: readonly number[], after: readonly number[]): FlowShape {
  const height = Math.max(MID, ROW * Math.max(before.length, after.length));
  const wide = widths([before, after], WIDE);
  const slim = widths([before, after], SLIM);
  const ribbons = (ts: readonly number[]): string[] => {
    const top = (height - ts.length * ROW) / 2;
    let mid = (height - sum(ts)) / 2;
    return ts.map((t, i) => {
      const [y, half] = [top + (i + 0.5) * ROW, t / 2];
      const c = mid + half;
      mid += t;
      return `M0 ${y - half}C50 ${y - half} 50 ${c - half} 100 ${c - half}V${c + half}C50 ${c + half} 50 ${y + half} 0 ${y + half}Z`;
    });
  };
  // 가운데에서 먼 줄일수록 바깥(왼쪽)으로 지나간다. 그래야 서로 건너지 않는다.
  const lanes = (ts: readonly number[], down: boolean): FlowSide['slim'] => {
    let x = 1;
    const at = new Map<number, number>();
    for (const i of down ? ts.keys() : [...ts.keys()].reverse()) { at.set(i, x + ts[i]! / 2); x += ts[i]!; }
    return ts.map((width, i) => {
      const [y, lane] = [(i + 0.5) * ROW, at.get(i)!];
      return { width, d: `M${GUTTER} ${y}H${lane + BEND}Q${lane} ${y} ${lane} ${down ? y + BEND : y - BEND}V${down ? ts.length * ROW : -HEAD}` };
    });
  };
  return {
    height,
    before: { wide: ribbons(wide[0]!), slim: lanes(slim[0]!, true) },
    after: { wide: ribbons(wide[1]!), slim: lanes(slim[1]!, false) },
  };
}
