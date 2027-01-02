/**
 * components/picture/seats.ts — 그림 안의 글자가 앉을 자리. 모든 테마가 이것 하나로 겹침을 막는다.
 * 테마는 앉을 수 있는 자리를 대고, 돌려받은 자리에 그린다. 못 앉은 글은 그리지 않는다.
 */
export interface Box { left: number; top: number; right: number; bottom: number }

/** x 는 align 이 가리키는 끝, y 는 글의 가운데 높이. */
export interface Spot { x: number; y: number; align?: 'left' | 'center' | 'right' }

export interface Label {
  /** 작을수록 먼저 앉는다. 1 은 자리가 없어도 첫 자리에 앉는다. */
  rank: number;
  /** 여럿이면 긴 말부터. 앞의 말이 어느 자리에도 못 앉을 때만 다음 말을 본다. */
  text: string | string[];
  size: number;
  weight: number;
  spots: Spot[];
  /** 글 둘레에 두르는 바탕의 여백. */
  pad?: { x: number; y: number };
  /** 옆으로 넘치면 안으로 민다. 가리키는 자리가 정확하지 않아도 되는 글만. */
  slide?: boolean;
  /** 이름이라 「…」로 줄여도 된다. */
  cut?: boolean;
}

/** 여백까지 더한 네모와, 그 안에 적을 말. */
export interface Seat extends Box { text: string }

const GAP_X = 8;
const GAP_Y = 4;
const LINE = 1.2;
/** 이름이 이보다 짧게 남으면 누구인지 알 수 없다. */
const LEAST_NAME = 6;

const near = (a: Box, b: Box): boolean => a.left < b.right + GAP_X && a.right > b.left - GAP_X && a.top < b.bottom + GAP_Y && a.bottom > b.top - GAP_Y;

function* wordsOf({ text, cut }: Label): Generator<string> {
  const words = typeof text === 'string' ? [text] : text;
  yield* words;
  if (!cut) return;
  const letters = Array.from(words[words.length - 1]);
  for (let n = letters.length - 1; n >= LEAST_NAME; n--) yield `${letters.slice(0, n).join('').trimEnd()}…`;
}

/** 글마다 앉은 자리를 준 차례대로 답한다. 못 앉았으면 null. held 는 먼저 차지한 네모(표시, 화면의 글)다. */
export function seatLabels(area: Box, held: Box[], labels: Label[], measure: (text: string, size: number, weight: number) => number): (Seat | null)[] {
  const taken = [...held];
  const seats: (Seat | null)[] = labels.map(() => null);
  const sit = (label: Label): Seat | null => {
    const { size, weight, spots, pad = { x: 0, y: 0 }, slide } = label;
    const high = (size * LINE) / 2 + pad.y;
    let first: Seat | null = null;
    for (const text of wordsOf(label)) {
      const wide = measure(text, size, weight) + pad.x * 2;
      for (const { x, y, align = 'center' } of spots) {
        let left = align === 'left' ? x : align === 'right' ? x - wide : x - wide / 2;
        if (slide) left = Math.max(area.left, Math.min(area.right - wide, left));
        const seat = { text, left, top: y - high, right: left + wide, bottom: y + high };
        first ??= seat;
        if (seat.left >= area.left && seat.right <= area.right && seat.top >= area.top && seat.bottom <= area.bottom && !taken.some((box) => near(seat, box))) return seat;
      }
    }
    return label.rank === 1 ? first : null;
  };
  const order = labels.map((label, i) => ({ label, i })).sort((a, b) => a.label.rank - b.label.rank || a.i - b.i);
  for (const { label, i } of order) {
    const seat = sit(label);
    if (!seat) continue;
    seats[i] = seat;
    taken.push(seat);
  }
  return seats;
}
