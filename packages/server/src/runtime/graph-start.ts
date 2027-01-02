/**
 * runtime/graph-start.ts — 켠 뒤 관계 그래프를 언제부터 저절로 열어도 되는지.
 *
 * 그래프 라이브러리를 불러오는 동안(첫 번 한 번, 수백 ms) 메인 스레드가 멈춰 그 사이의 화면 조회가 모두 늦는다.
 *   그래서 저절로 여는 두 일 — 새 기록 넣기(storage-graph sync/worker.ts)와 그날의 정리(maintenance.ts) — 은 첫 화면이 다 찬 뒤로 미룬다.
 *   사람이 여는 길(그래프 화면, [다시 시작], 지금 정리)은 기다리지 않는다.
 * 호출 흐름: lifecycle startServer → createGraphStart → createReadRunner 가 조회마다 watch / startGraphSyncWorker(ready), maintenance → graphMayOpen → 서버가 답하기 시작하면 serving
 */

/** 첫 화면의 조회가 모두 답한 뒤 이만큼 조용하면 다 찬 것이다. */
const QUIET_MS = 1_000;
/** 서버가 답하기 시작한 뒤 아무 화면도 묻지 않으면 이만큼만 기다린다. */
const NOBODY_MS = 3_000;
/** 화면이 쉬지 않고 물어도 이보다 미루지 않는다. */
const LATEST_MS = 10_000;

export interface GraphStart {
  /** 저절로 열어도 되는 때에 true, 그 전에 서버가 멈추면 false. */
  ready: Promise<boolean>;
  /** 서버가 답하기 시작했다. 기다리는 시간은 여기서부터 센다 — 켜는 데 오래 걸려도 화면이 물을 틈이 남게. */
  serving(): void;
  /** 화면의 조회 하나. */
  watch(reading: Promise<unknown>): void;
  stop(): void;
}

export function createGraphStart({ quietMs = QUIET_MS, nobodyMs = NOBODY_MS, latestMs = LATEST_MS } = {}): GraphStart {
  const { promise: ready, resolve } = Promise.withResolvers<boolean>();
  let reading = 0;
  let over = false;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let latest: ReturnType<typeof setTimeout> | undefined;

  function end(may: boolean): void {
    over = true;
    clearTimeout(quiet);
    clearTimeout(latest);
    resolve(may);
  }
  function open(): void {
    end(true);
  }
  return {
    ready,
    serving() {
      if (over) return;
      quiet = setTimeout(open, nobodyMs);
      latest = setTimeout(open, latestMs);
    },
    watch(one) {
      if (over) return;
      clearTimeout(quiet);
      reading += 1;
      void one.catch(() => {}).then(() => {
        reading -= 1;
        if (!over && reading === 0) quiet = setTimeout(open, quietMs);
      });
    },
    stop: () => end(false),
  };
}

let current: GraphStart | null = null;
export function setGraphStart(next: GraphStart | null): void {
  current = next;
}
/** 저절로 여는 일이 기다리는 곳. false 면 열지 않는다. 서버가 켜는 중이 아니면(테스트) 기다리지 않는다. */
export const graphMayOpen = (): Promise<boolean> => current?.ready ?? Promise.resolve(true);
