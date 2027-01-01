/**
 * lib/latest-read.ts — 화면을 떠나도 끊지 않는 읽기
 *
 * 떠날 때 요청을 끊으면 답이 오기 전에 떠난 화면은 지난 값이 없어, 다시 열 때마다 처음처럼 스켈레톤을 보인다.
 * 답을 끝까지 받아 두되, 서버에 쌓이지 않게 「무엇」마다 하나만 돈다 — 같은 조건이면 나눠 쓰고, 조건이 바뀌면 앞의 것을 끊는다.
 *
 * 답하지 않는 서버에 묶이지 않게 READ_LIMIT_MS 가 지나면 끊고 null 로 끝낸다 — 다음 부름은 새로 읽는다.
 * 이어서 여러 번 묻는 읽기는 다음 물음을 시작할 때 restart 를 불러 제한을 새로 센다 — 앞 답이 늦은 만큼 뒤 물음의 시간이 줄지 않게.
 *
 * 호출 흐름: 데이터 훅 → latestRead(무엇, 열쇠, 읽기) → 답(끊겼거나 실패면 null).
 */
/** 조회마다 따로 둔 제한(8초)보다 길다 — 그쪽이 먼저 끝나 저마다의 실패 값을 돌려주게. */
export const READ_LIMIT_MS = 20_000;

interface Running {
  key: string;
  controller: AbortController;
  result: Promise<unknown>;
}

const running = new Map<string, Running>();

export function latestRead<T>(kind: string, key: string, load: (signal: AbortSignal, restart: () => void) => Promise<T | null>): Promise<T | null> {
  const now = running.get(kind);
  if (now?.key === key) return now.result as Promise<T | null>;
  now?.controller.abort();
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const restart = (): void => {
    clearTimeout(timer);
    if (!signal.aborted) timer = setTimeout(() => controller.abort(), READ_LIMIT_MS);
  };
  restart();
  const cut = new Promise<null>((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
  const result = Promise.race([load(signal, restart), cut])
    .then((value) => (signal.aborted ? null : value))
    .finally(() => {
      clearTimeout(timer);
      if (running.get(kind)?.controller === controller) running.delete(kind);
    });
  running.set(kind, { key, controller, result });
  return result;
}
