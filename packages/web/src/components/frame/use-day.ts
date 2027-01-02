/** components/frame/use-day.ts — 「오늘」의 값을 읽어 frame-store 에 둔다(창의 뼈대가 한 번만 부른다). 대화의 색을 정하는 다섯도 여기서 준다. */
import { useEffect, useRef } from 'react';
import type { DayPicture } from '@spyglass/types';
import { useLiveRead } from '../../lib/use-live-read';
import { useFrameStore } from './frame-store';

/**
 * @param on 「오늘」을 보고 있나. 다른 화면에서는 읽지 않는다.
 * @param place 보고 있는 자리의 주소. 그림을 눌러 상세를 열면 바뀌고, 그때 그림도 다시 읽어 둘이 같은 때의 값이 된다.
 */
export function useDay(on: boolean, place = ''): void {
  const range = useFrameStore((s) => s.range);
  const project = useFrameStore((s) => s.project);
  const path = `/api/picture/day?${new URLSearchParams({ range, ...(project !== null && { project }) })}`;
  const { value, waiting, failed, again } = useLiveRead<DayPicture>(on ? path : null, true, place);
  useEffect(() => {
    if (on) useFrameStore.setState((s) => ({ day: { ...(waiting ? { value: s.day.value, project: s.day.project } : { value, project }), waiting, failed, again } }));
  }, [on, value, project, waiting, failed, again]);
}

/**
 * 지난 24시간에 많이 쓴 대화 다섯. 그 차례가 대화의 색 번호다. 한 주나 30일을 골라도 색은 바뀌지 않는다.
 * 뼈대가 그 값을 쥐고 있지 않으면(다른 기간, 「오늘」을 거치지 않은 창) 따로 읽는다.
 * @param onToday 「오늘」 안에서 부르나. 그때 하루의 값은 뼈대가 읽는 중이라, 또 묻지 않고 그 답을 기다린다.
 */
export function useTopToday(onToday = false): readonly string[] | undefined {
  const project = useFrameStore((s) => s.project);
  const coming = useFrameStore((s) => onToday && s.range === 'day');
  const kept = useFrameStore((s) => (s.day.value?.range === 'day' ? s.day.value.talks : undefined));
  const { value } = useLiveRead<DayPicture>(!kept && !coming ? `/api/picture/day?${new URLSearchParams({ range: 'day', ...(project !== null && { project }) })}` : null);
  // 기간을 막 바꾼 때에는 둘 다 비어 있다. 그 사이 색이 빠졌다 들어오지 않게 앞의 것을 쥔다.
  const last = useRef<{ project: string | null; talks: readonly string[] }>();
  const talks = kept ?? value?.talks;
  if (talks) last.current = { project, talks };
  return talks ?? (last.current?.project === project ? last.current.talks : undefined);
}
