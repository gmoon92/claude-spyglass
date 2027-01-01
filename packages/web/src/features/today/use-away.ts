/**
 * features/today/use-away.ts — 하루 넘게 비웠다 왔나. 마지막으로 본 때를 이 맥에 남긴다
 *
 * 앱은 창을 닫아도 메뉴 막대에 남으므로, 켤 때뿐 아니라 창이 다시 보일 때마다 견준다.
 */
import { useEffect, useState } from 'react';

const KEY = 'spyglass:today-seen';
const DAY_MS = 86_400_000;
/** 창을 켜 둔 동안 이만큼마다 다시 적는다. 꺼지는 때를 알려 주는 신호는 믿을 수 없다. */
const NOTE_MS = 5 * 60_000;

export interface Away {
  /** 마지막으로 본 때. */
  since: number;
  /** 그날부터 오늘까지 날이 몇 번 바뀌었나. */
  days: number;
}

function seenAt(): number | null {
  try {
    const at = Number(localStorage.getItem(KEY));
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch { return null; }
}

/** 처음이면 비운 것이 아니다. */
export function awayOf(seen: number | null, now: number): Away | null {
  if (seen === null || now - seen < DAY_MS) return null;
  const dayOf = (at: number): number => new Date(at).setHours(0, 0, 0, 0);
  return { since: seen, days: Math.round((dayOf(now) - dayOf(seen)) / DAY_MS) };
}

export function useAway(): { away: Away | null; end: () => void } {
  const [away, setAway] = useState<Away | null>(null);
  useEffect(() => {
    const look = (): void => {
      if (document.hidden) return;
      const now = Date.now();
      const found = awayOf(seenAt(), now);
      if (found) setAway(found);
      try { localStorage.setItem(KEY, String(now)); } catch { /* 못 남기면 비웠는지를 모를 뿐이다 */ }
    };
    look();
    const timer = setInterval(look, NOTE_MS);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, []);
  return { away, end: () => setAway(null) };
}
