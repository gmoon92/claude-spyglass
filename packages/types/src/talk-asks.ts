/**
 * talk-asks.ts — 대화의 「자세히」. GET /api/talks/asks·did·steps·length·raw 의 답
 *
 * 시각은 모두 ms. 서버는 문장을 만들지 않는다 — 한 일은 종류로 주고 화면이 말로 바꾼다.
 * 가리기를 켜면 화면이 숨길 글: TalkAsk.text, TalkStep 의 name·text, answer, TalkRaw.text.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

/** 내가 한 부탁 하나. 자동으로 이어 간 턴의 일은 그 앞의 부탁에 든다. */
export interface TalkAsk {
  id: string;
  turnId: string | null;
  at: number;
  text: string;
}

/** GET /api/talks/asks?id= — 새것부터. 없으면 빈 목록(기록이 정리됐거나 내가 말한 적이 없다). */
export interface TalkAsksResponse { rows: TalkAsk[] }

/**
 * 그 부탁으로 한 일 가운데 가장 큰 것. 마지막 부탁은 대화의 지금 상태가 먼저다.
 * write: 파일을 통째로 씀(새 파일인지는 기록에 없다), use: 그 밖의 도구, answer: 답만 함, stopped: 답을 마치지 못하고 끊김.
 */
export type AskDid =
  | 'edit' | 'write' | 'agent' | 'run' | 'read' | 'use' | 'answer'
  | 'permission' | 'question' | 'stuck' | 'running' | 'stopped';

/** GET /api/talks/did?id= — 부탁의 id 마다. 아무 기록도 없는 부탁은 빠진다. */
export interface TalkDidResponse { did: Record<string, AskDid> }

export type TalkStep =
  /** name 은 파일의 이름(경로 아님)이나 스킬·에이전트·연결 도구의 이름. */
  | { kind: 'skill' | 'agent' | 'edit' | 'write' | 'use'; name: string }
  /** 읽은 파일은 한 줄로 묶는다. name 은 하나일 때만. */
  | { kind: 'read'; count: number; name: string | null }
  /** 명령의 첫 줄, 웹에서 찾은 말이나 주소, 나에게 물은 말, 허락을 기다리는 명령. */
  | { kind: 'run' | 'web' | 'question' | 'permission'; text: string }
  /** 되풀이해 실패했거나, 실패한 채 더 나아가지 못한 일. */
  | { kind: 'failed'; text: string; count: number };

/** GET /api/talks/steps?id=&turn= — turn 은 턴의 id 나 부탁의 id. 자동으로 이어 간 턴이면 그 앞의 부탁을 준다. */
export interface TalkStepsResponse {
  /** 펼칠 부탁의 id. */
  ask: string;
  /** 한 차례대로. */
  steps: TalkStep[];
  /** 싣지 않은 단계의 수. */
  more: number;
  /** 마지막 답의 첫 문장. */
  answer: string | null;
}

/** GET /api/talks/length?id= */
export interface TalkLengthResponse {
  /** 담을 수 있는 길이 가운데 지금 쓴 몫(0~1). 잰 적이 없거나, 막 줄여서 다시 재기 전이면 null. */
  share: number | null;
  /** 길다고 볼 만한가. */
  stage: 'warn' | 'critical' | null;
  /** 처음부터 지금까지의 길이(토큰), 여덟 칸까지. */
  bars: number[];
}

/** GET /api/talks/raw?id= — 마지막으로 보낸 글. 보관하지 않았으면 text 가 null. */
export interface TalkRawResponse {
  text: string | null;
  /** 길어서 끝부분만 줬다. */
  cut: boolean;
}
