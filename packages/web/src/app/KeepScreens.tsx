/**
 * app/KeepScreens.tsx — 한 번 연 화면을 떼지 않고 숨겨 두었다가 그대로 다시 보인다
 *
 * 책임:
 *  - 처음 갈 때 붙이고, 떠나면 숨긴다. DOM·상태·스크롤 자리가 남아 다시 열 때 새로 그리지 않는다.
 *  - 숨은 화면은 다시 그리지 않는다. 주소는 떠날 때의 것을 그대로 본다.
 *
 * 방법: 화면마다 둔 Suspense 안에서 끝나지 않는 promise 를 던진다. React 가 그 화면의 맨 바깥 요소에 display:none 을 걸고
 *   그 아래를 그리지 않는다. 감싸는 요소가 없어 .main-layout 의 직계 자식이 그대로다.
 *   React 18 은 이때 useLayoutEffect 만 정리하고 useEffect 는 남긴다. 그래서 숨기기 한 단계 전에 ScreenContext 로 알려
 *   창 이벤트·타이머·조회를 멈춘다(lib/screen-visible).
 *
 * 순서(모두 한 번의 그리기 안): 주소가 바뀜 → 옛 화면에 「안 보임」 → 옛 화면 숨김과 새 화면 보임을 한 commit 에서.
 *
 * 호출 흐름: App.AppRoutes → KeepScreens → 화면 레이아웃
 */
import { Suspense, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Route, Routes, type Location } from 'react-router-dom';
import { ScreenContext } from '../lib/screen-visible';
import { useBeforePaint } from '../hooks/use-before-paint';

/**
 * 남겨 두는 화면 수(보이는 것 포함). 넘으면 가장 오래전에 본 화면부터 뗀다.
 * 메뉴 넷과 설정을 돌아가며 누르는 것이 흔한 사용이라 다섯은 모두 남긴다. 화면이 더 생겨도 DOM 과 상태가 함께 늘지 않게 여기서 막는다.
 */
export const KEPT_SCREENS = 5;

const NEVER = new Promise<never>(() => undefined);

function Freeze({ on, children }: { on: boolean; children: ReactNode }): ReactNode {
  if (on) throw NEVER;
  return children;
}

function KeptScreen({ visible, frozen, location, fallback, children }: {
  visible: boolean; frozen: boolean; location: Location; fallback: ReactNode; children: ReactNode;
}): ReactElement {
  const visits = useRef({ visible: false, count: 0 });
  if (visible && !visits.current.visible) visits.current.count += 1;
  visits.current.visible = visible;
  const visit = visits.current.count;
  const screen = useMemo(() => ({ visible, visit }), [visible, visit]);
  return (
    <Suspense fallback={null}>
      <Freeze on={frozen}>
        <ScreenContext.Provider value={screen}>
          <Routes location={location}>
            <Route path="*" element={<Suspense fallback={fallback}>{children}</Suspense>} />
          </Routes>
        </ScreenContext.Provider>
      </Freeze>
    </Suspense>
  );
}

export interface KeepScreensProps<K extends string> {
  /** 화면 — 놓이는 차례. */
  screens: ReadonlyArray<readonly [K, ReactNode]>;
  current: K;
  location: Location;
  /** 화면 코드를 받는 동안의 바깥 틀. */
  fallback: ReactNode;
}

export function KeepScreens<K extends string>({ screens, current, location, fallback }: KeepScreensProps<K>): ReactElement {
  const [shown, setShown] = useState(current);
  // 화면마다 마지막 주소. 남겨 둔 화면만, 오래전에 본 차례로 들어 있다.
  const places = useRef(new Map<K, Location>());
  if (shown === current) {
    places.current.delete(current);
    places.current.set(current, location);
    for (const key of [...places.current.keys()].slice(0, -KEPT_SCREENS)) places.current.delete(key);
  }
  useBeforePaint(() => setShown(current), [current]);
  return (
    <>
      {screens.map(([key, node]) => {
        const place = places.current.get(key);
        return place && (
          <KeptScreen key={key} visible={key === shown && key === current} frozen={key !== shown} location={place} fallback={fallback}>
            {node}
          </KeptScreen>
        );
      })}
    </>
  );
}
