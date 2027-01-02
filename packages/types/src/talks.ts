/**
 * talks.ts — 「대화」 목록과 상세. GET /api/talks?project=&before=&limit=20, GET /api/talks?id=<대화> → TalksResponse
 *
 * 시각은 모두 ms. 서버는 문장을 만들지 않는다 — 상태는 종류로 주고 화면이 말로 바꾼다. 기록에 없는 값은 null.
 * 가리기를 켜면 화면이 숨길 글: name, lastAsk, tellingAsk, project, folder, answer, rest, 그리고 waiting 과 left 안의 글(now.ts).
 *
 * 의존성: now.ts(웹 번들에도 들어간다).
 */
import type { ContextBasis } from './context';
import type { NowLeft, NowWaiting, TalkState } from './now';

export interface Talk {
  sessionId: string;
  /** 마지막으로 오간 때. */
  at: number;
  /** 대화 이름 — 내가 처음 한 말. */
  name: string | null;
  /** 내가 마지막으로 한 말. 「그렇게 하자」여도 그대로다. */
  lastAsk: string | null;
  /** 이름이 다른 대화와 겹칠 때 이름으로 쓸 말 — 짧은 맞장구를 건너뛴 마지막 말. */
  tellingAsk: string | null;
  project: string;
  /** 이름을 가릴 때 프로젝트 대신 보일 번호. 아직 없으면 null. */
  projectAliasNo: number | null;
  /** 가리기를 켰을 때 이름 대신 보일 대화 번호. */
  aliasNo: number | null;
  /** 대화 창을 연 폴더의 이름(경로 아님). 모르면 null. */
  folder: string | null;
  state: TalkState;
  /** 일하는 중이거나 나를 기다린다 — 이어서 열면 같은 대화가 둘이 된다. 계속 실패해도 아직 일하고 있으면 true. */
  live: boolean;
  /** 나를 기다리는 까닭. /api/now 의 줄과 같다 — 물음은 하루까지이고 치운 것은 없다. */
  waiting: NowWaiting | null;
  /** 돌지 않는 대화에 남은 할 일. /api/now/left 의 todo 줄과 같다. 남은 것이 없거나 「지금」에서 치웠으면 null. */
  left: NowLeft | null;
  /** 지금 컨텍스트가 찬 몫(0~1). 모르면 null. */
  full: number | null;
  /** full 을 나눈 값. */
  basis: ContextBasis | null;
  /** 마지막 답의 첫 문장. 마지막 말 뒤에 한 일이 더 있으면 일하는 도중의 말이라 null. */
  answer: string | null;
  /** 첫 문장 뒤의 글, 300자까지. */
  rest: string | null;
}

/** open: 이어 간 대화와 하루 안의 것, once: 한 번 묻고 하루가 지난 것, given: 다른 Claude 에게 맡긴 것. */
export type TalkGroup = 'open' | 'once' | 'given';

/** 대화 목록의 정렬. recent 는 최근 순, full 은 컨텍스트가 많이 찬 순(모르는 대화는 맨 뒤). */
export type TalkSort = 'recent' | 'full';

/** GET /api/talks/folds?project= — 접어 둔 묶음마다 대화의 수. */
export type TalkFolds = Record<Exclude<TalkGroup, 'open'>, number>;

export interface TalksResponse {
  asOf: number;
  /** 지난 기록을 아직 담는 중인가. 그동안은 next 가 null 이어도 끝이 아니다. */
  filling: boolean;
  /** 내가 말을 건 대화, 새것부터(정렬을 고르면 그 차례). 답을 한 번도 받지 못하고 끝났거나 30분 넘게 조용한 대화는 읽을 것이 없어 뺀다(답을 기다리는 물음이 있으면 준다). */
  rows: Talk[];
  /** 다음 쪽을 부를 before. 더 없으면 null. */
  next: string | null;
}
