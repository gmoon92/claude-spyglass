// @vitest-environment jsdom
/** 상세 차트 값은 세션마다 둔다 — 앞 세션의 값이 섞이지 않고, 다시 열면 첫 그림부터 지난 값이다. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useViewStore } from '../../../stores/view-store';
import { useDetailChartData, type DetailChartData, type DetailData } from '../use-detail-chart-data';

let root: Root;
let seen: DetailChartData[] = [];
const tx = (key: string): string => key;
function Probe({ id }: { id: string | null }): null { seen.push(useDetailChartData(id, tx)); return null; }
const open = (id: string | null): Promise<void> => { seen = []; return act(async () => { root.render(<Probe id={id} />); }); };
const loaded = (text: string): DetailData => ({
  turns: [{ turn_id: 't' }] as unknown as DetailData['turns'], loading: false, failed: false, turnCount: 1, contextSaturation: null,
  title: { state: 'text', text }, alias: { session: 1, project: 1 },
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useViewStore.setState({ views: new Map() });
  root = createRoot(document.createElement('div'));
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

it('처음 여는 세션은 불러오는 중, 다른 세션은 앞 값 없이, 다시 열면 지난 값', async () => {
  await open('A');
  expect(seen[0]).toMatchObject({ detailLoading: true, detailTurnCount: null });
  await act(async () => { seen.at(-1)!.onDetailData(loaded('가')); });
  expect(seen.at(-1)).toMatchObject({ detailLoading: false, detailTurnCount: 1, detailTitle: { text: '가' } });
  await open('B');
  expect(seen[0]).toMatchObject({ detailLoading: true, detailTurnCount: null, detailTitle: { state: 'unknown' } });
  await open(null);
  await open('A');
  expect(seen[0]).toMatchObject({ detailLoading: false, detailTurnCount: 1, detailTitle: { text: '가' } });
});
