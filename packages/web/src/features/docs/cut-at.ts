/** features/docs/cut-at.ts — 접는 목록에서 먼저 보일 수. 남는 것이 하나면 [1개 더 보기] 대신 그것을 보인다. */
export const cutAt = (count: number, shown: number): number => (count <= shown + 1 ? count : shown);
