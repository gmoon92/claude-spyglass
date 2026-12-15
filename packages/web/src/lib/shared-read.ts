/** 같은 URL의 진행 중인 읽기만 공유한다. 마지막 구독자가 떠나면 네트워크 요청도 취소한다. */
export function sharedRead<T>(load: (url: string, signal: AbortSignal) => Promise<T | null>) {
  type Pending = { controller: AbortController; result: Promise<T | null>; readers: number };
  const pending = new Map<string, Pending>();
  return (url: string, signal?: AbortSignal): Promise<T | null> => {
    if (signal?.aborted) return Promise.resolve(null);
    let entry = pending.get(url);
    if (!entry) {
      const controller = new AbortController();
      const result = load(url, controller.signal).finally(() => {
        if (pending.get(url)?.controller === controller) pending.delete(url);
      });
      entry = { controller, result, readers: 0 };
      pending.set(url, entry);
    }
    const request = entry;
    request.readers++;
    return new Promise((resolve, reject) => {
      const cancel = (): void => {
        if (--request.readers === 0 && pending.get(url) === request) {
          pending.delete(url);
          request.controller.abort();
        }
        resolve(null);
      };
      signal?.addEventListener('abort', cancel, { once: true });
      request.result.then(resolve, reject).finally(() => signal?.removeEventListener('abort', cancel));
    });
  };
}
