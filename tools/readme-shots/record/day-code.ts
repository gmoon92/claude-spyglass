/**
 * 지어낸 코드의 고침 — 「코드 변경 이력」(K25)이 찾을 줄. day.ts 가 장바구니 파일을 고칠 때마다 한 걸음씩 부른다.
 *
 * 편집의 기록에는 진짜처럼 바꾸기 전 파일과 바뀐 줄이 든다. 쿠폰 파일에는 명령으로 적은 것이 한 번 있다.
 * 무작위를 쓰지 않으므로 다른 기록의 차례는 바뀌지 않는다.
 */
import { CODE } from './day-words';
export const CODE_FILE = 'src/cart.ts';
export const COMMAND_FILE = 'src/coupon.ts';

const START = ["import { applyCoupon } from './coupon';", '', 'export function cartTotal(items: Item[]): number {', '  let total = 0;', '  for (const item of items) {', '    total += item.price;', '  }', '  return total;', '}'];
/** 차례로 바꾸는 곳: 앞의 줄들과 뒤의 줄들. */
const STEPS: Array<[string[], string[]]> = [
  [['    total += item.price;'], ['    total += item.price * item.count;']],
  [['  return total;'], ['  return total - bundleDiscount(items);']],
  [["import { applyCoupon } from './coupon';"], ["import { applyCoupon } from './coupon';", "import { bundleDiscount } from './bundle';"]],
  [['  return total - bundleDiscount(items);'], ['  const discounted = total - bundleDiscount(items);', '  return Math.max(0, discounted);']],
  [['  return Math.max(0, discounted);', '}'], ['  return Math.max(0, discounted);', '}', '', 'const FREE_SHIPPING_FROM = 30_000;', 'export const shippingFee = (total: number): number => (total >= FREE_SHIPPING_FROM ? 0 : 3_000);']],
  [['  return Math.max(0, discounted);'], ['  return applyCoupon(Math.max(0, discounted), coupon);']],
  [['export function cartTotal(items: Item[]): number {'], ['export function cartTotal(items: Item[], coupon?: Coupon): number {']],
];
/** 다 바꾼 뒤에는 무료 배송의 금액만 오간다. 같은 줄을 여러 요청이 추가한 모습이다. */
const FEES = [30_000, 35_000, 50_000].map((n) => `const FREE_SHIPPING_FROM = ${String(n / 1000)}_000;`);
const COUPON = ['export interface Coupon { rate: number; until: string }', 'export const applyCoupon = (total: number, coupon?: Coupon): number => (coupon ? Math.round(total * (1 - coupon.rate)) : total);'];
const COMMAND = { command: `cat > ${COMMAND_FILE} <<'E'\n${COUPON.join('\n')}\nE`, description: CODE.coupon };

let lines = START;
let step = -1;
export interface CodeCall { name: 'Write' | 'Edit' | 'Bash'; input: Record<string, unknown>; response: Record<string, unknown> }

export function nextCode(path: string): CodeCall {
  step++;
  if (step === 0) return { name: 'Write', input: { file_path: path, content: `${START.join('\n')}\n` }, response: { type: 'create', filePath: path, content: `${START.join('\n')}\n`, structuredPatch: [], originalFile: null } };
  if (step === 6) return { name: 'Bash', input: COMMAND, response: { stdout: '', stderr: '' } };
  const nth = step < 6 ? step - 1 : step - 2;
  const fee = nth - STEPS.length;
  const [was, now] = STEPS[nth] ?? [[FEES[fee % FEES.length]!], [FEES[(fee + 1) % FEES.length]!]];
  const at = lines.findIndex((_, i) => was.every((l, k) => lines[i + k] === l));
  if (at < 0) throw new Error(`바꿀 줄이 없다: ${was.join(' / ')}`);
  const before = lines;
  lines = [...before.slice(0, at), ...now, ...before.slice(at + was.length)];
  const [head, tail] = [before.slice(Math.max(0, at - 3), at), before.slice(at + was.length, at + was.length + 3)];
  const start = Math.max(0, at - 3) + 1;
  return {
    name: 'Edit', input: { file_path: path, old_string: was.join('\n'), new_string: now.join('\n') },
    response: {
      filePath: path, oldString: was.join('\n'), newString: now.join('\n'), originalFile: `${before.join('\n')}\n`, userModified: false, replaceAll: false,
      structuredPatch: [{ oldStart: start, oldLines: head.length + was.length + tail.length, newStart: start, newLines: head.length + now.length + tail.length,
        lines: [...head.map((l) => ` ${l}`), ...was.map((l) => `-${l}`), ...now.map((l) => `+${l}`), ...tail.map((l) => ` ${l}`)] }],
    },
  };
}
/** 지금 있는 파일의 글. 기록을 모두 넣은 뒤에 쓴다. */
export const codeFiles = (): Array<[string, string]> => [[CODE_FILE, `${lines.join('\n')}\n`], [COMMAND_FILE, `${COUPON.join('\n')}\n`]];
