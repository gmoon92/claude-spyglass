/**
 * features/star/use-star.ts — GitHub 별을 부탁하는 카드를 지금 띄울까
 *
 * 며칠을 썼는지와 몇 번 보였는지는 서버가 안다. 여기서는 이 창만 아는 것을 본다: 오늘 연 지 3분이 지났나, 앞에 있나, 급한 안내가 없나.
 * 뜬 뒤에 급한 것이 생기면 비켜 섰다가 돌아온다. 그때는 다시 세지 않는다.
 * 호출 흐름: AppShell → useStar({ here, busy }) → star-notice.ts → 메뉴의 안내 카드.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { afterFirstStand } from '../../lib/first-stand';
import { openRepo, tellStar } from '../../lib/star';

export const SETTLE_MS = 3 * 60_000;
/** 첫 화면이 선 지 이만큼 뒤에 서버에 처음 묻는다. 띄울 때까지 3분이 있어 서두를 까닭이 없다. */
export const ASK_MS = 6_000;
const OTHER_WINDOW = '[role="dialog"], [role="alertdialog"], [aria-modal="true"]';

export interface Star {
  /** 몇 번째 카드인가. null 이면 띄우지 않는다. */
  turn: number | null;
  onStar: () => void;
  onLater: () => void;
}

const inFront = (): boolean => document.visibilityState === 'visible' && document.hasFocus();

/**
 * @param here 「오늘」을 보고 있나. 띄울 때만 본다.
 * @param busy 더 급한 안내가 있거나 부탁할 때가 아닌가.
 */
export function useStar({ here, busy }: { here: boolean; busy: boolean }): Star {
  const [due, setDue] = useState(false);
  const [turn, setTurn] = useState<number | null>(null);
  const opened = useRef({ day: '', at: 0 });

  useEffect(() => {
    const look = (): void => {
      const day = new Date().toDateString();
      if (!inFront() || opened.current.day === day) return;
      opened.current = { day, at: Date.now() };
      afterFirstStand(ASK_MS, () => { void tellStar('open').then((r) => setDue(r.due === true)); });
    };
    look();
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => { window.removeEventListener('focus', look); document.removeEventListener('visibilitychange', look); };
  }, []);

  const ready = due && here && !busy && turn === null;
  useEffect(() => {
    if (!ready) return undefined;
    let asked = false;
    const ask = (): void => {
      if (asked || Date.now() - opened.current.at < SETTLE_MS || !inFront() || document.querySelector(OTHER_WINDOW)) return;
      asked = true;
      setDue(false);
      void tellStar('show').then((r) => setTurn(r.turn ?? null));
    };
    const timer = setTimeout(ask, Math.max(0, opened.current.at + SETTLE_MS - Date.now()));
    window.addEventListener('focus', ask);
    return () => { clearTimeout(timer); window.removeEventListener('focus', ask); };
  }, [ready]);

  const onStar = useCallback(() => { setTurn(null); openRepo(); }, []);
  const onLater = useCallback(() => { setTurn(null); void tellStar('later'); }, []);
  return { turn: busy ? null : turn, onStar, onLater };
}
