/**
 * hooks/use-before-paint.ts — 화면이 그려지기 전에 도는 effect.
 *
 * 여기서 바꾼 값과 맞춘 자리(스크롤·위로 올린 값)는 같은 그리기에 들어가, 바뀌기 전 모습이 한 번 보이지 않는다.
 * 서버 렌더에는 그리기가 없어 useEffect 로 둔다(React 경고 방지).
 */
import { useEffect, useLayoutEffect } from 'react';

export const useBeforePaint = typeof document === 'undefined' ? useEffect : useLayoutEffect;
