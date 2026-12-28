/**
 * lib/screen-visible.ts — 이 화면이 지금 보이나
 *
 * 책임: 떼지 않고 숨겨 둔 화면(app/KeepScreens)에서 창 이벤트·타이머·조회를 쉬게 한다.
 * KeepScreens 밖(셸, 시험)에서는 늘 보이는 것으로 본다.
 *
 * 호출 흐름: KeepScreens 가 ScreenContext 로 알린다 → 화면 안의 훅이 useScreenEffect·useWhenHidden 으로 받는다.
 */
import { Component, createContext, useContext, useEffect, type DependencyList, type EffectCallback } from 'react';
import { useBeforePaint } from '../hooks/use-before-paint';

export interface ScreenState {
  visible: boolean;
  /** 몇 번째로 보이는 것인가(1부터). 다시 보인 것을 알아보는 데 쓴다. */
  visit: number;
}

export const ScreenContext = createContext<ScreenState>({ visible: true, visit: 1 });

export const useScreen = (): ScreenState => useContext(ScreenContext);

/** useEffect 와 같고, 화면이 숨으면 정리하고 다시 보이면 한 번 더 돈다. */
export function useScreenEffect(effect: EffectCallback, deps: DependencyList): void {
  const { visible } = useScreen();
  useEffect(() => (visible ? effect() : undefined), [visible, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * 화면이 숨을 때 한 번 부른다 — 열어 둔 창·메뉴를 닫는 데 쓴다.
 * 여기서 바꾼 상태는 화면이 다시 보일 때 반영된다. body 에 띄운 것은 그동안 남으므로 components/ScreenPortal 로 그린다.
 */
export function useWhenHidden(run: () => void): void {
  const { visible } = useScreen();
  useBeforePaint(() => { if (!visible) run(); }, [visible]);
}

/**
 * 화면이 숨을 때, DOM 이 바뀌기 전에 한 번 부른다 — 크기와 자리를 재는 데 쓴다.
 * useWhenHidden 은 새 화면의 틀로 폭이 바뀐 뒤라, 거기서 재면 숨을 화면을 틀린 폭으로 통째로 한 번 더 배치한다.
 * 바뀌기 전에 도는 것은 class 의 getSnapshotBeforeUpdate 뿐이다.
 */
export class BeforeHide extends Component<{ run: () => void }> {
  static contextType = ScreenContext;
  declare context: ScreenState;

  private visible = true;

  getSnapshotBeforeUpdate(): null {
    const was = this.visible;
    this.visible = this.context.visible;
    if (was && !this.visible) this.props.run();
    return null;
  }

  componentDidUpdate(): void {} // getSnapshotBeforeUpdate 를 쓰려면 있어야 한다

  render(): null { return null; }
}
