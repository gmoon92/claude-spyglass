/**
 * tool-calls.ts — 요청 기록. GET /api/usage/tool-calls?from=&to=&limit=&failed=1[&tool=] → ToolCallsResponse
 *
 * 가리기를 켜면 화면이 숨길 글: detail.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

export interface ToolCall {
  id: string;
  sessionId: string;
  turnId: string | null;
  at: number;
  tool: string;
  /** 다룬 파일의 경로나 명령. 도구마다 다르다(server hook/tool-detail.ts). */
  detail: string | null;
  /** asking: 허락이나 답을 기다림 */
  state: 'failed' | 'asking' | 'running' | 'done';
}

export interface ToolCallsResponse {
  /** 그 기간의 호출 모두. tool 을 주면 이 답의 모든 값이 그 도구의 것이고, rows 는 실패만이다. */
  total: number;
  failed: number;
  lastFailed: ToolCall | null;
  /** 새것부터. 어떻게 끝났는지 모르는 호출은 빠진다. */
  rows: ToolCall[];
}
