/**
 * talk-files.ts — 대화가 만들고 고친 파일(K24). GET /api/talks/files·file-saved 의 답
 *
 * 편집 도구로 만들고 고친 것만 있다. 명령으로 만든 것은 기록에서 알 수 없다. 시각은 ms.
 * 가리기를 켜면 화면이 숨길 글: TalkFile 의 path·name.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

export interface TalkFile {
  path: string;
  /** 같은 이름이 둘이면 앞 폴더까지. */
  name: string;
  /** 이 대화가 처음 만들었나. 모르면 false. */
  made: boolean;
  /** 만든 것까지 센, 쓰고 고친 수. */
  changes: number;
  /** 마지막으로 고친 때와 그 차례. */
  at: number;
  turnId: string | null;
  /** unseen 은 들여다보면 맥이 허락을 묻는 폴더라 있는지 보지 않았다는 뜻이다. */
  state: 'here' | 'gone' | 'unseen';
}

/** 만든 것 먼저, 그 안에서 새것부터. 지금 없는 것은 묶음의 끝에 선다. */
export interface TalkFilesResponse {
  rows: TalkFile[];
  /** 임시 폴더에 있어 rows 에서 뺀 파일의 수. */
  temp: number;
}

/** 지금 그 파일의 형편만 말한다. 누가 커밋했는지는 모른다. null 은 알 수 없음. */
export interface TalkFileSavedResponse { committed: boolean | null }
