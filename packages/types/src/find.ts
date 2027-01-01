/**
 * find.ts — 찾기 화면과 서버가 함께 쓰는 조회의 모양.
 *   GET /api/find?q=&project=&kind=&scope=all&before=&limit=50  → FindResponse
 *   GET /api/find/one?id=<줄의 id>                              → FoundOne
 *   GET /api/files/history?path=                                → FileHistoryResponse
 *
 * 시각은 모두 ms. 가리기를 켜면 화면이 숨길 글: name, project, text, path, ask, 그리고 FoundOne 의 모든 글. 그때는 글로 찾지도 않는다.
 *
 * 의존성: talks.ts(웹 번들에도 들어간다).
 */
import type { Talk } from './talks';

/** mine: 내가 친 말, answer: Claude 의 답, decision: 물음과 내가 고른 답, file: 편집 도구로 고친 파일 */
export const FIND_KINDS = ['mine', 'answer', 'decision', 'file'] as const;
export type FindKind = (typeof FIND_KINDS)[number];

export interface FindRow {
  kind: FindKind;
  /** 줄마다 다른 열쇠. */
  id: string;
  at: number;
  sessionId: string;
  turnId: string | null;
  /** 대화 이름 — 내가 처음 한 말. 사람이 한 말이 없으면 null. */
  name: string | null;
  project: string | null;
  /** 이름을 가릴 때 프로젝트 대신 보일 번호. 아직 없으면 null. */
  projectAliasNo: number | null;
  /** 찾은 자리 둘레의 글. file 은 경로다. */
  text: string;
  /** text 가 글의 일부인가. 전문은 그 턴에 있다. */
  cut: boolean;
  /** text 에서 첫 낱말이 있는 곳 [시작, 길이]. */
  mark: [number, number];
  /** file 의 경로. 나머지는 null. */
  path: string | null;
}

export interface FindResponse {
  /** 이때부터의 글을 찾았다. 찾을 글이 없으면 null. */
  from: number | null;
  /** 지난 기록을 아직 담는 중인가 — from 이 더 앞으로 간다. */
  filling: boolean;
  /** 찾는 말과 이름이 맞는 프로젝트 하나. 첫 쪽에만 있고, 없거나 이미 프로젝트 안에서 찾는 중이면 null. */
  project: string | null;
  /** 새것부터. file 은 파일마다 마지막으로 고친 때 한 줄이고, 이름이 찾는 말과 똑같은 파일은 첫 쪽 맨 위에 limit 과 따로 온다. */
  rows: FindRow[];
  /** 다음 쪽을 부를 before. 더 없으면 null. */
  next: string | null;
  /** 찾은 날마다의 줄 수, 새 날부터. 쪽과 상관없이 모두 센다. day 는 이 Mac 의 날짜(YYYY-MM-DD). */
  days: Array<{ day: string; n: number }>;
  /** 종류마다의 줄 수. 한 종류만 물어도 모두 센다. */
  kinds: Record<FindKind, number>;
}

/** 찾은 줄 하나의 앞뒤. 내 말과 답, 정한 것만 있다 — 파일은 FileHistoryResponse 를 본다. */
export interface FoundOne {
  /** 답이 나온 부탁, 또는 물음 앞에 내가 한 말. 내 말을 찾았으면 그 말. */
  ask: string | null;
  /** 내 말을 찾았으면 그 말의 마지막 답, 답을 찾았으면 그 답. 아직 없으면 null. */
  answer: {
    /** 첫 문장. 표나 코드뿐이면 null. */
    first: string | null;
    /** 첫 문장 뒤의 글, 300자까지. */
    rest: string | null;
    /** 기록에 남은 답. */
    text: string;
    /** 답이 더 길어 앞부분만 남았는가. */
    cut: boolean;
  } | null;
  /** 내 말에 아직 답이 없고 그 뒤로 한 말도 없을 때 그 대화의 지금 상태. 나머지는 null. */
  state: Talk['state'] | null;
  /** 그다음에 내가 한 말. */
  nextAsk: string | null;
  /** 정한 것을 찾았을 때. 고르지 않았으면 chosen 이 null 이다. */
  decision: { question: string; chosen: string | null; /** 고르지 않은 보기. */ others: string[] } | null;
}

/** 한 턴에서 그 파일을 고친 것. */
export interface FileEdit {
  /** 그 턴에서 마지막으로 고친 때. */
  at: number;
  sessionId: string;
  turnId: string | null;
  /** 대화 이름 — 내가 처음 한 말. 사람이 한 말이 없으면 null. */
  name: string | null;
  /** 그 턴을 시작한 부탁. auto 면 그 대화에서 바로 앞에 내가 친 말. 기록에 없으면 null. */
  ask: string | null;
  /** me: 내가 친 말, auto: 내 대화가 알림 따위를 받고 스스로 이어 감, other: 워커가 맡은 일. 그 턴의 입력이 기록에 없으면 null. */
  askBy: 'me' | 'auto' | 'other' | null;
  /** 고친 횟수. */
  edits: number;
}

/** 편집 도구로 고친 것만 안다. 셸 명령으로 고친 것은 들지 않는다. */
export interface FileHistoryResponse {
  /** 이때부터의 고침을 찾았다. 찾을 기록이 없으면 null. */
  from: number | null;
  /** 지난 기록을 아직 담는 중인가. */
  filling: boolean;
  /** 새것부터. */
  rows: FileEdit[];
  /** 두 대화가 30분 안에 잇달아 고친 때, 새것부터. 번갈아 여러 번 고쳐도 이어진 동안은 하나다. */
  clashes: Array<{ at: number; sessionIds: [string, string]; turnIds: [string | null, string | null] }>;
  /** 고친 날의 수. */
  days: number;
}
