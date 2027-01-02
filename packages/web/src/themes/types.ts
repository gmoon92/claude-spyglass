/**
 * themes/types.ts — 테마와 뼈대가 주고받는 모양. 테마는 그리기만 하고, 셈과 누르면 가는 일은 뼈대가 한다.
 *
 * 테마 하나는 폴더 하나다: themes/<이름>/tokens.css(다른 값만)와 pictures.js(그림 넷).
 * pictures.js 는 window.SpyTheme.<이름> 에 자기를 올린다. 시안과 제품이 같은 파일을 쓴다.
 * 서버가 준 것(@spyglass/types picture.ts)을 이 모양으로 바꾸는 곳은 components/picture/values.ts 하나다.
 */
import type { AgainPath, DayDay, DayHour, Season, Sky, TalkCell, TalkMiniCell, TalkOneTurn } from '@spyglass/types';
import type { Pace } from '../components/picture/pace';
import type { seatLabels } from '../components/picture/seats';

/** 꼭대기와 눈금 둘. 곧은 눈금이다. 그릴 것이 없으면 눈금이 없다. */
export interface ThemeScale {
  max: number;
  ticks: number[];
  /** 꼭대기 눈금의 수 앞에 적는 말(「한 시간에 쓴 양」). */
  word?: string;
  /** 쓴 양을 적는 법. */
  format: (value: number) => string;
}
export type ThemeMark =
  | { kind: 'waiting' | 'running' | 'stuck'; at: number; talkId: string; text: string; turnId?: string | null }
  /** 반복되던 문제가 14일째 안 나온 날. 대화의 것이 아니다. id 는 「또」의 번호이고 name 은 가리기를 거친 문제의 이름이다. */
  | { kind: 'clear'; at: number; id: string; name: string };

/** 막힌 때의 날씨. 막힌 시각 위에만 그린다. */
export interface ThemeSky extends Sky {
  talkId: string;
  /** 올렸을 때의 윗줄. */
  text: string;
  /** 무엇에서 막혔나. 아랫줄. */
  tool: string;
  /** 처음 막힌 요청. */
  turnId?: string | null;
}

/**
 * 그림을 움직이는 값(docs/development/5.8/themes.md). 지난 24시간의 그림에만 오고, 없으면 움직이지 않는다.
 * 끝난 부탁의 수는 hours[i].done 에, 그 가운데 파일을 남긴 것은 hours[i].made 에 { 대화 id: 수 } 로 온다.
 */
export interface ThemeAlive {
  /** 지금 도는 대화. rate 는 0~1 이고 3분의 1이 평소다. */
  live: { talkId: string; rate: number }[];
  sky: ThemeSky[];
  /** 한도가 가까운 정도(0~1). 모르면 null. */
  low: number | null;
  season: Season;
  /**
   * 방금 일어난 것. 꽃잎처럼 한 번만 보일 움직임은 여기 든 것에만 준다. 앞 값과 견주기만 하면 프로젝트를 바꾸거나 다른 화면에서 돌아왔을 때 지난 일이 방금처럼 보인다.
   * 파일을 남긴 요청은 { 대화 id, 그 칸의 hour_ts }, 「재발 없음」은 { 표시의 id, 표시의 at }.
   */
  just: { id: string; at: number }[];
}

/** 되감은 그림. 시각 줄은 now 로 서 있고 해와 달, 「지금」의 금만 until 로 간다. 그 뒤의 것은 뼈대가 이미 뺐다. */
export interface ThemeRewind {
  until: number;
  /** 그때까지 쓴 양. 그림 안에 수를 적는 테마가 쓴다. */
  used: number;
}

interface DayBase { now: number; talks: { id: string; name: string }[]; scale: ThemeScale; typical: number | null; marks: ThemeMark[] }

/** 목록의 작은 그림. */
export interface ThemeMini {
  id: string;
  /** 많아야 24칸. */
  cells: TalkMiniCell[];
  /** 마지막으로 쓴 시각(0~24). 15.5 는 15시 30분. */
  hour: number;
  /** 목록에서 가장 많이 쓴 대화를 1 로 본 쓴 양. */
  size: number;
  did: 'edit' | 'run' | 'read' | 'answer';
  /** 그 대화의 색 이름, 't1'~'t5'. 많이 쓴 다섯이 아니면 없다. */
  tint?: string;
}

export interface ThemeValues {
  /** hours 는 쓴 시각만 온다. */
  day: DayBase & (Partial<ThemeAlive> & Partial<ThemeRewind> & { view: 'day'; hours: DayHour[] } | { view: 'week' | 'month'; days: DayDay[] });
  /** ended: 오른쪽 끝이 지금이 아니라 마지막으로 오간 때다. */
  talk: { cells: TalkCell[]; one: TalkOneTurn | null; scale: ThemeScale; marks: ThemeMark[]; ended: boolean };
  talkMini: ThemeMini;
  path: AgainPath;
}
export type PictureKind = keyof ThemeValues;

