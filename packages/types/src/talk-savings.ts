/**
 * talk-savings.ts — 줄일 수 있는 사용량(K26). GET /api/talks/savings?id= 의 답
 *
 * weight 는 앱의 사용량 무게이고 tokens 는 원래 토큰 수다. 글은 서버가 비밀번호와 키를 가려서 보낸다.
 * 호출 흐름: storage queries/talk-savings.ts → server routes/talk-savings.ts → web components/panels/savings
 */

export type SavingCause = 'reread' | 'output' | 'cache';
/** 캐시가 끊긴 까닭. 기록으로 증명되지 않으면 unknown. */
export type CacheBreak = 'idle' | 'model' | 'setup' | 'unknown';

export interface SavingItem {
  /** 그 토큰이 들어온 호출의 시각. */
  at: number;
  turnId: string | null;
  model: string | null;
  tokens: number;
  weight: number;
  /** 들어온 뒤 압축되기 전까지 다시 읽힌 횟수. 끊긴 캐시는 0. */
  carried: number;
  /** reread: 파일 경로. output: 명령 원문. */
  text: string | null;
  /** reread: 읽은 줄(처음, 끝)과 앞서 읽은 때. */
  lines?: [number, number];
  before_at?: number;
  /** cache */
  why?: CacheBreak;
  /** cache: 앞 호출과의 사이(분). */
  rest_min?: number;
  model_before?: string | null;
}

export interface SavingPart {
  cause: SavingCause;
  weight: number;
  tokens: number;
  /** 그 몫이 캐시에서 읽히고 캐시에 쓰인 원래 토큰 수. */
  read: number;
  written: number;
  times: number;
  /** 큰 것부터 SAVING_ITEMS_MAX 개까지. */
  items: SavingItem[];
}

/** 이어진 요청 몇 개의 사용량과 그 가운데 줄일 수 있는 몫. 들어온 요청이 아니라 실제로 쓰인 요청에 나눈다. */
export interface SavingCell extends Record<SavingCause, number> {
  at: number;
  turnId: string;
  /** 몇 번째 요청부터 몇 개. */
  nth: number;
  turns: number;
  weight: number;
}

export interface TalkSavings {
  talkId: string;
  /** 이 대화의 사용량. */
  total: number;
  /** 세 까닭의 합. total 을 넘지 않는다. */
  weight: number;
  /** 큰 까닭부터. 찾지 못한 까닭은 없다. */
  parts: SavingPart[];
  /** 앞선 것부터. parts 가 비면 비어 있다. */
  cells: SavingCell[];
  /** 가장 큰 칸의 사용량. */
  top: number;
  /** 원문이 지워져 살피지 못한 도구 결과의 수. */
  unread: number;
}
