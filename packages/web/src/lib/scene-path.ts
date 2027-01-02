/** lib/scene-path.ts — 다른 장면의 주소 가운데 패널도 쓰는 것. 주소를 읽는 것과 나머지는 app/browse-route.ts, app/today-route.ts 에 있다. */

/** 세션 상세 주소. id 는 주소에 안전하게 인코딩한다. */
export const sessionPath = (id: string): string => `/sessions/${encodeURIComponent(id)}`;

export const TODAY_PATH = '/today';
export const TODAY_COMPUTER_PATH = `${TODAY_PATH}?computer=1`;
/** 옛 「사용량」의 줄이 옮겨 간 패널. components/panels/list.tsx 의 id 와 같다. */
export const TODAY_PANELS = { running: 'run', limit: 'limit', lastWeek: 'last-week' } as const;
