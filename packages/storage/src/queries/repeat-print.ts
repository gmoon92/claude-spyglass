/**
 * 「이건 아님」으로 뺀 부탁의 지문 — 그 말의 기록이 기한이 지나 지워진 뒤에도 같은 부탁을 알아본다.
 *
 * 뺀 표시(put_away, Migration 099)는 암호 저장을 켜도 평문이라 말의 글을 남기지 않는다. 두 글자 조각마다 4,096칸 가운데 한 칸의 번호만 적는다 —
 * 한 칸에 여러 조각이 들어 지문에서 글을 되살릴 수 없다. 암호 열쇠가 있으면 그 열쇠로 섞어, 짐작한 말을 견줘 볼 수도 없게 한다.
 * 호출자: queries/repeats.ts
 */
import { createHmac } from 'node:crypto';

const SLOTS = 4_096;
/** 적는 칸의 수. 열쇠의 상한(server routes/now-away.ts KEY_MAX 200자) 안에 들게 한다. 넘으면 번호가 작은 것부터 적는다. */
const MAX_SLOTS = 96;

type Mix = 's' | 'p';
interface Print { mix: Mix; slots: Set<number>; /** 여기까지의 칸만 견준다 — 잘린 지문에는 그 뒤가 없다. */ upTo: number }

const slotOf = (pair: string, key: Buffer | null): number => createHmac('sha256', key ?? '').update(pair).digest().readUInt16BE(0) % SLOTS;

export function printOf(pairs: string[], key: Buffer | null): string {
  const slots = [...new Set(pairs.map((p) => slotOf(p, key)))].sort((a, b) => a - b).slice(0, MAX_SLOTS);
  return `${key ? 's' : 'p'}.${Buffer.from(slots.map((s) => s.toString(16).padStart(3, '0')).join('').padEnd(Math.ceil(slots.length * 1.5) * 2, 'f'), 'hex').toString('base64url')}`;
}

function read(print: string): Print | null {
  const m = /^([sp])\.([\w-]+)$/.exec(print);
  if (!m) return null;
  const slots = (Buffer.from(m[2]!, 'base64url').toString('hex').match(/.{3}/g) ?? []).map((h) => parseInt(h, 16));
  return { mix: m[1] as Mix, slots: new Set(slots), upTo: slots.length < MAX_SLOTS ? SLOTS : slots.at(-1)! };
}

/**
 * 지문마다 가장 비슷한 묶음 하나의 번호. 하나의 표시가 비슷한 다른 부탁까지 숨기지 않는다.
 * 드문 칸일수록 무겁게 재는 것은 말끼리 견줄 때와 같다. texts 는 모든 말의, centers 는 묶음의 가운데 말의 조각이다.
 */
export function matchPrints(prints: string[], centers: string[][], texts: string[][], key: Buffer | null, similar: number): Set<number> {
  const matched = new Set<number>();
  for (const mix of ['p', 's'] as const) {
    const known = prints.map(read).filter((p) => p?.mix === mix) as Print[];
    if (known.length === 0 || (mix === 's' && !key)) continue;
    const memo = new Map<string, number>();
    const slotsOf = (pairs: string[]): number[] => [...new Set(pairs.map((p) => {
      const slot = memo.get(p) ?? slotOf(p, mix === 's' ? key : null);
      memo.set(p, slot);
      return slot;
    }))];
    const found = new Float64Array(SLOTS);
    for (const t of texts) for (const s of slotsOf(t)) found[s]!++;
    const weigh = (slots: number[]): number => slots.reduce((n, s) => n + Math.log(1 + texts.length / Math.max(1, found[s]!)) ** 2, 0);
    const groups = centers.map(slotsOf);
    for (const { slots, upTo } of known) {
      const whole = weigh([...slots]);
      const scores = groups.map((g) => {
        const mine = g.filter((s) => s <= upTo);
        return weigh(mine.filter((s) => slots.has(s))) / (Math.sqrt(weigh(mine) * whole) || 1);
      });
      const best = scores.indexOf(Math.max(...scores));
      if (scores[best]! >= similar) matched.add(best);
    }
  }
  return matched;
}
