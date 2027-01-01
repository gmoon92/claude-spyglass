/** components/kit/Icon.tsx — 세 장면이 함께 쓰는 기호. 길 한 줄과 채운 조각 하나, 20칸 격자. 시안 design/icons.js 의 것 그대로다. 메뉴의 기호는 app/window/icons.tsx. */
import type { ReactElement, ReactNode } from 'react';
import './kit.css';

const SHAPES = {
  find: <><path d="M3.2 12.9l6.9-4 2 3.5-6.9 4z" /><path className="fill" d="M10.6 6.4l4.3-2.5a1 1 0 0 1 1.4.4l2 3.5a1 1 0 0 1-.4 1.3l-4.3 2.5z" /></>,
  copy: <><path d="M4 12.5V5a1.5 1.5 0 0 1 1.5-1.5H12" /><rect className="fill" x="7.5" y="7" width="9.5" height="10" rx="2" /></>,
  wall: <><path d="M2 10h6" /><rect className="fill" x="9.5" y="3" width="4" height="14" rx="1.4" /></>,
  again: <><path d="M2 16.5h16" /><path className="fill" d="M4.8 7.6a2.3 3.3 0 1 1 4.6 0c0 1.6-.7 2-.7 3.4a1.6 1.6 0 0 1-3.2 0c0-1.4-.7-1.8-.7-3.4zM11 5.6a2.3 3.3 0 1 1 4.6 0c0 1.6-.7 2-.7 3.4a1.6 1.6 0 0 1-3.2 0c0-1.4-.7-1.8-.7-3.4z" /></>,
  close: <path d="M5 5l10 10M15 5L5 15" />,
  go: <><path d="M3 10h9" /><path className="fill" d="M11 5.2l6 4.8-6 4.8z" /></>,
  /** 재발 없음. 펴거나 가는 기호는 go 다. */
  open: <><path d="M2 17h16M10 17v-5.5" /><circle className="fill" cx="10" cy="3.5" r="2.1" /><circle className="fill" cx="12.57" cy="5.37" r="2.1" /><circle className="fill" cx="11.59" cy="8.38" r="2.1" /><circle className="fill" cx="8.41" cy="8.38" r="2.1" /><circle className="fill" cx="7.43" cy="5.37" r="2.1" /></>,
  more: <><circle className="fill" cx="4.5" cy="10" r="1.5" /><circle className="fill" cx="10" cy="10" r="1.5" /><circle className="fill" cx="15.5" cy="10" r="1.5" /></>,
  shell: <><path d="M3.5 5.5L8 10l-4.5 4.5" /><rect className="fill" x="10.5" y="12.5" width="7" height="3.2" rx="1" /></>,
  run: <><path d="M2 10h8" /><circle className="fill" cx="14" cy="10" r="3.6" /></>,
  done: <><path d="M2 10h12.5" /><rect className="fill" x="14.5" y="5" width="3" height="10" rx="1.2" /></>,
  wait: <><path d="M2 14h7" /><path className="fill" d="M10.5 3.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-3.2l-3.3 3.2V4.5a1 1 0 0 1 .5-1z" /></>,
  code: <><path d="M3 4.5h9M3 15.5h6" /><rect className="fill" x="6" y="7.8" width="11.5" height="4.4" rx="1.4" /></>,
  globe: <><circle cx="10" cy="10" r="7.5" /><path d="M2.5 10H6M14 10h3.5" /><ellipse className="fill" cx="10" cy="10" rx="2.6" ry="7.5" /></>,
} satisfies Record<string, ReactNode>;
export type IconName = keyof typeof SHAPES;

/** tone: brand 는 테마색, stuck 은 막힘의 색, said 는 내 말의 색. 안 주면 글자색. */
export const Icon = ({ name, tone }: { name: IconName; tone?: 'brand' | 'stuck' | 'said' }): ReactElement => (
  <svg className={`kit-icon${tone ? ` ${tone}` : ''}`} viewBox="0 0 20 20" aria-hidden="true">{SHAPES[name]}</svg>
);
