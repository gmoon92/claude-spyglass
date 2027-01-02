/**
 * tools/readme-shots/scenes.ts — README 에 넣는 그림의 목록. 언어가 달라도 장면, 시각, 수는 같다.
 */
export const LANGS = ['en', 'ko', 'ja', 'zh'] as const;
export type Lang = (typeof LANGS)[number];

/** 기록의 지금. 이 날 한낮으로 늘 같다. */
export const NOW = new Date(2026, 11, 29, 14, 20).getTime();

/** 대화가 일한 폴더. 그림에 찍히므로 사람 이름이 없는 자리다. */
export const WORK = '/private/var/tmp/acme';
/** code 그림이 여는 파일. */
export const CART = `${WORK}/shop/src/cart.ts`;

export interface Scene {
  name: string;
  path: string;
  theme: 'landscape' | 'stone' | 'clock';
  light?: true;
  /** 오른쪽에 켜 둘 패널. 적지 않으면 처음 켜지는 것이다. 「Mac 사용 현황」(run)은 이 컴퓨터의 진짜 값이라 켜지 않는다. */
  panels?: { today: string[] } | { talk: string[] };
  size?: string;
  /** 나를 기다리는 대화가 하나 있는 기록으로 찍는다. */
  asks?: true;
  /** 화면이 다 섰는지. 이것이 보일 때까지 기다린다. */
  until: string;
}

const today = { path: '/', until: '.today' } as const;
const RIGHT = { today: ['limit', 'last-week'] }, CLOSED = { today: [] };
export const SCENES: Scene[] = [
  { ...today, name: 'today', theme: 'landscape', panels: RIGHT },
  { ...today, name: 'today-light', theme: 'landscape', light: true, panels: RIGHT },
  { name: 'talk', path: '/sessions/sample-p26', theme: 'landscape', until: '.talks-body' },
  { name: 'docs', path: '/docs', theme: 'stone', light: true, until: '.again-row' },
  { name: 'code', path: `/find?${new URLSearchParams({ file: CART, line: '  return applyCoupon(Math.max(0, discounted), coupon);' })}`, theme: 'landscape', panels: { talk: [] }, until: '.code-two' },
  { name: 'menubar', path: '/menubar.html', theme: 'clock', asks: true, until: '.menubar-ask' },
  { ...today, name: 'themes-landscape', theme: 'landscape', panels: CLOSED },
  { ...today, name: 'themes-stone', theme: 'stone', panels: CLOSED },
  { ...today, name: 'themes-clock', theme: 'clock', panels: CLOSED },
];
