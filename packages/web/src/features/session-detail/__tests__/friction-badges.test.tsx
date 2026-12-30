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
import { FRICTION_CAUSE_KINDS, parseFriction, type SessionFriction } from '../../../lib/friction-api';
import { FrictionBadges, FrictionBadgesView } from '../FrictionBadges';
import { LANGS, loadLocale, under } from '../../../test-support/locales';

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
  it.each(LANGS)('%s', (lang) => {
    const f = under(loadLocale(lang, 'session'), 'session-detail.friction');
    for (const k of ['aria', 'repeat', 'repeat-tip', 'repeat-tip-error', 'denied', 'denied-tip']) expect(f?.[k], k).toBeTruthy();
    expect(f.repeat).toContain('{{tool}}');
    expect(f.repeat).toContain('{{count}}');
    expect(f['repeat-tip-error']).toContain('{{error}}');
    expect(f.denied).toContain('{{count}}');
  });
});

// 5.0.0 S6(디자이너 4 대조 conv-28a5-1440): 같은 도구가 다른 때 두 번 4번 연속 실패하면 서버가 묶음을 둘 주고,
// 머리에 'Bash 4번 연속 실패' 배지가 똑같이 두 개 나란히 섰다. 같은 신호는 하나로, 횟수는 ×N 으로.
describe('같은 도구 연속 실패 묶음 합치기', () => {
  const twice = {
    ...RAW,
    repeated_failures: [
      { session_id: SID, tool_name: 'Bash', streak: 4, first_at: 10, last_at: 14 },
      { session_id: SID, tool_name: 'Bash', streak: 4, first_at: 1, last_at: 4 },
      { session_id: SID, tool_name: 'Bash', streak: 3, first_at: 20, last_at: 23 },
      { session_id: SID, tool_name: 'Edit', streak: 3, first_at: 1, last_at: 3 },
    ],
  };
  it('parseFriction 은 도구마다 한 줄 — 가장 긴 연속 횟수와 묶음 수(runs)', () => {
    const f = parseFriction(twice, SID) as SessionFriction;
    expect(f.repeats.map((r) => [r.tool, r.streak, r.runs])).toEqual([['Bash', 4, 3], ['Edit', 3, 1]]);
  });
  it('배지는 도구마다 하나, 묶음이 여럿이면 ×N 과 툴팁 설명', () => {
    const html = renderToStaticMarkup(<FrictionBadgesView friction={parseFriction(twice, SID) as SessionFriction} masked={false} />);
    expect(html.match(/data-friction="repeat"/g)).toHaveLength(2);
    expect(html).toContain('<span class="detail-friction-runs">×3</span>');
    expect(html).toMatch(/repeat-runs-tip\(\{&quot;count&quot;:3\}\)/);
    // 묶음이 하나뿐인 Edit 에는 ×N 이 없다.
    expect(html.match(/detail-friction-runs/g)).toHaveLength(1);
  });
});

describe('처방 카드', () => {
  const K = 'session:session-detail.friction';
  const LINE = 'ls: /Users/someone/secret: No such file or directory';
  const withCause = (cause: unknown): SessionFriction => parseFriction({
    ...RAW,
    repeated_failures: [{ session_id: SID, tool_name: 'Bash', streak: 4, first_at: 1, last_at: 4, cause }],
  }, SID) as SessionFriction;
  const known = withCause({ kind: 'missing-path', count: 3, line: LINE });
  let container: HTMLDivElement;
  let root: Root;
  const copied: string[] = [];
  beforeEach(() => {
    copied.length = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s: string) => { copied.push(s); } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const open = (friction: SessionFriction, masked = false): void => {
    act(() => root.render(<FrictionBadgesView friction={friction} masked={masked} onShowRequests={() => {}} />));
    act(() => { container.querySelector<HTMLElement>('[data-friction="repeat"]')!.click(); });
  };
  const copy = async (): Promise<void> => {
    await act(async () => { container.querySelector<HTMLButtonElement>('.detail-friction-copy button')!.click(); });
  };

  it('까닭을 알면 무슨 일·흔한 원인·할 일 세 줄과 근거 오류를 보인다', () => {
    open(known);
    expect([...container.querySelectorAll('.detail-friction-remedy dd')].map((d) => d.textContent)).toEqual([
      `${K}.remedy.missing-path.what({"streak":4,"count":3})`,
      `${K}.remedy.missing-path.why({"streak":4,"count":3})`,
      `${K}.remedy.missing-path.todo({"streak":4,"count":3})`,
    ]);
    expect(container.querySelector('.detail-friction-error')?.textContent).toContain(LINE);
  });

  it('까닭을 모르거나 화면이 모르는 유형이면 처방 없이 마지막 오류만 보인다', () => {
    for (const cause of [null, undefined, { kind: 'brand-new', count: 3, line: LINE }]) {
      open(withCause(cause));
      expect(container.querySelector('.detail-friction-remedy')).toBeNull();
      expect(container.querySelector('.detail-friction-error')?.textContent).toContain(`${K}.last-error`);
      act(() => root.render(null));
    }
  });

  it('[메시지 복사]는 부탁하는 글과 근거 오류를 함께 복사하고 결과를 알린다', async () => {
    open(known);
    await copy();
    expect(copied).toHaveLength(1);
    expect(copied[0]).toContain(`${K}.remedy.missing-path.ask`);
    expect(copied[0]).toContain(LINE);
    expect(container.querySelector('[role="status"]')?.textContent).toBe(`${K}.remedy.copied`);
  });

  it('가리기가 켜지면 화면과 복사한 글 모두에 오류 원문이 없다', async () => {
    open(known, true);
    await copy();
    expect(container.innerHTML).not.toContain('someone');
    expect(copied[0]).toContain(`${K}.remedy.missing-path.ask`);
    expect(copied[0]).not.toContain('someone');
  });

  it.each(LANGS)('까닭마다 문구가 다 있다 — %s', (lang) => {
    const f = under(loadLocale(lang, 'session'), 'session-detail.friction.remedy');
    for (const kind of FRICTION_CAUSE_KINDS) {
      for (const part of ['label', 'why', 'todo']) expect(f[`${kind}.${part}`], `${kind}.${part}`).toBeTruthy();
      expect(f[`${kind}.what`]).toMatch(/\{\{streak\}\}[\s\S]*\{\{count\}\}|\{\{count\}\}[\s\S]*\{\{streak\}\}/);
      expect(f[`${kind}.ask`]).toContain('{{count}}');
    }
  });
});
