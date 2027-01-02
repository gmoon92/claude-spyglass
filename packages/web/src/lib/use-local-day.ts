/**
 * lib/use-local-day.ts — 오늘이 시작한 때(이 컴퓨터의 0시, ms)
 *
 * 켜 둔 창에서 자정이 지나면 값이 바뀌어 다시 그린다. 「최근 30일」처럼 날짜로 세는 값을 함께 다시 읽는 데 쓴다.
 * 잠든 동안에는 타이머가 멈추므로 창으로 돌아올 때도 본다.
 */
import { useEffect, useState } from 'react';

const midnight = (): number => new Date().setHours(0, 0, 0, 0);

export function useLocalDay(): number {
  const [day, setDay] = useState(midnight);
  useEffect(() => {
    const look = (): void => setDay(midnight());
    const next = new Date(day);
    const timer = setTimeout(look, next.setDate(next.getDate() + 1) - Date.now() + 50);
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => { clearTimeout(timer); window.removeEventListener('focus', look); document.removeEventListener('visibilitychange', look); };
  }, [day]);
  return day;
}
