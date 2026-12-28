/**
 * lib/change-count.ts — 보던 값이 바뀐 횟수. 다시 읽는 신호(refreshKey)로 쓴다.
 *
 * 첫 값이 도착한 것은 바뀐 것이 아니다 — 화면을 열며 막 읽었는데 턴 수가 0 → n 이 됐다고 또 읽으면 한 번 열 때 두 번 묻는다.
 * 호출 흐름: SessionDetailContainer·SessionsLayout(턴 수)·HomeLayout(열린 세션 수) → useChangeCount → 데이터 훅의 refreshKey.
 */
import { useState } from 'react';

/**
 * @param scope 무엇의 값인가(세션 id, 기간). 바뀌면 다음 값을 첫 값으로 본다.
 * @param value 아직 모르면 undefined.
 */
export function useChangeCount(scope: string | null | undefined, value: number | string | undefined): number {
  const [seen, setSeen] = useState({ scope, value, count: 0 });
  if (seen.scope === scope && (value === undefined || value === seen.value)) return seen.count;
  const count = seen.scope === scope && seen.value !== undefined ? seen.count + 1 : seen.count;
  setSeen({ scope, value, count });
  return count;
}
