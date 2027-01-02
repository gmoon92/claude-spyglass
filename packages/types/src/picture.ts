/**
 * picture.ts — 그림이 읽는 값의 모양. 테마는 받은 것을 그리기만 하고 셈하지 않는다.
 *   GET /api/picture/day?range=day[&project=]         → DayHours (지난 24시간, 시각마다)
 *   GET /api/picture/day?range=week|month[&project=]  → DayDays (날마다)
 *   GET /api/picture/asks?from=&to=[&project=][&talk=][&who=mine|workers]  → DayAsks (방울과 그 목록)
 *   GET /api/picture/ask?id=                          → AskWhy (부탁 하나를 폈을 때만 읽는다)
 *   GET /api/picture/talk?id=                         → TalkShape
 *   GET /api/picture/talk-mini?ids=a,b                → TalkMinis (100개까지)
 *   GET /api/picture/docs                             → DocDays (30일)
 *   7일 한도는 주소가 따로 없다. /api/usage/limits 의 답을 weekLimitOf 로 바꾼다(상태 줄이 준 값은 그 답에만 있다).
 *
 * 쓴 양(weight)은 비용 무게다(storage domain/usage-weight.ts). 시각은 ms, 날은 그 지역의 'YYYY-MM-DD'. 기록에 없는 값은 null 이고 0 이 아니다.
 * 서버는 문장을 만들지 않는다. 가리기를 켜면 화면이 숨길 글: names, projects, text, ask, project, name.
 *
 * 의존성: weather.ts(막힌 묶음의 모양), again.ts(문제의 이름). 웹 번들에도 들어간다.
 */
import type { AgainRow } from './again';
import type { ContextWhy } from './context';
import type { StuckRun } from './weather';

/** 곧은 눈금. max 는 꼭대기이고 ticks 는 그 아래 눈금 둘(작은 것, 큰 것). */
export interface PictureScale {
  max: number;
  ticks: [number, number];
}

/** 대화에 서는 표시. */
export interface TalkMark {
  /** waiting: 나를 기다림, running: 도는 중, stuck: 거듭 막힘 */
  kind: 'waiting' | 'running' | 'stuck';
  at: number;
  talkId: string;
  /** waiting 은 묻는 것, running 은 하는 일, stuck 은 마지막 오류 한 줄. */
  text: string | null;
  /** 누르면 갈 요청. waiting 은 물은 요청, stuck 은 처음 막힌 요청이다. 모르면 null 이고, 도는 것과 옛 서버에는 없다. */
  turnId?: string | null;
}

/** 반복되던 문제가 「최근 14일 재발 없음」이 된 날. 하루 그림에만 온다. 이름을 만드는 법은 again.ts 의 AgainRow 와 같다. */
export interface ClearMark extends Pick<AgainRow, 'id' | 'name' | 'tool' | 'explain'> {
  kind: 'clear';
  /** 그날 0시. */
  at: number;
  /** AgainRow.kind 와 같다. said 의 이름은 내가 한 말이라 가린다. */
  problem: AgainRow['kind'];
}

export type PictureMark = TalkMark | ClearMark;

/** day 와 talk 의 값에 늘 함께 온다. */
export interface PictureFrame {
  /** 그릴 것이 없으면 null. */
  scale: PictureScale | null;
  /** 평소 하루에 쓴 양. 한 주와 30일에만 있고, 쓴 날이 7일이 안 되면 null. */
  typical: number | null;
  /** 없으면 빈 목록. */
  marks: PictureMark[];
}

/** 기둥의 층이 되는 대화. */
export interface DayTalks {
  /** 이 기간에 많이 쓴 대화, 많은 것부터 다섯까지. */
  talks: string[];
  /** 대화 이름 — 내가 처음 한 말. 사람이 한 말이 없으면 null. 많이 쓴 대화와 그림에 표시가 선 대화의 것이다. */
  names: Record<string, string | null>;
  /** 대화의 프로젝트. 모르면 null. */
  projects: Record<string, string | null>;
  /** 이름을 가렸을 때 「세션 3」, 「프로젝트 2」로 보일 번호. 둘 다 대화의 것이고, 모르면 null. */
  alias_no: Record<string, number | null>;
  project_alias_no: Record<string, number | null>;
  /** 대화가 시작한 때. 앞 글이 같은 이름을 가른다. 이름이 있는 대화의 것이고, 모르면 null. 옛 서버에는 없다. */
  started?: Record<string, number | null>;
}

