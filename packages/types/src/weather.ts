/**
 * weather.ts — 그림의 날씨, 낮은 구름, 철을 정하는 금. 금은 모두 이 파일에 있다.
 *
 * 시각(at) 하나만 받아 정한다. 지금의 그림과 하루 되감기가 같은 셈을 쓴다.
 * 바깥의 날씨와 위치는 가져오지 않는다.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

/** 안개와 비가 되는, 이어 막힌 횟수. */
export const FOG_FROM = 3;
export const RAIN_FROM = 5;
/** 첫 막힘부터 여기까지가 한 묶음이다. 풀리지 않아도 이때 닫는다. */
export const STUCK_GROUP_MS = 60 * 60 * 1000;
/** 한도가 이만큼(%) 차면 구름이 내려오기 시작한다. 메뉴 막대의 「한도가 가까움」과 같은 금이다. */
export const LOW_FROM = 85;
/** 지난 막힘의 옅은 자국. */
const TRACE = .25;

/** 한 대화에서 같은 도구가, 사이에 한 번도 되지 않고 이어 막힌 묶음. 함께 부른 것이 한꺼번에 막히면 한 번이다. */
export interface StuckRun {
  talkId: string;
  tool: string;
  /** 막힌 시각, 앞선 것부터. FOG_FROM 번 이상이다. */
  fails: number[];
  /** 그 뒤 같은 도구가 처음 된 시각. 모르면 null. */
  solved_at: number | null;
  /** 처음 막힌 요청. 모르면 null. 옛 서버에는 없다. */
  turnId?: string | null;
}

export interface Sky {
  from: number;
  to: number;
  kind: 'fog' | 'rain';
  /** 0~1 */
  level: number;
  /** 아직 안 풀렸나. */
  open: boolean;
  /** 풀려서 닫혔나. 대화가 멈추거나 시간이 지나 닫힌 것은 거짓이다. */
  solved: boolean;
  /** 그때까지 막힌 횟수. */
  count: number;
}

/** 그 시각에 본 날씨. 아직 셋이 안 됐으면 null. going 은 그 대화가 그때 이어지고 있었나. */
export function skyAt({ fails, solved_at }: StuckRun, at: number, going: boolean): Sky | null {
  const seen = fails.filter((t) => t <= at);
  const count = seen.length;
  if (count < FOG_FROM) return null;
  const from = seen[0]!;
  const solved = solved_at !== null && solved_at <= at;
  const open = !solved && going && at - from < STUCK_GROUP_MS;
  const kind = count >= RAIN_FROM ? 'rain' : 'fog';
  const strong = kind === 'rain' ? (count >= RAIN_FROM + 2 ? 1 : .7) : count > FOG_FROM ? .7 : .4;
  return { from, to: solved ? solved_at! : open ? at : seen[count - 1]!, kind, level: open ? strong : TRACE, open, solved, count };
}

/** 구름이 내려온 정도(0~1). 더 찬 한도로 정한다. 한도를 모르면 null. */
export function lowOf(used: ReadonlyArray<number | null>): number | null {
  const known = used.filter((p) => p !== null);
  return known.length ? Math.min(1, Math.max(0, (Math.max(...known) - LOW_FROM) / (100 - LOW_FROM))) : null;
}

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
const SEASONS: readonly Season[] = ['winter', 'spring', 'summer', 'autumn'];
/** 남반구의 시간대. 철이 뚜렷한 곳만 적는다. */
const SOUTH = /^(Australia|Antarctica)\/|^Pacific\/(Auckland|Chatham)|^America\/(Argentina\/|Buenos_Aires|Sao_Paulo|Santiago|Punta_Arenas|Montevideo|Asuncion)|^Africa\/(Johannesburg|Maseru|Mbabane|Gaborone|Harare|Maputo|Windhoek)/;

/** 달력의 달로 정한다. */
export function seasonOf(at: number, timeZone: string): Season {
  const quarter = Math.floor(((new Date(at).getMonth() + 1) % 12) / 3);
  return SEASONS[(quarter + (SOUTH.test(timeZone) ? 2 : 0)) % 4]!;
}
