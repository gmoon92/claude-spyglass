/**
 * code-history.ts — 코드 변경 이력(K25). 코드 한 줄을 쓴 대화를 찾는다.
 *   GET /api/code/line?q=<코드 한 줄>[&path=][&project=] → CodeLineResponse. path 가 있으면 그 파일의 고침과, 그 파일을 다룬 명령만
 *   GET /api/code/change?id=<CodeHit.id>&q=    → CodeChange (하나를 폈을 때만 읽는다)
 *   GET /api/code/file?path=                   → CodeFileResponse. 고친 기록이 있는 파일만. 아직 모으는 중이면 filling 이고 edits 가 빈다
 *   GET /api/code/commit?path=&q=              → CodeCommitResponse
 *
 * 그 줄이 **그대로** 있을 때만 말한다. 앞뒤의 빈칸만 떼고 글자 하나까지 같아야 한다.
 * 시각은 ms. 가리기를 켜면 화면이 숨길 글: name, project, path, did, 그리고 CodeChange 의 모든 글.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

/** 글자와 숫자가 이보다 적은 줄은 어디에나 있어 찾지 않는다. */
const TELLING = 8;

/** 견줄 줄. 들여쓰기는 옮기면서 바뀌므로 뺀다. */
export const codeLine = (line: string): string => line.trim();
export const isTellingLine = (line: string): boolean => (line.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= TELLING;

export interface CodeHit {
  /** 그 고침이나 명령의 id. */
  id: string;
  /** edit: 그 줄을 더한 고침, command: 그 줄이 들어 있는 명령. 명령은 바꾸기 전의 글로 들어 있을 수도 있어 썼다고 말하지 않는다. */
  kind: 'edit' | 'command';
  at: number;
  sessionId: string;
  turnId: string | null;
  /** 대화 이름 — 내가 처음 한 말. 사람이 한 말이 없으면 null. */
  name: string | null;
  project: string | null;
  projectAliasNo: number | null;
  /** 고친 파일. command 면 null. */
  path: string | null;
  /** 이때 새로 만든 파일인가. */
  made: boolean;
  /** 오류로 끝난 명령인가. 돌기 전에 막힌 것은 아예 없다. */
  failed: boolean;
  /** command 에 Claude 가 적은 설명. */
  did: string | null;
}

export interface CodeLineResponse {
  /** 이때부터의 기록에서 찾았다. 찾을 기록이 없으면 null. */
  from: number | null;
  /** 지난 기록을 아직 모으는 중인가. */
  filling: boolean;
  /** 너무 짧아 찾지 않았다. */
  short: boolean;
  /** 새것부터 50건까지. 임시 폴더의 파일은 뒤에 선다. */
  edits: CodeHit[];
  commands: CodeHit[];
  /** 50건을 넘으면 어림이다. */
  total: { edits: number; commands: number };
}

export interface CodeText {
  /** 더함, 뺌, 그대로. 명령은 모두 그대로다. */
  mark: '+' | '-' | ' ';
  text: string;
  /** 찾은 줄인가. */
  hit: boolean;
}

export interface CodeChange {
  /** 그 차례를 시작한 요청. askBy 가 auto 면 그 앞의 내 요청이다. 기록에 없으면 null. */
  ask: string | null;
  /** me: 내가 보냄, other: 다른 대화가 보냄, auto: 알림 같은 것이 저절로 시작함. 뒤의 둘은 「내 요청」이 아니다. */
  askBy: 'me' | 'other' | 'auto' | null;
  /** 고치기 바로 앞과 바로 뒤의 Claude 의 답. 같은 차례 안에서만. */
  said: { before: string | null; after: string | null };
  /** 찾은 줄 둘레. */
  diff: CodeText[];
  /** 둘레가 더 있다. */
  cut: boolean;
  model: string | null;
  /** 그 차례의 사용량. 단위는 앱의 사용량과 같다. 모르면 null. */
  weight: number | null;
  /** 그 차례가 걸린 시간. */
  ms: number | null;
}

export type CodeEdit = Pick<CodeHit, 'id' | 'at' | 'sessionId' | 'turnId' | 'name'>;

export interface CodeFileResponse {
  path: string;
  /** unseen 은 들여다보면 맥이 허락을 묻는 폴더, large 는 너무 크거나 글이 아닌 파일이다. here 가 아니면 lines 가 빈다. */
  state: 'here' | 'gone' | 'unseen' | 'large';
  /** 지금의 줄. hit 은 hits 의 자리이고, 기록이 없거나 짧은 줄이면 null. 고침이 있으면 마지막 고침, 없으면 그 줄이 든 마지막 명령이다. */
  lines: Array<{ text: string; hit: number | null }>;
  hits: CodeHit[];
  /** 이 파일을 고친 기록 모두, 새것부터. 지금은 남지 않은 줄을 쓴 것도 든다. */
  edits: CodeEdit[];
  from: number | null;
  filling: boolean;
}

/** 그 줄이 지금 들어 있는 커밋까지만 말한다. 어느 대화가 커밋했는지는 모른다. 알 수 없으면 null. */
export interface CodeCommitResponse { commit: { id: string; at: number; subject: string } | null }
