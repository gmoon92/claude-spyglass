/**
 * F07 시작하기(5.0.1) — 기록이 하나도 없는 홈을 3단계 안내로, 첫 기록이 오면 저절로 홈 + 띠 한 번.
 * 기준: 시안 foundation.html?page=home&state=setup(review-v4.js onboarding), 기획 A8,
 *   기획 대장 문구 결정(msg_a42fe374a60a): 2단계·3단계 제목, [연결하기 ›], 띠 '첫 기록이 들어왔습니다', 아래 안내 줄 없음.
 * 보일 조건 = 서버가 받은 기록이 전혀 없음(hooks.lastEventAt·proxy.lastRequestAt 둘 다 null) + 화면에도 세션·요청 0.
 *   오늘만 0건인 기존 사용자에게는 보이지 않는다. 판정 근거가 없는 옛 서버(항목 없음)·상태를 못 읽음도 보이지 않는다.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseStatus, type StatusPayload } from '../../../lib/status-api';
import { statusEnvelope } from '../../../test-support/status-fixture';
import { ensureDom } from '../../../test-support/ensure-dom';
import { gettingStartedView } from '../getting-started';
import { GettingStarted, FirstRecordNotice, useFirstRecordNotice } from '../GettingStarted';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = (k: string): string => k;
type Item = { id: string; level: string; reason: string; fix: string | null; detail: Record<string, unknown> };
function status(patch: (items: Item[]) => void = () => {}): StatusPayload {
  const env = statusEnvelope();
  const items = env.data.items as Item[];
  for (const i of items) {
    if (i.id === 'hooks') i.detail.lastEventAt = null;
    if (i.id === 'proxy') i.detail.lastRequestAt = null;
  }
  patch(items);
  return parseStatus(env.data)!;
}
const hooksNotRegistered = (items: Item[]): void => {
  const h = items.find((i) => i.id === 'hooks')!;
  h.level = 'error'; h.reason = 'not-registered';
};

describe('gettingStartedView — 보일 조건', () => {
  it('받은 기록이 전혀 없고 화면에도 0이면 보인다', () => {
    expect(gettingStartedView(status(), 0, t).show).toBe(true);
  });
  it('훅 기록이 한 번이라도 있으면 보이지 않는다(오늘만 0건인 기존 사용자)', () => {
    expect(gettingStartedView(status((it) => { it.find((i) => i.id === 'hooks')!.detail.lastEventAt = 1; }), 0, t).show).toBe(false);
  });
  it('프록시 기록만 있어도 보이지 않는다', () => {
    expect(gettingStartedView(status((it) => { it.find((i) => i.id === 'proxy')!.detail.lastRequestAt = 1; }), 0, t).show).toBe(false);
  });
  it('화면에 세션·요청이 들어오면 보이지 않는다(상태를 다시 읽기 전에도)', () => {
    expect(gettingStartedView(status(), 1, t).show).toBe(false);
  });
  it('상태를 못 읽었거나 훅·프록시 항목이 없는 옛 서버면 보이지 않는다', () => {
    expect(gettingStartedView(null, 0, t).show).toBe(false);
    expect(gettingStartedView(status((it) => { it.splice(it.findIndex((i) => i.id === 'hooks'), 1); }), 0, t).show).toBe(false);
  });
});

describe('gettingStartedView — 1단계 수집 연결(상태 판정 재사용)', () => {
  it('훅이 정상이면 완료', () => {
    const v = gettingStartedView(status(), 0, t);
    expect(v.hooks.done).toBe(true);
  });
  it('훅이 문제면 상단 줄과 같은 조건 문구와 설정 그 줄로 가는 길', () => {
    const v = gettingStartedView(status(hooksNotRegistered), 0, t);
    expect(v.hooks.done).toBe(false);
    expect(v.hooks.label).toBe('ui:top.cond.hooks.not-registered');
    expect(v.hooks.path).toBe('/settings#hooks');
  });
});

describe('GettingStarted — 화면', () => {
  it('제목과 3단계, 1단계가 문제면 [연결하기]', () => {
    const v = gettingStartedView(status(hooksNotRegistered), 0, t);
    const h = renderToStaticMarkup(<GettingStarted view={v} onGo={() => {}} />);
    expect(h).toContain('ui:getting-started.title');
    expect((h.match(/<li /g) ?? []).length).toBe(3);
    expect(h).toContain('ui:top.cond.hooks.not-registered');
    expect(h).toContain('ui:getting-started.step1.go');
    expect(h).toMatch(/data-step="1"[^>]*class="is-todo"|class="is-todo"[^>]*data-step="1"/);
    expect(h).toContain('ui:getting-started.step2.title');
    expect(h).toContain('ui:getting-started.step2.sub');
    expect(h).toContain('ui:getting-started.step3.title');
    expect(h).toContain('ui:getting-started.step3.sub');
  });
  it('1단계가 정상이면 완료 표시, 버튼 없음, 2단계가 지금 할 일', () => {
    const h = renderToStaticMarkup(<GettingStarted view={gettingStartedView(status(), 0, t)} onGo={() => {}} />);
    expect(h).toContain('ui:getting-started.step1.done');
    expect(h).not.toContain('ui:getting-started.step1.go');
    expect(h).toMatch(/data-step="2"[^>]*class="is-now"|class="is-now"[^>]*data-step="2"/);
  });
  it('아래 안내 줄(로그인 시 시작)은 넣지 않는다 — 앱 확인 창이 맡는다(C1)', () => {
    const h = renderToStaticMarkup(<GettingStarted view={gettingStartedView(status(), 0, t)} onGo={() => {}} />);
    expect(h).not.toContain('steps-note');
  });
});

describe('첫 기록 띠', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: { visible: boolean; dismiss: () => void } | null = null;
  function Probe({ show }: { show: boolean }): null { latest = useFirstRecordNotice(show); return null; }
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('시작하기가 보이다 사라지면 띠를 한 번, 닫으면 끝', () => {
    act(() => root.render(<Probe show />));
    expect(latest?.visible).toBe(false);
    act(() => root.render(<Probe show={false} />));
    expect(latest?.visible).toBe(true);
    act(() => latest?.dismiss());
    expect(latest?.visible).toBe(false);
  });
  it('처음부터 기록이 있으면 띠는 없다', () => {
    act(() => root.render(<Probe show={false} />));
    act(() => root.render(<Probe show={false} />));
    expect(latest?.visible).toBe(false);
  });
  it('띠 문구와 닫기 버튼', () => {
    const h = renderToStaticMarkup(<FirstRecordNotice onClose={() => {}} />);
    expect(h).toContain('ui:getting-started.first-record');
    expect(h).toContain('aria-label="ui:getting-started.dismiss"');
    expect(h).toContain('role="status"');
  });
});
