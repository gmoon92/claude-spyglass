/**
 * again.ts — 「또」: 되풀이된 것. Claude 가 또 막힌 것(stuck)과 내가 또 한 말(said).
 *   GET    /api/again                          → AgainResponse (30일)
 *   GET    /api/again/one?id=                  → AgainOne (연 것 하나만 원본을 읽는다)
 *   POST   /api/again/copied { id, line }      → 복사한 것을 적어 둔다. line 은 넣을 줄, 부탁할 글을 복사했으면 null
 *   POST   /api/again/door   { id, doc, day }  → 「이 문서에 넣었음」과 「맞음」. 금이 그날에 선다. doc 은 문서의 경로
 *   DELETE /api/again/door?id=                 → 금을 되돌린다
 *   POST   /api/again/not-doc { id, doc }      → 「아님」. 그 문서가 또 바뀌기 전에는 다시 묻지 않는다
 *   GET    /api/again/docs?id=                 → AgainDocChoice[]. 금을 그을 수 있는 문서, 요즘 바뀐 것부터. doc 은 여기 있는 것만 받는다
 *   POST   /api/again/look                     → { changed }. 복사한 것이 문서에 들어갔는지 지금 본다(창이 앞으로 왔을 때)
 *   실시간 연결의 again_update                 → 금이나 물을 것이 바뀌었다. 목록을 다시 읽는다
 *   「이건 아님」은 /api/now/away 에 key = id, at = last 로 보낸다. kind 는 stuck 이면 wall, said 면 repeat 이다.
 *
 * AgainPath 는 그림이 받는 이름 그대로다. 칸은 하루이고 0 이 30일의 첫날, 29 가 오늘이다.
 * 시각은 ms, 날은 그 지역의 'YYYY-MM-DD'. 기록에 없는 값은 null 이다. 서버는 문장을 만들지 않는다.
 * 가리기를 켜면 화면이 숨길 글: name, line, text, did, worked, doc.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

/** 그림 하나가 읽는 값. */
export interface AgainPath {
  /** 같은 것이면 늘 같다. */
  id: string;
  kind: 'stuck' | 'said';
  /** 30칸. stuck 은 그날 막힌 대화의 수, said 는 그날 말한 번의 수. */
  hits: number[];
  /** 금 — 복사한 줄이 문서에 들어간 칸. 금이 없거나 30일보다 앞이면 null 이고, 앞의 것은 AgainRow.door_at 에 있다. */
  door: number | null;
  /** 이 칸까지 안 나오면 14일이 빈다. 금 뒤에 또 나오면 그날부터 다시 센다. 29 보다 크면 아직 안 온 날이다. 금이 없거나 그 칸이 30일보다 앞이면 null. */
  goal: number | null;
  /** 오늘 뒤에 그릴 칸의 수. 한 목록에서는 모두 같다. */
  ahead: 0 | 14;
  /** 같은 종류의 줄 가운데 가장 큰 칸. */
  top: number;
  /** 금 앞의 30일에 엿새 이상 나왔고, 금 뒤로 14일이 비었다. */
  stopped: boolean;
}

export interface AgainDoc { name: string; path: string }
export interface AgainDocChoice extends AgainDoc { /** 파일이 바뀐 때. */ changed: number }

/** 금이 선 까닭. */
export interface AgainDoor {
  /** copied: 복사한 줄을 문서에서 찾음, picked: 사람이 문서를 고름, confirmed: 물은 문서가 맞다고 함 */
  how: 'copied' | 'picked' | 'confirmed';
  day: string;
  /** false 면 들어간 날을 모르고, day 는 들어 있는 것을 확인한 날이다. */
  exact: boolean;
  doc: AgainDoc;
  /** 들어간 줄. copied 가 아니면 null. */
  line: string | null;
}

export interface AgainRow extends AgainPath {
  /**
   * stuck: 경로와 숫자를 지운 오류 한 줄, said: 비슷한 말 가운데 대표 하나 그대로.
   * 마지막으로 나온 지 30일이 지나 글을 지웠거나 열쇠가 없어 풀지 못하면 null 이고, 그때는 넣은 줄(door_at.line)이나 문서 이름을 쓴다.
   */
  name: string | null;
  /** 막힌 도구. said 는 null. */
  tool: string | null;
  /** stuck 에서 흔한 오류의 풀이를 찾는 열쇠. 풀이와 넣을 줄은 화면의 언어 파일에 있다. 풀이표에 없으면 null. */
  explain: string | null;
  /** 30일의 번, 서로 다른 대화, 나온 날의 수. 여러 날에 걸쳐 막힌 대화가 있으면 hits 의 합이 talks 보다 크다. */
  times: number;
  talks: number;
  days: number;
  /** 기록에 있는 처음과 마지막. 30일보다 앞일 수 있다. */
  first: number;
  last: number;
  /** 마지막으로 나온 뒤 안 나온 날의 수(오늘을 넣어 센다)와 그 뒤에 시작한 대화의 수. 금이 있으면 금과 마지막 가운데 늦은 것부터 센다. */
  clear: number;
  /** 금 앞의 30일에 엿새 이상 나왔나. 14일이 비면 멎었다고 할 수 있는 것은 이것뿐이고, 나머지는 안 나온 날만 적는다. 금이 없으면 false. */
  can_stop: boolean;
  clear_talks: number;
  /** 금 뒤에 다시 나온 횟수. hits 와 같은 30일 안에서 센다. 금이 없으면 0. */
  back: number;
  /** 마지막으로 복사한 것. line 이 null 이면 부탁할 글이다. 금이 없으면 아직 문서에서 못 찾은 것이다. */
  copied: { at: number; line: string | null } | null;
  /** 부탁할 글을 복사한 뒤 바뀐 문서 — 이것이 맞는지 하나씩 묻는다. 물을 것이 없으면 null. */
  maybe: { doc: AgainDoc; day: string } | null;
  door_at: AgainDoor | null;
}

