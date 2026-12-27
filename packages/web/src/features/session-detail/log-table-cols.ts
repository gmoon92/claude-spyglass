/**
 * features/session-detail/log-table-cols.ts — 요청 표(흐름 탭·요청 탭·불러오는 중 행)의 열 너비
 *
 * 9컬럼 col 너비 SSoT — 원본 turn-views.js:1004-1009 와 byte 동치.
 * 빈 width 는 가변 컬럼(Message). col-resize 가 드래그 후 이 값을 덮어쓴다.
 */
export const LOG_TABLE_COLS: ReadonlyArray<string | null> = [
  '100px', // Time
  '88px', // Action
  '120px', // Target
  '130px', // Model
  null, // Message (가변)
  '48px', // in
  '48px', // out
  '52px', // Cache
  '90px', // Duration ("DURATION" uppercase 헤더가 잘리지 않는 최소폭)
];
