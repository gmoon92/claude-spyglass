/**
 * app/today-route.ts — 「오늘」의 주소를 만들고 읽는다
 *
 *   /                            그림
 *   /today/<날짜>                그날의 부탁 모두
 *   /today/<날짜>/<시각>         그 시각에 쓴 것 모두의 부탁
 *   /today/<날짜>/<시각>?talk=   그 대화의 부탁. 누른 시각의 것이 골라져 있다
 *   /today?rest=1                많이 쓴 다섯 밖의 대화 목록
 *   /today?asks=1                「입력 필요 n개 더」의 나머지 대화
 *   /today?computer=1            「이 컴퓨터」를 크게 연 판
 *   /?range=day|week|month       그 기간을 고르고 그림으로
 *   /?panel=<패널>               그 패널을 켜고 그림으로
 *
 * 날짜와 시각은 그 지역의 것이다. 순수 — 주소 글만 다룬다.
 * 호출 흐름: browse-route currentRoute(옛 주소) · hit-path(그림에서 누른 것) · features/today(화면).
 */
import { ROUTE_PATHS } from './app-mode-route';

export const TODAY_PATH = '/today';
export const TODAY_REST_PATH = `${TODAY_PATH}?rest=1`;
export const TODAY_ASKS_PATH = `${TODAY_PATH}?asks=1`;
export const TODAY_COMPUTER_PATH = `${TODAY_PATH}?computer=1`;

const HOUR_MS = 3_600_000;
const two = (n: number): string => String(n).padStart(2, '0');
export const dateOf = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

/** 옛 「사용량」의 줄이 옮겨 간 패널. components/panels/list.tsx 의 id 와 같다. */
export const TODAY_PANELS = { running: 'run', limit: 'limit', lastWeek: 'last-week' } as const;
export type TodayPanel = (typeof TODAY_PANELS)[keyof typeof TODAY_PANELS];

export const todayPanelPath = (panel: TodayPanel): string => `${ROUTE_PATHS.browse}?panel=${panel}`;
export const dayPath = (at: number): string => `${TODAY_PATH}/${dateOf(at)}`;
export const hourPath = (at: number, talkId?: string): string =>
  `${dayPath(at)}/${two(new Date(at).getHours())}${talkId === undefined ? '' : `?talk=${encodeURIComponent(talkId)}`}`;

export type TodayPlace =
  | { kind: 'picture' }
  | { kind: 'rest' }
  | { kind: 'asks' }
  | { kind: 'computer' }
  | { kind: 'day'; from: number; to: number }
  /** talkId 가 있으면 그 대화의 것만. */
  | { kind: 'hour'; from: number; to: number; talkId: string | null };

const PLACE = /^\/today\/(\d{4})-(\d{2})-(\d{2})(?:\/(\d{2}))?\/?$/;

/** to 는 그 끝을 넣지 않은 마지막 ms 다. 깨진 주소는 그림이다. */
export function todayPlace(pathname: string, search: string): TodayPlace {
  const query = new URLSearchParams(search);
  if (pathname === TODAY_PATH || pathname === `${TODAY_PATH}/`) return { kind: query.get('rest') ? 'rest' : query.get('asks') ? 'asks' : query.get('computer') ? 'computer' : 'picture' };
  const m = PLACE.exec(pathname);
  if (!m) return { kind: 'picture' };
  const [year, month, date] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const day = new Date(year, month, date);
  if (day.getMonth() !== month || day.getDate() !== date || Number(m[4] ?? 0) > 23) return { kind: 'picture' };
  if (m[4] === undefined) return { kind: 'day', from: day.getTime(), to: new Date(year, month, date + 1).getTime() - 1 };
  const from = new Date(year, month, date, Number(m[4])).getTime();
  return { kind: 'hour', from, to: from + HOUR_MS - 1, talkId: query.get('talk') || null };
}