/** 기둥 하나. talks 의 id 를 열쇠로 그 대화가 쓴 양을 담는다. 그때 안 쓴 대화는 열쇠가 없다. */
export interface DayHour {
  [talkId: string]: number;
  hour_ts: number;
  /** 다섯 대화 밖의 모두. */
  rest: number;
}

/** 이 기간에 쓴 것의 합. 하루는 그림(지난 24시간)과 달리 자정부터다. */
export interface DayUsed {
  from: number;
  /** 내가 한 부탁의 수. 맡긴 대화가 받은 것과 저절로 들어온 말은 세지 않는다. 기록하지 않은 날이 끼어 있으면 null. */
  asks: number | null;
  /** 무게를 달기 전의 토큰. cache_write 는 저장한 글, cache_read 는 다시 읽은 글이다. */
  tokens: { input: number; cache_write: number; cache_read: number; output: number };
}

export interface DayHours extends PictureFrame, DayTalks {
  range: 'day';
  used: DayUsed;
  from: number;
  to: number;
  /** 쓴 시각만 있다. 앞선 것부터. */
  hours: DayHour[];
  /** 그림을 움직이는 값. 옛 서버에는 없다. */
  alive?: DayAlive;
}

/** 지금 무엇이 움직이고, 이 24시간에 무엇이 끝나고 막혔나. 날씨로 바꾸는 것은 weather.ts 다. */
export interface DayAlive {
  /** 지금 도는 대화. rate(0~1)는 지난 5분에 쓴 양을 평소와 견준 것이다. 3분의 1이 평소이고, 평소의 세 배부터 1이다. */
  live: {
    talkId: string;
    rate: number;
    /** 평소의 몇 배인가. 평소를 모르면 null. */
    times: number | null;
  }[];
  /** 내 부탁의 답이 끝난 때, 앞선 것부터. 멈춘 것, 아직 도는 것, 맡긴 대화의 것은 없다. */
  done: {
    talkId: string;
    at: number;
    /** 누르면 갈 요청. 모르면 null. */
    turnId: string | null;
    /** 편집 도구로 만들거나 고친 파일의 수. 명령으로 바꾼 것은 모르므로 0 은 「남긴 것 없음」이 아니다. */
    files: number;
  }[];
  /** 이어 막힌 묶음, 첫 막힘이 앞선 것부터. */
  stuck: StuckRun[];
}

/** DayHour 와 같은 층에 그날의 합을 더한 것. */
export interface DayDay {
  [talkId: string]: number;
  day_start: number;
  weight: number;
  rest: number;
  sessions: number;
}

export interface DayDays extends PictureFrame, DayTalks {
  range: 'week' | 'month';
  used: DayUsed;
  /** 앞선 날부터 오늘까지. 안 쓴 날도 0 으로 있다. */
  days: DayDay[];
}

export type DayPicture = DayHours | DayDays;

/** DayHour 와 같은 층을 5분씩. */
export interface RewindStep {
  [talkId: string]: number;
  at: number;
  rest: number;
}

export interface RewindAsk {
  talkId: string;
  turnId: string | null;
  at: number;
  /** 내가 친 말의 앞부분. 읽지 못하면 null. */
  text: string | null;
}

/** 하루 되감기. 화면은 day 를 steps 로 잘라 그 시각의 그림을 만든다. */
export interface DayRewind {
  step_ms: number;
  /** 어제 자정. steps 와 asks 는 여기부터다. */
  from: number;
  /** 쓴 것이 있는 5분만. 앞선 것부터. */
  steps: RewindStep[];
  /** 자정부터 그때까지 평소 쓴 양, step_ms 마다 하나씩(0시부터 24시까지 289개). 보는 날의 앞 14일로 세므로 날마다 다르다. 쓴 날이 이레가 안 되면 null. */
  usual: Record<'yesterday' | 'today', number[] | null>;
  /** 내가 한 부탁. 앞선 것부터. */
  asks: RewindAsk[];
}