export interface AgainResponse {
  asOf: number;
  /** 칸 0 과 칸 29 의 날. */
  from: string;
  to: string;
  /** 이날부터 기록이 있다. from 보다 늦으면 그 앞의 칸은 안 나온 날이 아니라 모르는 날이다. */
  recorded_from: string | null;
  /** 지난 기록을 아직 담는 중인가. 그동안은 수가 모자란다. */
  filling: boolean;
  /** 나온 날이 많은 것부터, 같으면 대화 수, 그다음 번 수. 멎은 것도 여기 있다. */
  rows: AgainRow[];
  /** 「이건 아님」으로 뺀 것. rows 에는 없다. */
  away: AgainRow[];
}

/** 나온 때 하나. */
export interface AgainHit {
  at: number;
  cell: number;
  sessionId: string;
  /** 대화의 이름 — 내가 처음 한 말. 사람이 한 말이 없으면 null. */
  name: string | null;
  /** 이름을 가렸을 때 「세션 3」으로 보일 번호. */
  alias_no: number | null;
  turnId: string | null;
  /** stuck: 오류 원문(앞 2,000자), said: 내가 한 말 그대로. 풀지 못하면 null. */
  text: string | null;
  /** 막힌 일. 명령이면 명령 그대로. said 는 null. */
  did: string | null;
  /** 그다음에 같은 에이전트가 같은 도구로 한 일. 30분 안에 없으면 null. said 는 null. */
  next: { at: number; did: string | null; failed: boolean } | null;
}

export interface AgainOne {
  row: AgainRow;
  /** 원본이 남아 있는 것만 새것부터 100개까지. 지워진 날은 row.hits 에 수만 있다. */
  hits: AgainHit[];
  /** stuck 에서 묶인 원문의 갈래, 많은 것부터. 까닭이 같아 합친 줄만 여럿이다. text 는 경로와 숫자를 지운 한 줄이고, 지웠으면 null. said 는 빈다. */
  kinds: Array<{ text: string | null; times: number }>;
  /** 부탁할 글에 넣을 것. 나온 수는 row 에 있다. 넣을 줄이 있는 것(said 와 까닭을 아는 막힘)과 원본이 남지 않은 것은 null. */
  ask: AgainAsk | null;
}

/** 비밀번호와 키를 가리고 자른 글이라 그대로 넣는다. */
export interface AgainAsk {
  /** 서로 다른 대화의 새것 셋까지. line 은 막힌 줄, did 는 그때 쓴 것에서 막힌 곳 둘레만. */
  cases: Array<{ day: string; line: string; did: string }>;
  /** 바로 다음에 통한 것 가운데 막힌 것과 비슷한 것만. n 은 몇째 것의 다음인가(1부터). 없으면 그 자리를 통째로 뺀다. */
  worked: Array<{ n: number; did: string }>;
  /** 상자의 울타리. 옮긴 글 안의 백틱보다 길다. 세 상자와 그것을 가리키는 말에 모두 이것을 쓴다. */
  fence: string;
}

/**
 * 부탁할 글의 첫 줄(막힌 까닭, 문서의 설명 고치기). 이 글을 붙여 넣은 것은 내가 또 한 말로 세지 않는다.
 * 네 말의 것을 모두 본다 — 앱의 말을 바꾼 사람이 전에 붙인 글도 있다. 말을 고치면 새 줄을 더하고 옛 줄도 남긴다 — 이미 붙여 넣은 글을 알아봐야 한다.
 */
export const AGAIN_ASK_OPENERS: readonly string[] = [
  '같은 데서 여러 번 막혔어. 까닭을 찾고, 다음부터 안 막히게 적어 둘 한 줄을 제안해 줘.',
  'The same thing has blocked you several times. Find out why, and suggest one line to write down so it does not happen again.',
  '同じところで何度も行き詰まっています。原因を調べて、次から行き詰まらないように書いておく一行を提案してください。',
  '你在同一个地方卡住了好几次。请找出原因，并建议一句可以写下来的话，避免以后再卡住。',
  '이 문서가 불려야 할 때 안 불렸어. 아래 부탁에서 불리도록 설명을 한두 문장으로 고쳐서 제안해 줘.',
  'This document was not used when it should have been. Suggest a one or two sentence description that would get it used for the requests below.',
  'この文書が必要なときに呼ばれませんでした。下の依頼で呼ばれるように、説明を一、二文に直して提案してください。',
  '这个文档在该用的时候没有被调用。请把说明改成一两句话并提出建议，让它在下面的请求中被调用。',
  '이 문서가 필요할 때 사용되지 않았어. 아래 요청에서 사용되도록 설명을 한두 문장으로 고쳐서 제안해 줘.',
  'このドキュメントが必要なときに使用されませんでした。下のリクエストで使用されるように、説明を一、二文に直して提案してください。',
  '这个文档在需要时没有被使用。请把说明改成一两句话并提出建议，让它在下面的请求中被使用。',
];