/** 그림에서 고른 것. id 가 무엇인지는 components/picture/items.ts 의 표를 따른다. */
export interface Picked { kind: string; id: string | number }

/**
 * 테마가 답하는 「그 자리에 있는 것」. x, y 는 표를 띄울 자리. 나머지는 뼈대가 값에서 찾는다.
 * 하루 그림의 대화(talk)는 누른 시각의 hour_ts 를 at 으로 함께 준다. 누른 자리가 파일을 남긴 표시(꽃, 싹, 별)이면 그 수를 made 로 준다.
 */
export interface Hit extends Picked { x: number; y: number; at?: number; made?: number }

/** 그림의 왼쪽 위에서 잰 네모(px). */
export interface Box { left: number; top: number; right: number; bottom: number }

/** 오른쪽 위 모서리에서 잰 너비와 밑(px). 창의 너비가 바뀌어도 그대로다. */
export interface Corner { reach: number; bottom: number }

/** 그림 위에 얹힌 메뉴, 패널, 목록이 덮는 너비(px). 바탕은 끝까지 그리고, 값과 누를 곳은 안쪽에만 둔다. */
export interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
  /** 왼쪽 위에 놓인 글의 오른쪽 끝(px). 이 왼쪽에서는 그림이 top 보다 높이 오르지 않는다. */
  text?: number;
  /** 그 글의 글자가 실제로 닿은 오른쪽 끝(px). text 는 칸의 끝이라 더 넓다. */
  say?: number;
  /** 그림 위에 놓인 글과 단추가 실제로 차지한 네모. 기록이 없을 때는 가운데에 선 글이다. 달과 해는 이것을 피한다. 여백은 들지 않는다. */
  over?: Box;
  /** 오른쪽 위의 한도 줄. 그림의 오른쪽 끝에서 잰 글자의 너비와, 위에서 잰 글자의 밑(px). 해와 달은 이 너비 안에서 줄보다 아래에 선다. */
  corner?: Corner;
}

/** 그림 안에 적는 글. 고른 언어로 온다. */
export interface PictureText {
  now: string;
  today: string;
  yesterday: string;
  typical: string;
  first: string;
  last: string;
  /** 대화 그림의 물: 꽉 찬 자리와 찬 정도. */
  full: string;
  filled: string;
  /** 찬 정도를 수와 함께 적는 말. 그림이 {n} 에 수를 넣는다. */
  fill: string;
  /** 모델의 한도로 나눈 몫이면 그 이름(「모델 한도 100만 중」). 수만 따로 적는 그림은 이것을 곁에 적는다. */
  of?: string;
  /** 하루 그림의 가운데 수 위에 적는 말. */
  used: string;
  /** 날 그림의 기간(「7일」). */
  span?: string;
  hour: (at: number) => string;
  /** 분까지 적은 시각(「19:42」). */
  clock: (at: number) => string;
  day: (at: number) => string;
}

/** inset 은 창 전체에 까는 그림에만 온다. */
export interface PictureOptions { width: number; height: number; inset?: Inset; dark: boolean; pick: Picked | null; /** 도구로 거르고 남은 요청(TalkCell.turnId). 나머지는 옅게 그린다. null 이면 모두 제 색이다. 대화의 그림에만 온다. */ lit?: readonly string[] | null; /** still 이면 거짓이다. */ motion: boolean; /** 글자가 앉을 자리를 정한다. 그림 안의 글은 모두 이것을 거친다. */ seat: typeof seatLabels; /** 움직이는 빠르기. 뼈대가 창의 형편을 보고 정하고, 도중에 set 으로 바뀐다. */ pace: Pace; text: PictureText }

export interface PictureHandle<V> {
  update(values: V): void;
  /** 바뀐 것만 온다. */
  set(options: Partial<PictureOptions>): void;
  hit(x: number, y: number): Hit | null;
  /** 되감는 손잡이가 설 자리. 하루 그림만, 설 수 있을 때만. label 이 거짓이면 글자 없이 테만 두른다. */
  handle?(): { x: number; y: number; label?: boolean } | null | undefined;
  /** 그 자리의 시각. 그림 밖이면 가장 가까운 끝이다. */
  timeAt?(x: number, y: number): number | null | undefined;
  destroy(): void;
}

export type ThemePictures = {
  [K in PictureKind]: (el: HTMLElement, values: ThemeValues[K], options: PictureOptions) => PictureHandle<ThemeValues[K]>;
};

declare global {
  interface Window { SpyTheme?: Record<string, ThemePictures> }
}
