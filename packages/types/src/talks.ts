/**
 * talks.ts — 「대화」 목록과 상세. GET /api/talks?before=&limit=20, GET /api/talks?id=<대화> → TalksResponse
 *
 * 시각은 모두 ms. 서버는 문장을 만들지 않는다 — 상태는 종류로 주고 화면이 말로 바꾼다. 기록에 없는 값은 null.
 * 가리기를 켜면 화면이 숨길 글: name, lastAsk, project, folder, answer, rest, 그리고 waiting 안의 글(now.ts).
 *
 * 의존성: now.ts(웹 번들에도 들어간다).
 */
import type { NowWaiting } from './now';

export interface Talk {
  sessionId: string;
  /** 마지막으로 오간 때. */
  at: number;
  /** 대화 이름 — 내가 처음 한 말. */
  name: string | null;
  /** 내가 마지막으로 한 말. 이름이 다른 대화와 겹칠 때 이름으로 쓴다. */
  lastAsk: string | null;
  project: string;
  /** 이름을 가릴 때 프로젝트 대신 보일 번호. 아직 없으면 null. */
  projectAliasNo: number | null;
  /** 가리기를 켰을 때 이름 대신 보일 대화 번호. */
  aliasNo: number | null;
  /** 대화 창을 연 폴더의 이름(경로 아님). 모르면 null. */
  folder: string | null;
  /** running: 하는 중, answered: 답을 마침, 나머지는 나를 기다림(waiting 의 kind 와 같다). 일하던 도중에 끊겼으면 null. */
  state: 'running' | 'answered' | NowWaiting['kind'] | null;
  /** 나를 기다리는 까닭. /api/now 의 줄과 같고, 치운 것과 30분을 넘긴 것도 준다. */
  waiting: NowWaiting | null;
  /** 마지막 답의 첫 문장. */
  answer: string | null;
  /** 첫 문장 뒤의 글, 300자까지. */
  rest: string | null;
}

export interface TalksResponse {
  asOf: number;
  /** 지난 기록을 아직 담는 중인가. 그동안은 next 가 null 이어도 끝이 아니다. */
  filling: boolean;
  /** 내가 말을 건 대화, 새것부터. 답을 한 번도 받지 못하고 끝났거나 30분 넘게 조용한 대화는 읽을 것이 없어 뺀다. */
  rows: Talk[];
  /** 다음 쪽을 부를 before. 더 없으면 null. */
  next: string | null;
}
