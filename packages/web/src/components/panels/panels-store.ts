/**
 * components/panels/panels-store.ts — 장면마다 켠 패널과 그 차례. 이 맥에 남긴다.
 *
 * 손대지 않은 장면은 남기지 않는다. 그래야 처음 켜 두는 것이 바뀌면 따라간다.
 */
import { create } from 'zustand';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { useMedia } from '../../lib/use-media';
import { panels } from './list';
import type { Panel, PanelScene } from './types';

const KEY = 'spyglass:panels';

/** 설정의 「개발자 패널」이 한 번에 켜고 끄는 패널. list.tsx 에 아직 없는 이름은 보이지 않을 뿐이다. */
export const DEV_PANELS: Partial<Record<PanelScene, readonly string[]>> = { talk: ['savings'], docs: ['hook-tools'] };

interface Kept {
  on: Partial<Record<PanelScene, string[]>>;
  /** 다른 Claude 에게 일을 맡긴 기록을 본 적이 있다. */
  delegated: boolean;
}

interface PanelsState extends Kept {
  /** 좁은 창에서 폈나. 남기지 않는다. */
  unfolded: boolean;
  /** 문서에서 패널이 본문을 좁게 만드는 너비인가. 남기지 않는다. */
  tight: boolean;
}

function kept(): Kept {
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Kept> | null;
    const on = Object.entries(found?.on ?? {}).filter(([, ids]) => Array.isArray(ids));
    return { on: Object.fromEntries(on), delegated: found?.delegated === true };
  } catch { return { on: {}, delegated: false }; }
}

export const usePanelsStore = create<PanelsState>()(() => ({ ...kept(), unfolded: false, tight: false }));

function keep(next: Partial<Kept>): void {
  usePanelsStore.setState(next);
  const { on, delegated } = usePanelsStore.getState();
  try { localStorage.setItem(KEY, JSON.stringify({ on, delegated })); } catch { /* 못 남겨도 지금은 바뀐다 */ }
}

type Shown = Kept & Pick<PanelsState, 'tight'>;

const startsOn = (p: Panel, scene: PanelScene, { delegated, tight }: Shown): boolean =>
  p.scenes.includes(scene) && (scene !== 'docs' || !tight) && (p.first === true || (p.first === 'delegated' && delegated));

const idsOf = (state: Shown, scene: PanelScene): string[] => state.on[scene] ?? panels.filter((p) => startsOn(p, scene, state)).map((p) => p.id);

/** 켠 패널, 보이는 차례. 남겨 둔 것 가운데 이제 없는 패널은 건너뛴다. */
export function onPanels(state: Shown, scene: PanelScene): Panel[] {
  return idsOf(state, scene).flatMap((id) => panels.find((p) => p.id === id && p.scenes.includes(scene)) ?? []);
}

const change = (scene: PanelScene, ids: string[]): void => keep({ on: { ...usePanelsStore.getState().on, [scene]: ids } });

export function togglePanel(scene: PanelScene, id: string): void {
  const ids = idsOf(usePanelsStore.getState(), scene);
  change(scene, ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
}

/** 보이는 이웃과 자리를 바꾼다. */
export function movePanel(scene: PanelScene, id: string, by: -1 | 1): void {
  const state = usePanelsStore.getState();
  const shown = onPanels(state, scene).map((p) => p.id);
  const other = shown[shown.indexOf(id) + by];
  if (!other) return;
  change(scene, idsOf(state, scene).map((x) => (x === id ? other : x === other ? id : x)));
}

const devScenes = Object.entries(DEV_PANELS) as [PanelScene, readonly string[]][];

/** 「개발자 패널」이 켜져 있나. 따로 남기지 않고 켠 패널로 안다. 그래서 둘 다 닫으면 꺼진 것이다. */
export const useDevPanels = (): boolean => usePanelsStore(({ on }) => devScenes.some(([scene, ids]) => ids.some((id) => on[scene]?.includes(id))));

export function setDevPanels(wanted: boolean): void {
  // 좁은 창에서 눌러도 넓은 창에서 처음 켜 두는 것이 빠지지 않게 tight 를 보지 않는다.
  const state = { ...usePanelsStore.getState(), tight: false };
  const on = { ...state.on };
  for (const [scene, dev] of devScenes) {
    const before = idsOf(state, scene);
    const ids = wanted ? [...before, ...dev.filter((id) => !before.includes(id))] : before.filter((id) => !dev.includes(id));
    on[scene] = ids;
    // 처음 모습으로 돌아왔으면 손대지 않은 장면이다.
    if (ids.join() === idsOf({ ...state, on: {} }, scene).join()) delete on[scene];
  }
  keep({ on });
}

/** 맡긴 일이 있는 대화를 그린 장면이 부른다. 한 번 보면 다음부터 늘 그렇다. */
export function noteDelegated(): void {
  if (!usePanelsStore.getState().delegated) keep({ delegated: true });
}

export const unfoldPanels = (unfolded: boolean): void => usePanelsStore.setState({ unfolded });

/** 창의 너비를 따른다. Panels 가 부른다. */
export function useTight(): void {
  const tight = useMedia('(max-width: 1359px)');
  useBeforePaint(() => { if (usePanelsStore.getState().tight !== tight) usePanelsStore.setState({ tight }); }, [tight]);
}

export const useNarrow = (): boolean => useMedia('(max-width: 1099px)');

/** 패널이 본문의 오른쪽을 차지하고 있나. 그림을 창 끝까지 까는 장면이 비켜 놓을 자리를 셈할 때 쓴다. 좁은 창에서는 본문 위에 뜨므로 아니다. */
export function usePanelsBeside(scene: PanelScene | null): boolean {
  const narrow = useNarrow();
  return usePanelsStore((s) => scene !== null && onPanels(s, scene).length > 0) && !narrow;
}
