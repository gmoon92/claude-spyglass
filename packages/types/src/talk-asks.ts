/**
 * talk-asks.ts — 대화의 「자세히」. GET /api/talks/asks·did·steps·turn·length·raw 의 답
 *
 * 시각은 모두 ms. 서버는 문장을 만들지 않는다 — 한 일은 종류로 주고 화면이 말로 바꾼다.
 * 가리기를 켜면 화면이 숨길 글: TalkAsk.text, TalkStep 의 name·text, answer, TalkRaw.text, TalkTurn 의 asks·notices·error·answer·midway 와 단계의 name·error.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */
import type { ContextBasis, ContextWhy } from './context';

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
  /** 많아서 싣지 않은 앞쪽 단계의 수. */
  more: number;
  /** 마지막 답의 첫 문장. */
  answer: string | null;
}

/** 차례에서 한 일 하나. 부른 것마다 한 줄이다. */
export interface TalkTurnStep {
  id: string;
  at: number;
  /** use 는 나머지 도구이고 name 이 도구의 이름이다. */
  kind: 'read' | 'search' | 'edit' | 'write' | 'run' | 'skill' | 'agent' | 'question' | 'use';
  /** 파일의 이름(경로 아님), 명령의 설명이나 첫 줄, 찾은 말, 「물음 → 고른 답」. */
  name: string;
  ms: number | null;
  /** 막혔으면 받은 오류의 원문. */
  error: string | null;
  /** 막힌 것의 실마리. 막히지 않았거나 아는 것이 없으면 없다. */
  wall?: {
    /** 흔한 오류의 풀이를 찾는 열쇠. again.ts AgainRow.explain 과 같다. */
    explain: string | null;
    /** /api/again 의 같은 줄. 그 목록에 없으면 되풀이된 것이 아니다. 늘 나는 것(없는 파일, 한 번 쓴 스크립트)은 null. */
    again: string | null;
  };
}

/** 넣거나 받은 글 하나. */
export interface TalkStepPart {
  /** 도구가 쓰는 칸의 이름(command, file.content). 글만 받았으면 null. */
  name: string | null;
  text: string;
  /** 길어서 싣지 않은 뒤의 글자 수. */
  more: number;
}

/** GET /api/talks/step?id=&step=&at= — 한 일 하나에 넣은 것과 받은 것. 본문을 정리한 것은 둘 다 비어 있다. 비밀번호와 키는 서버가 가려 준다. */
export interface TalkStepBody { given: TalkStepPart[]; got: TalkStepPart[] }

/** 내가 한 말 하나. text 는 전문이고, 그림만 보냈으면 null. */
export interface TurnAsk { turnId: string; at: number; text: string | null }

/**
 * 묶음이 어떻게 끝났나. done: 일이 끝났다는 표시가 있다, failed: 오류로 끝났다, stopped: 내가 멈췄다,
 * next: 답하기 전에 내가 다음 요청을 보냈고 이어서 일했는지는 모른다. 끝났다는 표시가 아직 없거나 기록에 남지 않았으면 null.
 */
export type TurnEnd = 'done' | 'failed' | 'stopped' | 'next';

/**
 * GET /api/talks/turn?id=&turn= — 내가 한 말부터 그 답까지. 비밀번호와 키는 서버가 가려 준다.
 * 일하는 사이에 온 자동 알림과 내가 이어 보낸 말의 차례는 한 묶음이다. 그 가운데 어느 차례를 물어도 같은 묶음을 준다.
 */
export interface TalkTurn {
  /** 물어본 차례와 그것이 몇 번째인가(1부터). */
  turnId: string;
  place: number;
  /** 묶음의 첫 차례가 시작한 때. */
  at: number;
  /** 묶음의 첫 차례와 내 말이 든 마지막 차례가 몇 번째인가(1부터)와 이 대화의 차례 수. */
  index: number;
  to: number;
  turns: number;
  /** 묶음의 마지막 차례가 몇 번째인가. 내 말 뒤에 저절로 이어진 차례도 든다. */
  last: number;
  /** 앞뒤 묶음의 차례. */
  prev: string | null;
  next: string | null;
  /** auto 는 알림 따위로 저절로 이어진 차례다. */
  origin: 'human' | 'auto';
  /** 내가 한 말, 앞선 것부터. 저절로 이어졌으면 비었다. */
  asks: TurnAsk[];
  /** 내 말 뒤에 낀 자동 알림의 첫 줄, 앞선 것부터. */
  notices: Array<{ at: number; text: string }>;
  end: TurnEnd | null;
  /** 오류로 끝났을 때 그 오류. 기록에 없으면 null. */
  error: string | null;
  /** 마지막 답의 전문. */
  answer: string | null;
  /** 답이 없을 때, 일하는 도중에 마지막으로 한 말과 그때. 답이 있거나 한 말이 없으면 null. */
  midway: { at: number; text: string } | null;
  /** 앞선 것부터 200개까지. */
  steps: TalkTurnStep[];
  /** 200개 뒤의 수. */
  more: number;
  /** 쓴 양과 Claude 를 부른 횟수. 맡긴 에이전트의 것도 든다. */
  weight: number;
  calls: number;
  model: string | null;
  /** 가장 찼을 때의 토큰과 그것을 나눈 값. 모르면 셋 다 null. */
  peak: number | null;
  window_max: number | null;
  window_why: ContextWhy | null;
  /** 첫 말부터 마지막 일이 끝날 때까지. 끝난 일이 없으면 null. */
  ms: number | null;
}