/** 받은 때의 그림을 함께 준다. 그사이 온 기록으로 층의 대화가 바뀌어도 되감은 그림은 그대로다. */
export interface DayRewindAnswer extends DayRewind { day: DayHours }

/** 한 칸. 차례가 160을 넘는 대화는 이어진 차례를 한 칸에 묶는다. 30분 넘게 쉰 곳은 늘 칸의 앞이다(쉰 곳이 칸보다 많으면 길게 쉰 곳부터). */
export interface TalkCell {
  at: number;
  /** 이 칸의 첫 차례. */
  turnId: string;
  turns: number;
  /** 그중 내가 친 말. */
  human: number;
  /** 에이전트가 쓴 것도 든다. */
  weight: number;
  /** 가장 많이 쓴 모델. 호출이 없었으면 null. */
  model: string | null;
  /** 가장 찼을 때의 토큰. 찬 정도는 peak / window_max 다. 모르면 셋 다 null. */
  peak: number | null;
  window_max: number | null;
  window_why: ContextWhy | null;
  tools: Record<string, number>;
  /** 편집 도구로 고친 횟수. */
  edits: number;
  failed: number;
  /** 끝난 압축의 수. */
  compacted: number;
  /** 이 칸 앞에 쉰 시간(분). 30분이 안 되면 0. */
  rest_before_min: number;
}

export interface TalkOneTurn {
  turnId: string;
  turn_index: number;
  started_at: number;
  origin: 'human' | 'auto';
  weight: number;
  context_tokens: number | null;
  window_max: number | null;
  window_why: ContextWhy | null;
  /** 쓴 도구, 쓴 차례대로. 같은 것도 쓴 만큼 있다. */
  tools: string[];
  duration_ms: number | null;
}

/** 끝난 압축 하나. 앞뒤를 모르면 null. */
export interface TalkCompaction {
  at: number;
  trigger: 'auto' | 'manual' | null;
  pre_tokens: number | null;
  post_tokens: number | null;
}

export interface TalkShape extends PictureFrame {
  talkId: string;
  /** 그림의 오른쪽 끝이 지금인가. Talk.live 와 같다. 아니면 마지막으로 오간 때다. */
  live: boolean;
  /** 처음부터 지금까지, 많아야 160칸. 더하면 이 대화의 쓴 양이다. */
  cells: TalkCell[];
  /** 마지막 차례 50개까지의 id, 앞선 것부터. 칸에 묶인 차례도 든다. 새 차례가 몇 개 왔는지 센다. */
  tail: string[];
  /** 앞선 것부터. 칸의 compacted 를 더한 것과 수가 같다. */
  compactions: TalkCompaction[];
  /** 물 대신 한 차례를 당겨 그릴 대화면 그 차례(가장 많이 쓴 것). 차례가 하나뿐이거나 20% 넘게 찬 적이 없는 대화다. 아니면 null. */
  one: TalkOneTurn | null;
}

/** 목록의 한 줄에 넣을 작은 그림의 칸. Claude 를 부른 때마다 하나이고, 24번을 넘으면 이어진 것을 묶는다. */
export interface TalkMiniCell {
  at: number;
  calls: number;
  /** 에이전트가 쓴 것도 든다. */
  weight: number;
}

export interface TalkMini {
  /** 쓴 양의 기록이 없으면 null 이고, cells 는 마지막으로 오간 때의 빈 칸 하나다. */
  scale: PictureScale | null;
  cells: TalkMiniCell[];
  /** 대화 모두에서 쓴 도구와 횟수. 막힌 것은 안 든다. */
  tools: Record<string, number>;
  /** 편집 도구로 고친 횟수. */
  edits: number;
  failed: number;
}

export interface TalkMinis {
  /** 모르는 대화는 열쇠가 없다. */
  talks: Record<string, TalkMini>;
}

export interface DocDay {
  date: string;
  calls: number;
}

