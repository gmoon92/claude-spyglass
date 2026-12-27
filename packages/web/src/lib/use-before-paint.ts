/**
 * lib/use-before-paint.ts — 화면에 그리기 전에 도는 effect
 *
 * 값을 받은 렌더와 그 값에 맞춘 자리(스크롤·위로 올린 값)가 한 번에 그려지게 한다. useEffect 로 하면 맞추기 전 모습이 한 장면 보인다.
 * document 가 없는 곳(문자열 렌더)에서는 React 가 useLayoutEffect 를 경고하므로 useEffect 로 둔다.
 */
import { useEffect, useLayoutEffect } from 'react';

export const useBeforePaint = typeof document === 'undefined' ? useEffect : useLayoutEffect;
