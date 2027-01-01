/**
 * now.ts — 「지금」 화면과 서버가 함께 쓰는 조회의 모양.
 *   GET /api/now?since=<마지막으로 본 때, ms>  → NowResponse
 *   GET /api/now/left                          → NowLeftResponse
 *   POST /api/now/away { key, kind, at }        → 치우기. at 은 화면이 본 줄의 at 그대로. 그 뒤에 새 기록이 생기면 다시 나온다
 *   DELETE /api/now/away?key=&kind=            → 되돌리기
 *
 * 시각은 모두 ms. 서버는 문장을 만들지 않는다 — 까닭은 종류로 주고 화면이 말로 바꾼다. 기록에 없는 값은 null.
 * 가리기를 켜면 화면이 숨길 글: name, project, folder, ask, text, word, tries, questions, answer, doing, items. project 는 projectAliasNo 로 만든 가린 이름으로 바꾼다.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

interface NowPlace {
  /** 치우기의 열쇠. 같은 대화의 같은 종류면 늘 같다. */
  key: string;
  sessionId: string;
  /** 대화 이름 — 내가 처음 한 말. 사람이 한 말이 없으면 null. */
  name: string | null;
  project: string;
  /** 가린 이름(프로젝트 n)에 쓰는 번호. 없으면 null. */
  projectAliasNo: number | null;
  at: number;
}

export interface NowWaiting extends NowPlace {
  /** permission: 허락 창, question: 고르는 창, stuck: 같은 도구가 이어 실패한 뒤 나아가지 못함 */
  kind: 'permission' | 'question' | 'stuck';
  turnId: string | null;
  /** 대화 창을 연 폴더의 이름(경로 아님). 모르면 null 이고 그때는 project 를 쓴다 — project 는 워크트리와 별칭을 합친 이름이다. */
  folder: string | null;
  /** 내가 마지막으로 한 부탁. */
  ask: string | null;
  tool: string | null;
  /** permission: 하려는 일(명령이면 명령 그대로), question: 첫 물음, stuck: 마지막 오류 한 줄(오류 글이 없으면 null). */
  text: string | null;
  /** stuck 에서 아는 까닭. 모르면 null 이고 그때는 text 를 쓴다. word 는 못 찾은 파일 이름이나 없는 항목의 이름. */
  cause: { kind: 'missing-path' | 'no-glob-match' | 'unexpected-data'; word: string | null } | null;
  /** stuck 에서 해 본 일, 앞선 것부터. 나머지는 빈다. */
  tries: string[];
  /** question 에서 물은 것 모두와 고를 답. 나머지는 빈다. */
  questions: Array<{ text: string; choices: string[] }>;
  /** stuck 에서 실패한 채 답을 마치고 섰으면 true. 없으면 다른 길을 찾는 중일 수 있어 멈췄다고 말하지 않는다. */
  stopped?: true;
  /** stuck 에서 이어진 실패 수. 나머지는 1. */
  count: number;
}

export interface NowFinished extends NowPlace {
  turnId: string | null;
  /** 마지막 답의 첫 문장. */
  answer: string | null;
  /** 그사이 고친 파일 수. */
  files: number;
}

export interface NowRunning extends Omit<NowPlace, 'key'> {
  /** 지금 다루는 파일이나 명령. 입력만 받았으면 null. */
  doing: string | null;
}

export interface NowResponse {
  asOf: number;
  /** 급한 차례 — 허락, 물음, 막힘. 같은 종류는 오래된 것부터. */
  waiting: NowWaiting[];
  /**
   * 그사이 답을 마치고 5분이 지나도 조용한 대화. 내가 말을 건 것만 새것부터 다섯 줄, more 는 그 나머지, workers 는 워커의 수.
   * 5분이 안 된 것은 running 에도 없고 settling 에 있다.
   */
  finished: { rows: NowFinished[]; more: number; workers: number };
  running: NowRunning[];
  /** 답을 마친 지 5분이 안 된 대화의 sessionId. 아직 이어질 수 있어 줄로 보이지 않는다. */
  settling: string[];
}

/** at 은 todo 면 할 일이 마지막으로 바뀐 때, question 이면 물은 때다. 한 대화가 두 종류로 다 나올 수 있다. 새것부터. */
export interface NowLeft extends NowPlace {
  /** todo: 끝내지 않은 할 일이 있음, question: 하루 넘게 답하지 않은 허락이나 물음에서 멈춤 */
  kind: 'todo' | 'question';
  /** 남은 수와 모두. question 은 물음의 수. */
  left: number;
  total: number;
  /** 남은 할 일의 제목, 또는 물음의 글. 날짜를 기다리는 할 일은 남은 것이 모두 그럴 때만 넣는다. */
  items: string[];
  /** 남은 할 일이 모두 날짜를 기다리면 그 가운데 가장 이른 때. 그때가 지났거나 다른 할 일이 있으면 null. */
  until: number | null;
}

/**
 * 화면에 보일 대화의 상태. 서버의 한 함수(storage queries/now.ts shownStates)가 정하고 화면은 다시 정하지 않는다.
 * waiting: 입력 필요, stuck: 계속 실패, running: 작업 중, answered: 답을 마침, stopped: 일하던 도중에 기록이 끊김, ended: 창을 닫음
 */
export type TalkState = 'waiting' | 'stuck' | 'running' | 'answered' | 'stopped' | 'ended';

/** 치울 수 있는 줄의 종류. repeat 과 wall 은 「또」(again.ts)의 「이건 아님」이다. */
export type NowAwayKind = NowWaiting['kind'] | NowLeft['kind'] | 'finished' | 'repeat' | 'wall';

export interface NowLeftResponse {
  asOf: number;
  rows: NowLeft[];
}
