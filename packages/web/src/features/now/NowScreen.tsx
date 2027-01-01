/**
 * features/now/NowScreen.tsx — 첫 화면 「지금」(/)
 *
 * 호출 흐름: App.AppRoutes → <NowScreen/>.
 */
import type { ReactElement } from 'react';

export function NowScreen(): ReactElement {
  return <main className="now-screen" data-testid="now-screen" />;
}
