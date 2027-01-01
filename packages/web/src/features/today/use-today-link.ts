/**
 * features/today/use-today-link.ts — 주소에 딸려 온 기간과 패널을 창에 옮기고 주소에서 지운다
 *
 * 고른 기간과 켠 패널의 원본은 창의 뼈대다. 주소에 남겨 두면 창 머리에서 바꾼 것과 어긋난다.
 * 지난 날의 주소를 바로 열었으면 그날이 드는 기간을 고른다. 하루의 그림에는 그날이 없다.
 */
import { useLocation, useNavigate } from 'react-router-dom';
import { todayPlace } from '../../app/today-route';
import { isRange, showRange, useFrameStore } from '../../components/frame/frame-store';
import { panels } from '../../components/panels/list';
import { onPanels, togglePanel, unfoldPanels, usePanelsStore } from '../../components/panels/panels-store';
import { useScreenEffect } from '../../lib/screen-visible';

const DAY_MS = 86_400_000;

function showPanel(id: string): void {
  if (!panels.some((p) => p.id === id && p.scenes.includes('today'))) return;
  if (!onPanels(usePanelsStore.getState(), 'today').some((p) => p.id === id)) togglePanel('today', id);
  unfoldPanels(true);
}

export function useTodayLink(): void {
  const navigate = useNavigate();
  const { pathname, search, state } = useLocation();
  useScreenEffect(() => {
    const query = new URLSearchParams(search);
    const [range, panel] = [query.get('range'), query.get('panel')];
    if (range === null && panel === null) return;
    if (isRange(range)) showRange(range);
    if (panel !== null) showPanel(panel);
    query.delete('range');
    query.delete('panel');
    navigate({ pathname, search: query.toString() }, { replace: true, state });
  }, [search]);
  useScreenEffect(() => {
    const place = todayPlace(pathname, '');
    if (place.kind !== 'day' && place.kind !== 'hour') return;
    if (useFrameStore.getState().range !== 'day' || place.to >= Date.now() - DAY_MS) return;
    showRange(place.from >= new Date().setHours(0, 0, 0, 0) - 6 * DAY_MS ? 'week' : 'month');
  }, [pathname]);
}
