/**
 * trim.ts — 「문서」의 보기 「다듬기」
 *   GET  /api/trim                                  → Trim
 *   POST /api/trim/excluded { key, on: boolean }    → 목록에서 제외하거나 되돌린다
 *
 * 날은 모두 이 컴퓨터 시각의 YYYY-MM-DD 이고 토큰은 어림이다. 모르는 값은 null 이고 0 으로 적지 않는다.
 * 서버는 문장을 만들지 않고, 사용자의 파일을 지우거나 고치지 않는다.
 * 후보, 다듬은 것, 작은 가지는 이름이 아니라 key 로 잇는다. 이름이 같은 문서가 둘일 수 있다.
 * 이름 가리기를 켜면 화면이 숨길 글: name, place, from, to, why 의 places, sentences, old_name.
 *
 * 의존성: 타입뿐(웹 번들에도 들어간다).
 */
import type { ContextBasis } from './context';

export type TrimKind = 'unused-doc' | 'repeated-rule' | 'unused-tool' | 'slow-hook' | 'long-talk' | 'idle-talk';

/** 후보가 된 까닭의 값. */
export interface TrimWhy {
  /** last_used: 30일보다 앞에서 마지막으로 사용된 날(1년까지). old_name: 그날 부른 이름이 지금과 다르면 그 이름. */
  'unused-doc': { talk_days: number; last_used: string | null; old_name: string | null };
  /** 두 자리와, 두 곳에 똑같이 있는 문장. count 는 그 문장의 수. */
  'repeated-rule': { places: [string, string]; sentences: string[]; count: number };
  /** talks: 최근 7일에 이 서버의 도구 설명이 실린 대화의 수. */
  'unused-tool': { last_used: string | null; talks: number };
  /** times: 최근 30일에 시간을 초과한 횟수. */
  'slow-hook': { times: number };
  /** full: 담을 수 있는 길이 가운데 지금 쓴 몫(0~1). basis: 그것을 나눈 값. */
  'long-talk': { full: number; basis: ContextBasis };
  /** days: 대기한 날 수. 하루가 안 되면 0. */
  'idle-talk': { days: number; memory_bytes: number | null };
}

/** 다듬으면 줄어드는 양. start: 대화를 시작할 때마다, request: 요청마다. */
export type TrimSaves = { tokens: number; per: 'start' | 'request' } | { memory_bytes: number } | { wait_ms: number };

interface TrimItemOf<K extends TrimKind> {
  /**
   * 앱을 다시 켜도 같다. 스킬, 에이전트, 명령은 종류:이름, 서버는 이름, 대화는 session_id, 훅과 겹친 문장과 규칙은 해시로 만든다.
   * 제외 목록에 저장되고 주소로 오가므로 명령이나 글은 넣지 않는다.
   */
  key: string;
  kind: K;
  name: string;
  /** 스킬, 에이전트, 명령일 때만. 이 번호로 문서의 상세를 연다. 규칙과 CLAUDE.md 는 번호가 없어 null. */
  doc: { id: number; kind: string } | null;
  /** 여러 자리에 있으면 하나만. 모든 자리에서 없어져야 다듬은 것이다. */
  place: string | null;
  excluded: boolean;
  /** 대화일 때만. 누르면 그 창을 연다. */
  session_id: string | null;
  why: TrimWhy[K];
  /** 재지 못하면 null. */
  saves: TrimSaves | null;
}

export type TrimItem = { [K in TrimKind]: TrimItemOf<K> }[TrimKind];

/** 사용되지 않았지만 후보에서 뺀 까닭. 둘 이상이면 아래 차례로 보아 먼저 맞는 하나에만 센다. */
export type TrimLeftOut = 'new' | 'by_hand' | 'few_talks' | 'named' | 'script_ran' | 'to_fix';

export interface TrimDone {
  key: string;
  kind: 'unused-doc' | 'repeated-rule' | 'unused-tool';
  name: string;
  /** 다듬은 날. */
  on: string;
  how: 'moved' | 'unloaded' | 'sentences_cut';
  /** 원래 자리. 끈 서버는 어디에서 연결했는지 모르면 null. */
  from: string | null;
  /** 옮긴 자리. 모르면 null 이고, 문서는 이때 되돌리기 요청을 내지 않는다. 끈 서버는 옮긴 자리가 없어 늘 null 이고 그래도 낸다. */
  to: string | null;
  /** 이것 하나가 차지하던 토큰과 지금 차지하는 토큰. 끈 서버는 요청마다의 것이다. */
  before: number | null;
  after: number | null;
  /** watching: 14일을 보는 중, quiet: 14일 동안 다시 찾지 않음, wanted: 다시 찾음. 겹친 문장은 찾을 이름이 없어 null. */
  state: 'watching' | 'quiet' | 'wanted' | null;
  /** 지난 날 수(0~14). state 가 null 이면 null. */
  quiet_days: number | null;
  /** state 가 wanted 일 때만. 처음 다시 찾은 날과 그런 대화의 수. */
  wanted_again: { on: string; talks: number } | null;
}

