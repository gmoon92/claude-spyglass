/**
 * session-misses-api — 세션 턴별 놓침(5.2, 시안 S20) 계약 테스트.
 * 서버 계약: server routes/session-misses.ts — data { session_id, judged_to, turns[{ turn_id, turn_at, misses[{ doc, doc_id, kind, excerpt }] }] }.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSessionMisses, missesByTurn, parseSessionMisses } from '../session-misses-api';

const raw = {
  session_id: 's1',
  judged_to: 1_765_400_900_000,
  turns: [
    { turn_id: 't31', turn_at: 1_765_400_000_000, misses: [{ doc: 'push', doc_id: 24, kind: 'skill', excerpt: 'git push origin main' }] },
    { turn_id: 't40', turn_at: 1_765_400_500_000, misses: [{ doc: 'commit', doc_id: null, kind: 'skill', excerpt: null }, { doc: 'push', doc_id: 24, kind: 'skill', excerpt: 'git push' }] },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseSessionMisses', () => {
  it('서버 모양 그대로 읽는다', () => {
    expect(parseSessionMisses(raw)).toEqual(raw);
  });

  it('judged_to 가 없거나 숫자가 아니면 null — 판정 전(가짜 0 금지)', () => {
    expect(parseSessionMisses({ ...raw, judged_to: null })!.judged_to).toBeNull();
    expect(parseSessionMisses({ ...raw, judged_to: 'x' })!.judged_to).toBeNull();
  });

  it('놓침이 비었거나 모양이 깨진 턴·놓침은 버린다', () => {
    const d = parseSessionMisses({
      ...raw,
      turns: [
        { turn_id: 'a', turn_at: 1, misses: [] },
        { turn_id: 'b', turn_at: 2, misses: [{ doc: 'push' }, { kind: 'skill' }, { doc: 'commit', kind: 'skill', excerpt: 7 }] },
        { turn_at: 3, misses: [{ doc: 'x', kind: 'skill' }] },
        'junk',
      ],
    })!;
    expect(d.turns).toEqual([{ turn_id: 'b', turn_at: 2, misses: [{ doc: 'commit', doc_id: null, kind: 'skill', excerpt: null }] }]);
  });

  it('turns 가 배열이 아니면 읽지 못함', () => {
    expect(parseSessionMisses({ session_id: 's1', judged_to: 1 })).toBeNull();
    expect(parseSessionMisses(null)).toBeNull();
  });
});

describe('missesByTurn', () => {
  it('턴 ID → 놓친 문서 목록. 놓침 없는 턴은 키가 없다(아무것도 그리지 않는다)', () => {
    const m = missesByTurn(parseSessionMisses(raw)!);
    expect(m.get('t31')).toEqual([{ doc: 'push', doc_id: 24, kind: 'skill', excerpt: 'git push origin main' }]);
    expect(m.get('t40')).toHaveLength(2);
    expect(m.has('t32')).toBe(false);
  });
});

describe('fetchSessionMisses', () => {
  it('세션 ID 를 주소에 넣어 읽는다', async () => {
    const f = vi.fn(async (_url: string) => new Response(JSON.stringify({ success: true, data: raw, meta: { total: 2 } }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    const r = await fetchSessionMisses('a/b c');
    expect(f.mock.calls[0]![0]).toBe('/api/sessions/a%2Fb%20c/misses');
    expect(r).toEqual({ kind: 'ready', data: raw });
  });

  it('계산 중(202)은 computing, 지난 값(stale)은 값과 함께 다시 읽을 시간을 준다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, status: 'computing', retry_after_ms: 1000 }), { status: 202 })));
    expect(await fetchSessionMisses('s1')).toEqual({ kind: 'computing', retryAfterMs: 1000 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, status: 'stale', data: raw, retry_after_ms: 1000 }), { status: 200 })));
    expect(await fetchSessionMisses('s1')).toEqual({ kind: 'ready', data: raw, retryAfterMs: 1000 });
  });

  it('404 는 unavailable(옛 서버 또는 없는 세션), 그 밖의 실패는 unreadable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: 'Session not found' }), { status: 404 })));
    expect(await fetchSessionMisses('s1')).toEqual({ kind: 'unavailable' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    expect(await fetchSessionMisses('s1')).toEqual({ kind: 'unreadable' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await fetchSessionMisses('s1')).toEqual({ kind: 'unreadable' });
  });
});
