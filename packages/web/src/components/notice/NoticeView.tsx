/**
 * components/notice/NoticeView.tsx — 안내 카드의 그림. 지금 테마의 밤하늘을 망원경이 본다.
 *
 * 하늘의 색과 땅의 모양은 테마의 값이다(themes/<이름>/tokens.css 의 --view-*). 여기서는 테마를 가르지 않는다.
 */
import { useId, type ReactElement } from 'react';
import { useTheme } from '../../themes/theme-store';

/** tube: 망원경의 통이 몇 칸 나와 있나(1~3). 업데이트하는 동안 한 단계에 한 칸씩 펴진다. */
export interface NoticePicture { sky: 'sun' | 'star'; tube?: 1 | 2 | 3 }

const TUBE = [
  ['M4 -3.1L6.9 -3A1.8 3 0 0 1 6.9 3L4 3.1Z', 'color-mix(in oklab, var(--brand) 62%, #14202b)'],
  ['M6 -2.5L9 -2.45A1.47 2.45 0 0 1 9 2.45L6 2.5Z', 'var(--brand)'],
  ['M8 -1.75L10.3 -1.75A1.05 1.75 0 0 1 10.3 1.75L8 1.75Z', '#fffaee'],
] as const;
const DOTS = [[24, 20, 1.3], [48, 40, 1], [122, 16, 1.5], [150, 44, 1], [232, 16, 1.2], [246, 52, 1]] as const;
/** 가운데 186,30 에 반지름 13 인 별. */
const STAR = `M${Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 6.5 : 13;
  return `${(186 + Math.cos(a) * r).toFixed(1)} ${(30 + Math.sin(a) * r).toFixed(1)}`;
}).join('L')}Z`;

export function NoticeView({ sky, tube = 3 }: NoticePicture): ReactElement {
  const glow = useId();
  const { attributes } = useTheme();
  return (
    <span className="notice-view" {...attributes} data-mode="dark" data-sky={sky} data-tube={tube}>
      <svg viewBox="0 0 264 114" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <radialGradient id={glow}><stop offset="0" stopColor="var(--brand)" stopOpacity=".55" /><stop offset="1" stopColor="var(--brand)" stopOpacity="0" /></radialGradient>
        {sky === 'star'
          ? <><circle cx="186" cy="30" r="34" fill={`url(#${glow})`} /><path d={STAR} fill="var(--brand)" stroke="var(--brand)" strokeWidth="3" strokeLinejoin="round" /></>
          : <><circle cx="196" cy="88" r="58" fill={`url(#${glow})`} /><circle cx="196" cy="88" r="25" fill="var(--brand)" /></>}
        <g fill="#fff" opacity=".7">{DOTS.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} />)}</g>
        <rect className="notice-view-far" width="264" height="114" />
        <rect className="notice-view-land" width="264" height="114" />
        <g transform="translate(92 52) scale(-4.6 4.6) rotate(38)">
          {TUBE.slice(0, tube).reverse().map(([d, fill]) => <path key={d} d={d} fill={fill} />)}
          <path d="M0 -4.6L4.5 -3.9A2.34 3.9 0 0 1 4.5 3.9L0 4.6Z" fill="var(--brand)" />
          <path d="M0 -4.6L4.5 -3.9A2.34 3.9 0 0 1 5.9 -3L0 -2.6Z" fill="#fff" opacity=".35" />
          <ellipse rx="2.95" ry="4.6" fill="#fffaee" /><ellipse rx="2.35" ry="3.95" fill="var(--view-high)" />
        </g>
        <path d="M60 106 72 78 84 106" fill="none" stroke="var(--brand)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" opacity=".8" />
      </svg>
    </span>
  );
}