export interface DocRow {
  name: string;
  kind: 'skill' | 'agent' | 'command';
  /** 불린 날만 있다. */
  days: DocDay[];
  /** 내용이 바뀐 날. */
  edited: string[];
}

export interface DocDays {
  from: string;
  to: string;
  /** 불렸거나 고친 문서만. */
  docs: DocRow[];
}

/** 문서를 불렀거나 불렀어야 했던 부탁 하나. */
export interface DocAsk {
  sessionId: string;
  turnId: string;
  at: number;
  project: string | null;
  /** 부탁의 앞 120자. 비밀값은 가렸다. 원문이 지워졌으면 null. */
  text: string | null;
}

/** 문서를 쓴 요청. 여러 번 불렀어도 하나이고 at 은 처음 부른 때다. */
export interface DocCalledAsk extends DocAsk {
  /** 부를 때마다의 때, 이른 것부터. 갈라 실행된 스킬은 끝난 때다. */
  times: number[];
}

/** 문서 하나의 30일치 부탁. 새것부터. */
export interface DocAsks {
  /** 지금 설명. 없으면 null. */
  description: string | null;
  /** 부를 만했는데 안 부른 부탁. 수는 문서 목록의 안 불린 수와 같다. 규칙으로 셀 수 없는 문서면 빈 배열. */
  missed: DocAsk[];
  /** 부른 부탁. 요즘 것 200개까지. 어느 요청에서 불렀는지 모르는 것과 저절로 시작한 차례의 것은 없다. */
  called: DocCalledAsk[];
  /** 안 부른 부탁에 거듭 나오는데 지금 설명에 없는 말. */
  words: string[];
}

/** GET /api/docs-health/docs/:id/runs — 에이전트 문서 하나의 30일치 실행. 모델마다의 값을 더하면 전체와 같다. */
export interface DocRuns {
  runs: number;
  /** 모델을 실제 호출 기록에서 확인하지 못한 실행의 수. */
  guessed: number;
  weight: number;
  /** 많이 쓴 것부터. 모르는 모델이면 model 이 null. */
  models: Array<{ model: string | null; runs: number; weight: number }>;
}

/** 도구 하나를 쓴 요청. */
export interface ToolTurn {
  sessionId: string;
  /** 어느 요청이었는지 모르면 null. */
  turnId: string | null;
  /** 그 요청에서 마지막으로 쓴(실패한) 때. */
  at: number;
  /** 내가 친 말의 앞부분. 지워졌거나 모르면 null. */
  text: string | null;
  project: string | null;
  /** 그 요청에서 실패한 횟수. 실패한 요청의 목록에만 있다. */
  times?: number;
}

/** GET /api/tool-stats/error-counts — 도구(TalkTool.key)마다 최근 30일에 실패한 횟수. 모든 대화의 것이고, 실패가 없는 도구는 없다. */
export type ToolErrorCounts = Record<string, number>;

/** GET /api/tool-stats/errors?tool= — 최근 30일에 그 도구(TalkTool.key)가 실패한 횟수와 그 요청들. 모든 대화의 것이다. */
export interface ToolErrors {
  /** turns 가 잘리지 않았으면 그 times 를 모두 더한 것과 같다. */
  count: number;
  /** 새것부터 50개까지. */
  turns: ToolTurn[];
}

/** 대화를 열 때 읽힌 규칙 파일 하나. */
export interface LoadedFile {
  path: string;
  /** 이 파일이 읽힌 대화의 수. */
  sessions: number;
  /** 기간 안에서 처음 읽힌 때. */
  since: number;
  /** 요즘 대화 다섯까지, 새것부터. */
  recent: { sessionId: string; at: number }[];
  /** 마지막으로 실린 판의 크기. 실린 뒤에 파일이 바뀌었거나 아직 재지 않았으면 null. */
  bytes: number | null;
}

