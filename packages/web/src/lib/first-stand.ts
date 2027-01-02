/**
 * lib/first-stand.ts — 첫 화면이 선 뒤로 미루는 일
 *
 * 창을 연 직후에는 첫 화면이 묻는 것이 먼저 나가야 한다. 당장 쓰지 않는 물음과 코드는 「오늘」의 첫 답이 선 때부터 세어 나중에 보낸다.
 * 손이 비었는지만 보면 첫 답을 기다리는 동안에도 비어 있어 먼저 나간다.
 * 호출 흐름: TodayScreen → firstStood. App(「다듬기」의 코드) · features/star/use-star → afterFirstStand.
 */

/** 「오늘」로 시작하지 않았거나 답이 오지 않으면 이만큼 지나 섰다고 친다. */
export const GIVE_UP_MS = 10_000;

let stood = false;
const waits = new Set<() => void>();

export function firstStood(): void {
  stood = true;
  for (const go of [...waits]) go();
}

/** 첫 화면이 선 지 ms 뒤에 run 을 부른다. 이미 섰으면 지금부터 센다. 돌려주는 것을 부르면 그만둔다. */
export function afterFirstStand(ms: number, run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const go = (): void => { clearTimeout(timer); waits.delete(go); timer = setTimeout(run, ms); };
  if (stood) timer = setTimeout(run, ms);
  else { waits.add(go); timer = setTimeout(go, GIVE_UP_MS); }
  return () => { clearTimeout(timer); waits.delete(go); };
}

/** 시험은 창 하나를 여러 번 연다. */
export function forgetFirstStand(): void { stood = false; waits.clear(); }