/** 도구 한 종류. */
export interface TalkTool {
  /** 이 대화 안에서 이 도구를 가리키는 이름. tool-turns 의 tool 에 그대로 넣는다. */
  key: string;
  kind: TalkTurnStep['kind'];
  /** kind 가 use 일 때 그 도구의 이름. */
  name: string | null;
  /** 부른 횟수와 그 가운데 막힌 것. */
  calls: number;
  failed: number;
  /** 걸린 시간의 합. 걸린 시간을 모르는 종류(스킬, 맡긴 일, 물음)면 null. */
  ms: number | null;
  /** 이 도구를 쓴 차례가 몇 번째인가(1부터), 앞선 것부터. 패널의 수, 그림의 밝은 것, 거른 목록이 모두 이것을 센다. */
  turns: number[];
  /** 밖에서 연결한 도구(MCP)면 true. */
  linked?: true;
}

/** GET /api/talks/tools?id= — 무엇을 많이 했고 무엇이 오래 걸렸나. 맡긴 에이전트가 한 일은 들지 않는다. */
export interface TalkTools {
  /** 오래 걸린 것부터. */
  tools: TalkTool[];
  /** 가장 오래 걸린 하나. 잰 것이 없으면 null. */
  slowest: { turnId: string; kind: TalkTurnStep['kind']; name: string; ms: number } | null;
  /** 이 대화의 차례 수. */
  of: number;
}

/** 그 도구를 쓴 차례 하나. */
export interface TalkToolTurn {
  /** 몇 번째 차례인가(1부터). */
  place: number;
  turnId: string;
  at: number;
  /** 그 도구로 한 일의 이름, 앞선 것부터 셋까지. 같은 이름은 한 번이다. */
  did: Pick<TalkTurnStep, 'kind' | 'name'>[];
}

/** GET /api/talks/tool-turns?id=&tool=&from=&to= — from 번째부터 to 번째까지의 차례 가운데 그 도구를 쓴 것. tool 은 TalkTool.key 이고 여럿이면 하나라도 쓴 것이다. */
export interface TalkToolTurns { rows: TalkToolTurn[] }

/** 서브에이전트에게 맡긴 일 하나. 이어서 시킨 것은 한 일이다. */
export interface TalkSubagentRun {
  id: string;
  /** 맡길 때 Claude 가 적은 이름. 맡긴 호출을 모르면 null. */
  name: string | null;
  /** 에이전트의 이름. 모르면 null. */
  type: string | null;
  /** 맡긴 요청. 기록에서 확인하지 못했으면 null. */
  turnId: string | null;
  weight: number;
  /** 걸린 시간. 모르면 null. */
  ms: number | null;
  model: string | null;
  /** 모델을 실제 호출 기록에서 확인하지 못했으면 true. */
  guessed: boolean;
}

/** GET /api/talks/subagents?id= — 서브에이전트에게 맡긴 일. 많이 쓴 것부터. */
export interface TalkSubagents {
  /** runs 의 쓴 양을 더한 것. */
  used: number;
  /** 대화 전체가 쓴 양. 한살이의 칸을 더한 것과 같다. */
  of: number;
  runs: TalkSubagentRun[];
}

/** GET /api/talks/reads?id= — 이 대화에 실린 규칙 파일과 불린 스킬. 놓친 것은 /api/sessions/:id/misses 다. */
export interface TalkReads {
  /** 규칙 파일의 경로. 저절로 실린 것만이다. */
  rules: string[];
  /** 많이 불린 것부터. */
  skills: { name: string; calls: number }[];
}

/** GET /api/talks/length?id= */
export interface TalkLengthResponse {
  /** 담을 수 있는 길이 가운데 지금 쓴 몫(0~1). 잰 적이 없거나, 막 줄여서 다시 재기 전이면 null. */
  share: number | null;
  /** share 를 나눈 값. */
  basis: ContextBasis | null;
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
