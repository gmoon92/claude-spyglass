/**
 * lib/reconnect.ts — 화면을 다시 부르는 한 곳
 *
 * 서버가 꺼져 있을 때 다시 부르면 빈 창이 되고, 저절로 이어질 화면도 사라진다. 그래서 서버가 답하는지 먼저 묻는다.
 * 호출자: [다시 연결하기] 둘(AppShell 의 옆 메뉴, 「오늘」의 첫 줄), 업데이트가 끝난 뒤(use-update-flow), 못 받은 코드(late-code 와 그 [다시 시도]).
 */
import { useCallback, useState } from 'react';

const ASK_MS = 2_000;

export function reloadPage(): void {
  try { (globalThis as { location?: Location }).location?.reload(); } catch { /* noop */ }
}

/** 서버가 답하면 화면을 다시 부르고, 답하지 않으면 그대로 둔다. */
export async function reconnect(reload: () => void = reloadPage): Promise<void> {
  const up = await fetch('/api/version', { cache: 'no-store', signal: AbortSignal.timeout(ASK_MS) }).then(() => true, () => false);
  if (up) reload();
}

/** asking 은 서버의 답을 기다리는 동안 참이다. 그동안 단추를 못 누르게 한다. */
export function useReconnect(): { asking: boolean; ask: () => void } {
  const [asking, setAsking] = useState(false);
  const ask = useCallback(() => { setAsking(true); void reconnect().finally(() => setAsking(false)); }, []);
  return { asking, ask };
}
