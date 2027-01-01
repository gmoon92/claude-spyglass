/**
 * components/frame/few.ts — 「많이 쓴 대화」가 한 줄로 설 때 이름을 몇까지 세우나
 *
 * 이름이 여섯 글자(영어는 열두 글자쯤)도 못 보이면 하나씩 줄이고 나머지는 「그 밖」에 든다(T07). 그리기 전에 다시 재므로 줄어드는 모습은 보이지 않는다.
 * 「그 밖」이 여는 목록도 같은 수를 읽어, 줄에 이름이 없는 대화가 모두 거기에 있다.
 */
import { useEffect, useState, type RefObject } from 'react';
import { create } from 'zustand';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { FEW } from './shares';

export const useFewStore = create<{ count: number }>()(() => ({ count: FEW }));

/** 여섯 글자와 줄임표. 글자 크기의 몇 배인가. */
const NAME_EM = 7;

/** 다 보이지 않으면서 그만큼도 못 보이는 이름이 있나. */
const isTight = (row: HTMLElement): boolean => [...row.querySelectorAll<HTMLElement>('.top-talk > span')]
  .some((name) => name.clientWidth < Math.min(name.scrollWidth, NAME_EM * parseFloat(getComputedStyle(name).fontSize)));

/**
 * @param shown 한 줄에 설 이름들. 달라지면 처음 수부터 다시 잰다. 한 줄로 서지 않으면 빈 글이다.
 * @param isPicked 고른 대화가 있나. 단추가 끼어 좁아지는데, 그때 줄이면 고른 것이 사라진다.
 */
export function useFewNames(row: RefObject<HTMLElement>, shown: string, isPicked: boolean): number {
  const on = shown !== '' && !isPicked;
  const count = useFewStore((s) => s.count);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!row.current || shown === '') return undefined;
    const sizes = new ResizeObserver(() => setWidth(row.current?.clientWidth ?? 0));
    sizes.observe(row.current);
    return () => sizes.disconnect();
  }, [row, shown === '']);
  useBeforePaint(() => { if (on) useFewStore.setState({ count: FEW }); }, [on, shown, width]);
  useBeforePaint(() => { if (on && count > 1 && row.current && isTight(row.current)) useFewStore.setState({ count: count - 1 }); }, [on, shown, width, count]);
  return count;
}
