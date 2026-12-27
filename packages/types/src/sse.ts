/**
 * SSE(/events) 연결 유지 — 서버가 보내는 핑 간격과, 화면이 조용해진 연결을 버리는 규칙(web·tui 공용).
 *
 * 왜 화면이 스스로 세나: 서버가 밀린 연결을 끊어도(server sse.ts) Bun 이 소켓을 닫지 않을 때가 있다(1.4.4 에서 많게는
 *   다섯 번에 한 번). 화면은 오류를 받지 못하고 멈춘 채로 남으므로, 핑이 세 번 빠지면 살펴 스스로 버리고 다시 붙는다.
 *
 * 왜 바로 버리지 않나: 서버가 바빠도 핑이 늦는다. 그때 모든 화면이 함께 끊고 다시 붙어 다시 읽으면 서버가 더 바빠져
 *   또 끊긴다. 서버는 답하는데 핑만 오지 않는 연결만 버린다.
 */
export const SSE_PING_MS = 8_000;
export const SSE_SILENCE_MS = SSE_PING_MS * 3 + 1_000;

/** 화면이 지금 쓰는 연결과, 거기서 마지막으로 무엇이든(핑 포함) 받은 때. */
export interface SSELine {
  source: unknown;
  heardAt: number;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** 서버가 답하나. 거절·시간 초과면 false. */
async function answers(healthUrl: string): Promise<boolean> {
  try {
    const res = await fetch(healthUrl, { cache: 'no-store', signal: AbortSignal.timeout(SSE_SILENCE_MS) });
    await res.json();
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * 조용한 연결을 살피는 함수를 만든다. 화면이 몇 초마다 부르고, 버려야 하면 lose 를 부른다.
 *
 * 서버가 답해도 핑 한 번이 올 시간을 더 준다 — 컴퓨터가 잠에서 막 깼으면 다음 핑은 최대 SSE_PING_MS 뒤에 온다.
 * 그사이 서버가 다시 바빠졌을 수 있어 한 번 더 묻는다. 답이 없으면 연결을 그대로 두고 다음 번에 다시 묻는다.
 */
export function createSilenceCheck(healthUrl: string, line: () => SSELine, lose: () => void): () => Promise<void> {
  let asking = false;
  return async () => {
    const before = line();
    if (asking || !before.source || Date.now() - before.heardAt <= SSE_SILENCE_MS) return;
    const stillSilent = (): boolean => {
      const now = line();
      return now.source === before.source && now.heardAt === before.heardAt;
    };
    asking = true;
    try {
      for (const wait of [SSE_PING_MS + 1_000, 1_000]) {
        if (!(await answers(healthUrl))) return;
        await sleep(wait);
        if (!stillSilent()) return;
      }
      lose();
    } finally {
      asking = false;
    }
  };
}
