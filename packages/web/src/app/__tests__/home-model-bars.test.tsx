/**
 * home-model-bars.test.tsx — 홈 「모델별 사용량」 얇은 막대가 도넛·30분 타임라인을 대신한다 (5.2 4b-1, 컨펌 K4·기획 H10)
 *
 * 단정:
 *  - 홈에는 도넛(#typeChart)·요청 타임라인(#timelineChart) 캔버스가 없다.
 *  - 「모델별 사용량」 카드가 모델마다 한 줄(이름 칩·막대·%)을 사용량이 큰 순으로 보인다. 비율은 기간 안 사용량 합 기준(옛 서버라 사용량이 없으면 토큰 합).
 *  - Claude 계열(haiku·sonnet·opus·fable·mythos)은 제 색, 그 밖(외부·모르는 모델)은 회색. 모델 이름은 뭉개지 않는다.
 *  - 카드 머리에 기간 표시(기간 단추를 따른다 — B1). 기록이 없으면 '기록 없음' 한 줄.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HomeLayout } from '../HomeLayout';
import { modelShares } from '../../features/dashboard/ModelUsageBars';
import { useAppStore } from '../../stores/app-store';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();

const MODELS = [
  { model: 'claude-sonnet-5-5', request_count: 50, total_tokens: 200 },
  { model: 'claude-opus-5-5', request_count: 10, total_tokens: 600 },
  { model: 'kimi-k2.6', request_count: 5, total_tokens: 100 },
  { model: 'claude-fable-5-2', request_count: 5, total_tokens: 100 },
];

describe('modelShares — 사용량 기준 비율, 큰 순', () => {
  it('사용량(weight)으로 나누고 줄 세운다 — 캐시 읽기만 많은 모델이 앞서지 않는다', () => {
    const rows = modelShares([
      { model: 'claude-sonnet-5-5', total_tokens: 900, weight: 25 },
      { model: 'claude-opus-5-5', total_tokens: 100, weight: 75 },
    ]);
    expect(rows.map((r) => [r.model, r.pct])).toEqual([['claude-opus-5-5', 75], ['claude-sonnet-5-5', 25]]);
  });
  it('옛 서버라 사용량이 없으면 토큰 합으로 나눈 %(소수 한 자리), 큰 순, Claude 계열만 제 색 분류', () => {
    const rows = modelShares(MODELS);
    expect(rows.map((r) => [r.model, r.pct, r.tone])).toEqual([
      ['claude-opus-5-5', 60, 'opus'],
      ['claude-sonnet-5-5', 20, 'sonnet'],
      ['kimi-k2.6', 10, 'other'],
      ['claude-fable-5-2', 10, 'fable'],
    ]);
  });
  it('쓴 양이 0 이거나 모양이 틀리면 빈 배열', () => {
    expect(modelShares([{ model: 'x', total_tokens: 0 }])).toEqual([]);
    expect(modelShares([{ model: 'x', total_tokens: 0, weight: 0 }])).toEqual([]);
    expect(modelShares(null)).toEqual([]);
  });
});

const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;
let models: unknown[] = MODELS;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  models = MODELS;
  globalThis.fetch = vi.fn(async (u: RequestInfo | URL) => {
    const url = String(u);
    const data = url.includes('/api/metrics/model-usage') ? models : [];
    return new Response(JSON.stringify({ success: true, data }), { status: 200 });
  }) as unknown as typeof fetch;
  useAppStore.setState({ activeRange: { type: 'preset', value: 'today' } as never });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

async function mount(): Promise<void> {
  await act(async () => { root.render(<MemoryRouter><HomeLayout /></MemoryRouter>); });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

describe('홈 — 모델별 사용량 카드(K4)', () => {
  it('도넛·요청 타임라인 캔버스가 없고 모델별 막대가 큰 순으로 있다', async () => {
    await mount();
    expect(container.querySelector('#timelineChart')).toBeNull();
    expect(container.querySelector('#typeChart')).toBeNull();
    const card = container.querySelector('[data-home-models]')!;
    expect(card).not.toBeNull();
    const rows = [...card.querySelectorAll('[data-model-row]')];
    expect(rows.map((r) => r.getAttribute('data-model-row'))).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'kimi-k2.6', 'claude-fable-5-2']);
    expect(rows[0].textContent).toContain('60%');
    expect(rows[0].querySelector('.model-bar-fill')!.getAttribute('data-tone')).toBe('opus');
    expect(rows[2].querySelector('.model-bar-fill')!.getAttribute('data-tone')).toBe('other');
    // 머리에 기간(기간 단추를 따른다).
    expect(card.querySelector('.home-card-period')!.textContent).toContain('ui:main.date-filter.today.label');
  });

  it('기록이 없으면 기록 없음 한 줄', async () => {
    models = [];
    await mount();
    const card = container.querySelector('[data-home-models]')!;
    expect(card.querySelectorAll('[data-model-row]').length).toBe(0);
    expect(card.textContent).toContain('ui:empty-state.no-records');
  });
});
