/**
 * iterate-rows — 많은 행을 하나씩 읽는다. 도중에 멈추거나 던져도 읽던 문장을 바로 버린다.
 *
 * 왜: Bun 1.4.0 까지는 도중에 멈춘 iterate() 를 바로 정리하지 않는다. 메모리를 거둬 갈 때까지 그 연결은 옛 시점의 기록만 보고,
 *   그 사이 같은 문장을 또 부르면 오류가 난다. 배포 파일을 만드는 Bun 이 로컬과 달라 로컬 시험으로는 드러나지 않았다.
 *   그래서 iterate() 는 여기서만 부른다(__tests__/iterate-rows.test.ts 가 지킨다).
 */

import type { Database, SQLQueryBindings } from 'bun:sqlite';

export function* iterateRows<T>(db: Database, sql: string, ...params: SQLQueryBindings[]): Generator<T, void, unknown> {
  // db.query 의 문장은 연결이 계속 들고 있어 버릴 수 없다 — 따로 만든다.
  const stmt = db.prepare(sql);
  try {
    yield* stmt.iterate(...params) as IterableIterator<T>;
  } finally {
    stmt.finalize();
  }
}
