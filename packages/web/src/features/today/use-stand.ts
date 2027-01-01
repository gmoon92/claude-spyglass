/** features/today/use-stand.ts — 아래의 줄과, 켜 둔 패널 가운데 처음 켜져 있는 둘의 크기를 다 알면 한꺼번에 세운다(components/panels/stand-store.ts) */
import { onPanels, useNarrow, usePanelsStore } from '../../components/panels/panels-store';
import { useStandStore, useStandWait, WAITED } from '../../components/panels/stand-store';
import { useBeforePaint } from '../../hooks/use-before-paint';

const IDS: readonly string[] = Object.values(WAITED);

/** @param sized 아래의 줄의 크기를 아나. 줄이 서지 않는 모습이면 참이다. */
export function useStand(sized: boolean): boolean {
  const narrow = useNarrow();
  const on = usePanelsStore((s) => onPanels(s, 'today').map((p) => p.id).filter((id) => IDS.includes(id)).join());
  // 좁은 창의 패널은 접혀 있거나 본문 위에 뜬다.
  const beside = useStandStore((s) => narrow || on.split(',').every((id) => id === '' || s.sized[id] === true));
  const all = sized && beside;
  // 마지막 답으로 패널이 길어지면 아래의 줄이 좁아진다(use-under-panels.ts). 보이기 시작하는 프레임에 그러면 밀린 것이 되므로,
  // 숨은 채로 한 번 그려 크기가 정해진 다음 프레임에 세운다. 창이 숨어 프레임이 오지 않으면 useStandWait 의 5초가 세운다.
  useBeforePaint(() => {
    if (!all || useStandStore.getState().up) return undefined;
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => useStandStore.setState({ up: true })); });
    return () => cancelAnimationFrame(frame);
  }, [all]);
  return !useStandWait(true);
}