export interface DayAsk {
  /** 부탁 하나면 그 기록의 id, 대화로 묶었으면 null. */
  requestId: string | null;
  sessionId: string;
  turnId: string | null;
  /** 대화로 묶었으면 그 기간의 첫 부탁. */
  at: number;
  weight: number;
  calls: number;
  /** 가장 많이 쓴 모델. */
  model: string | null;
  /** 쓴 양 가운데 쌓인 대화를 다시 읽은 몫(0~1). */
  rereadShare: number;
  /** 다른 Claude 가 맡긴 일인가. */
  worker: boolean;
  /** 모르면 null. */
  project: string | null;
  /** 내가 친 말. 사람이 친 말이 아니거나 대화로 묶었으면 null. */
  ask: string | null;
  /** 대화 이름. */
  name: string | null;
  /** 이름을 가렸을 때 보일 번호(DayTalks 와 같다). */
  alias_no: number | null;
  project_alias_no: number | null;
}

/** 그 기간에 쓴 것이 있는 부탁의 수와 쓴 양. 알림처럼 자동으로 들어온 말도 부탁 하나다 — 내가 친 말의 수가 아니다. */
export interface AskSum {
  count: number;
  weight: number;
}

/** 그 기간에 쓴 것 모두를 가른 것. models 와 projects 는 많이 쓴 것부터이고, 더하면 저마다 weight 다. 이름을 모르는 것은 null 하나로 모은다. */
export interface AsksWhole {
  tokens: DayUsed['tokens'];
  models: { name: string | null; weight: number }[];
  projects: { name: string | null; alias_no: number | null; weight: number }[];
}

export interface DayAsks {
  /** 큰 부탁 200개로 쓴 양의 절반을 못 담으면 방울 하나가 대화다. talk 을 주면 늘 ask 다. */
  by: 'ask' | 'talk';
  /** 그 기간에 쓴 양 모두. mine + workers + unattached 이고, rows 의 합 + rest 와도 같다. who 를 주면 그쪽만이고 unattached 는 0 이다. */
  weight: number;
  mine: AskSum;
  workers: AskSum;
  /** 어느 부탁의 것인지 모르는 양. */
  unattached: number;
  /** 많이 쓴 것부터 200개까지. */
  rows: DayAsk[];
  /** rows 에 안 든 나머지 한 덩이. 어느 부탁의 것인지 모르는 양도 든다. count 는 rows 와 같은 것(부탁이나 대화)의 수다. */
  rest: AskSum;
  /** who 를 주면 null. */
  whole: AsksWhole | null;
}

/** 비싼 까닭 — 얼마나 찬 채로 시작했고 무엇을 많이 했나. */
export interface AskWhy {
  /** 이 부탁의 첫 호출 때 대화에 든 토큰. 모르면 null. */
  start_tokens: number | null;
  /** 많이 쓴 도구 셋까지, 많은 것부터. 맡긴 에이전트가 쓴 것도 든다. */
  did: { tool: string; count: number }[];
}

/** 7일 한도. */
export interface WeekLimit {
  /** 찬 %. 다시 찬 뒤 새 값이 아직 없으면 null. */
  used_percentage: number | null;
  /** 그 한 주가 지난 %. */
  elapsed_percentage: number | null;
  resets_at: number | null;
  /** 다시 찼고 새 값이 아직 없으면 그 시각. */
  refilled_at: number | null;
  observed_at: number | null;
  /** 오래된 값인가. 참이면 찬 %는 「적어도」다. */
  stale: boolean;
}

/** /api/usage/limits 의 답에서 읽는 칸. */
export interface WeekLimitSource {
  observed_at: number | null;
  stale: boolean;
  seven_day: { used_percentage: number; resets_at: number } | null;
  refilled_at: { seven_day: number | null } | null;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** 한도가 없는 계정이거나 아직 모르면 null — 자리를 뺀다. */
export function weekLimitOf(limits: WeekLimitSource, now: number): WeekLimit | null {
  const { seven_day: week, observed_at, stale } = limits;
  const refilled_at = limits.refilled_at?.seven_day ?? null;
  if (!week && refilled_at === null) return null;
  const elapsed = week ? Math.min(100, Math.max(0, (1 - (week.resets_at - now) / WEEK_MS) * 100)) : null;
  return { used_percentage: week?.used_percentage ?? null, elapsed_percentage: elapsed, resets_at: week?.resets_at ?? null, refilled_at, observed_at, stale };
}