/** 나무의 작은 가지 하나. */
export interface TrimTwig {
  key: string;
  name: string;
  /** 1년 안에 사용된 날의 수. 반복되는 문제는 최근 30일에 나온 날의 수. 규칙은 읽히는 것이고 훅은 세지 않아 null. */
  days: number | null;
  /** 최근 30일에 사용된 날의 수. 반복되는 문제는 마지막으로 나온 뒤 지난 날(30에서 멈춘다). days 가 null 이면 null. */
  days_30: number | null;
  /** 반복되는 문제가 지금 「재발 없음」인가. 다른 가지는 늘 false. */
  bloomed: boolean;
  /** 후보이거나 다듬은 것이면 그 key. */
  item: string | null;
  /** 같은 문장이 셋 이상의 문서에 있으면 한 규칙이 여러 짝에 든다. item 말고 나머지 짝의 key. */
  also?: string[];
  done: string | null;
}

export interface TrimBranch {
  /** skill 에는 에이전트와 명령도, tool 에는 시간을 초과한 훅도 든다. */
  kind: 'rule' | 'skill' | 'tool' | 'problem';
  /** 먼저 그릴 차례: 다듬을 것과 다듬은 것, 그다음 최근에 사용된 것. */
  docs: TrimTwig[];
}

/** 지금 열려 있는 대화. 후보인 대화는 켜졌는지 몰라도 든다. 후보가 아닌 것은 normal, 길면서 대기도 하면 items 에서 앞에 오는 쪽이다. */
export interface TrimTalk {
  session_id: string;
  /** 모르면 null. */
  name: string | null;
  state: 'normal' | 'long' | 'idle';
}

export interface Trim {
  /** 기록이 시작된 날. */
  since: string;
  /** 기록이 30일이 안 됐으면 사용되지 않은 것을 가리기 시작하는 날. 됐으면 null. */
  unused_from: string | null;
  /** 문서를 아직 세는 중. 문서가 아닌 후보는 이때도 있다. 답의 바깥 칸은 status: 'stale', retry_after_ms 다. */
  waiting: boolean;
  /**
   * 문서에서 세지 못한 것. 문서가 아닌 후보는 이때도 있다.
   *   - unread: 읽지 못한 글이 있다. 사용되지 않은 문서는 가리지 않고(unused 와 left_out 이 null), 나머지는 읽은 것만 셌다. 스스로 다시 센다
   *   - failed: 몇 번 다시 세어도 끝내지 못했다. 스스로 다시 세지 않고, 다시 읽으면 그때 또 센다
   */
  gap: 'unread' | 'failed' | null;
  /** 대화를 시작할 때 읽는 양과, 문서와 도구의 수(규칙, 스킬, 도구 가지에서 지금 있는 것의 합이라 시간을 초과한 훅도 든다. 세는 중이면 null). before_tokens 는 다듬은 것 가운데 가장 먼저 한 것의 전날에 잰 값이고(그날 못 쟀으면 null), 줄어든 양을 더해 만들지 않는다. */
  start: { tokens: number | null; docs: number | null; before_tokens: number | null };
  /** 보일 차례대로 모두. */
  items: TrimItem[];
  /** 「목록」의 「최근 30일에 사용되지 않음」의 수. 세는 중이거나 기록이 30일이 안 됐으면 null. 막 옮긴 문서는 목록이 폴더를 맞출 때까지 그쪽에만 남아 그만큼 적다. */
  unused: number | null;
  /** items 와 excluded 의 unused-doc 에 total 을 더하면 unused 와 같다. unused 가 null 이면 null. */
  left_out: { total: number; by: Record<TrimLeftOut, number> } | null;
  excluded: TrimItem[];
  talks: TrimTalk[];
  /** 새것부터. */
  done: TrimDone[];
  /** done 이 줄인 토큰의 합. 잰 것이 하나도 없으면 null. */
  saved: number | null;
  /** 늘 네 갈래가 이 차례로 있다: 규칙, 스킬, 도구, 반복되는 문제. */
  branches: TrimBranch[];
}
