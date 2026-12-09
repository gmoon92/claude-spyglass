/**
 * friction-badges.test.tsx — 세션 상세 마찰 신호 배지 회귀 테스트 (ux-clarity F2)
 *
 * 재현한 문제:
 *  - 서버는 /api/friction 으로 "같은 도구 연속 실패"·"권한 거부" 를 세어 주지만 화면 어디에도 보이지 않았다.
 *    세션이 같은 도구 실패를 반복하며 헛돌아도 세션 상세에서 알 수 없었다.
 *
 * 검증 핵심:
 *  - parseFriction: 응답 모양 정규화, 이 세션의 연속 실패만, 권한 거부 수.
 *  - FrictionBadgesView: 신호가 없으면 아무것도 그리지 않는다. 연속 실패는 최대 2개, 권한 거부는 1개.
 *    마지막 오류문은 툴팁에만 넣고, 가리기가 켜져 있으면 툴팁에서도 뺀다(경로가 섞일 수 있음).
 *  - FrictionBadges: 세션을 고르면 session_id·from=0 으로 한 번 읽고, 실패하면 조용히 숨는다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { parseFriction, type SessionFriction } from '../../../lib/friction-api';
import { FrictionBadges, FrictionBadgesView } from '../FrictionBadges';
import koSession from '../../../../locales/ko/session.json';
import enSession from '../../../../locales/en/session.json';
import jaSession from '../../../../locales/ja/session.json';
import zhSession from '../../../../locales/zh/session.json';

ensureDom();

beforeEach(() => {
  globalThis.__setTestT?.((key, vars) => (vars ? `${key}(${JSON.stringify(vars)})` : key));
});

const SID = 'sess-1';
const RAW = {
  window: { from: 0, to: null },
  totals: { tool_failures: 7, interrupts: 0, permission_requests: 2, permission_denied: 2, stop_failures: 0, compactions: 0 },
  by_session: [{ session_id: SID, tool_failures: 7, interrupts: 0, permission_requests: 2, permission_denied: 2, stop_failures: 0, compactions: 0, last_event_at: 5 }],
  top_failing_tools: [
    { tool_name: 'Bash', failures: 4, interrupts: 0, last_error: 'cd /Users/someone/secret: No such file', last_at: 4 },
    { tool_name: 'Edit', failures: 3, interrupts: 0, last_error: null, last_at: 3 },
  ],
  repeated_failures: [
    { session_id: SID, tool_name: 'Bash', streak: 4, first_at: 1, last_at: 4 },
    { session_id: SID, tool_name: 'Edit', streak: 3, first_at: 1, last_at: 3 },
    { session_id: SID, tool_name: 'Read', streak: 3, first_at: 1, last_at: 2 },
    { session_id: 'other', tool_name: 'Grep', streak: 9, first_at: 1, last_at: 2 },
  ],
};

describe('parseFriction', () => {
  it('이 세션의 연속 실패와 권한 거부 수, 도구별 마지막 오류문', () => {
    const f = parseFriction(RAW, SID) as SessionFriction;
    expect(f.repeats.map((r) => r.tool)).toEqual(['Bash', 'Edit', 'Read']);
    expect(f.repeats[0]).toMatchObject({ tool: 'Bash', streak: 4, lastError: 'cd /Users/someone/secret: No such file' });
    expect(f.permissionDenied).toBe(2);
  });
  it('모양이 틀리면 null', () => {
    expect(parseFriction(null, SID)).toBeNull();
    expect(parseFriction({ totals: 1 }, SID)).toBeNull();
  });
});

describe('FrictionBadgesView', () => {
  const f = parseFriction(RAW, SID) as SessionFriction;
  const K = 'session:session-detail.friction';

  it('신호가 없으면 아무것도 그리지 않는다', () => {
    const html = renderToStaticMarkup(<FrictionBadgesView friction={{ repeats: [], permissionDenied: 0 }} masked={false} />);
    expect(html).toBe('');
  });

  it('연속 실패는 많은 순 최대 2개 + 권한 거부 1개', () => {
    // React 는 글자 노드의 " 를 &quot; 로 바꾼다 — t stub 의 JSON 변수 표기를 비교하려고 되돌린다.
    const html = renderToStaticMarkup(<FrictionBadgesView friction={f} masked={false} />).replace(/&quot;/g, '"');
    expect(html).toContain(`${K}.repeat({"tool":"Bash","count":4})`);
    expect(html).toContain(`${K}.repeat({"tool":"Edit","count":3})`);
    expect(html).not.toContain('"tool":"Read"');
    expect(html).toContain(`${K}.denied({"count":2})`);
    expect(html.match(/data-friction=/g)?.length).toBe(3);
  });

  it('마지막 오류문은 툴팁에만, 가리기가 켜지면 툴팁에서도 뺀다', () => {
    const open = renderToStaticMarkup(<FrictionBadgesView friction={f} masked={false} />);
    expect(open).toContain(`${K}.repeat-tip-error`);
    expect(open).toContain('No such file');
    const masked = renderToStaticMarkup(<FrictionBadgesView friction={f} masked />);
    expect(masked).not.toContain('/Users/someone');
    expect(masked).toContain(`${K}.repeat-tip`);
  });
});

describe('FrictionBadges — 읽기', () => {
  const realFetch = globalThis.fetch;
  let container: HTMLDivElement;
  let root: Root;
  const urls: string[] = [];
  beforeEach(() => {
    urls.length = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    globalThis.fetch = realFetch;
  });
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  };
  const mock = (res: () => Response): void => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return res();
    }) as unknown as typeof fetch;
  };

  it('세션의 전체 기간을 한 번 읽어 배지를 그린다', async () => {
    mock(() => new Response(JSON.stringify({ success: true, data: RAW }), { status: 200 }));
    await act(async () => { root.render(<FrictionBadges sessionId={SID} />); });
    await flush();
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/api/friction?');
    expect(urls[0]).toContain(`session_id=${SID}`);
    expect(urls[0]).toContain('from=0');
    expect(container.querySelectorAll('[data-friction]').length).toBe(3);
  });

  it('세션이 없으면 읽지 않고, 실패하면 조용히 숨는다', async () => {
    mock(() => new Response('boom', { status: 500 }));
    await act(async () => { root.render(<FrictionBadges sessionId={null} />); });
    await flush();
    expect(urls).toHaveLength(0);
    await act(async () => { root.render(<FrictionBadges sessionId={SID} />); });
    await flush();
    expect(urls).toHaveLength(1);
    expect(container.innerHTML).toBe('');
  });
});

describe('문구 — 4개 언어', () => {
  it.each([['ko', koSession], ['en', enSession], ['ja', jaSession], ['zh', zhSession]] as const)('%s', (_l, s) => {
    const f = (s as any)['session-detail'].friction;
    for (const k of ['aria', 'repeat', 'repeat-tip', 'repeat-tip-error', 'denied', 'denied-tip']) expect(f?.[k], k).toBeTruthy();
    expect(f.repeat).toContain('{{tool}}');
    expect(f.repeat).toContain('{{count}}');
    expect(f['repeat-tip-error']).toContain('{{error}}');
    expect(f.denied).toContain('{{count}}');
  });
});
