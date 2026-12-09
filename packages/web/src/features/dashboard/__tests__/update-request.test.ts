/**
 * update-request.test.ts — 업데이트 요청(POST /api/update) 결과 해석 계약(B4).
 *
 * 단정:
 *   - 서버가 "프록시를 쓰는 활성 세션 N개" 로 409 를 주면 세션 수를 돌려준다(화면이 확인을 받는다).
 *   - 확인을 받은 뒤에는 ?confirm-active-sessions=1 을 붙여 다시 부른다.
 *   - 성공·로컬 변경·그 밖의 실패를 구분한다.
 */
import { describe, it, expect } from 'vitest';
import { requestUpdate } from '../update-request';

function fakeFetch(status: number, body: unknown, calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
}

describe('requestUpdate', () => {
  it('활성 세션이 있어 409 면 세션 수를 돌려준다', async () => {
    const r = await requestUpdate(false, fakeFetch(409, { success: false, error: 'active_proxy_sessions', data: { count: 3 } }));
    expect(r).toEqual({ kind: 'active-sessions', count: 3 });
  });

  it('확인 뒤에는 confirm-active-sessions=1 을 붙인다', async () => {
    const calls: string[] = [];
    const r = await requestUpdate(true, fakeFetch(200, { success: true, data: { restarting: true } }, calls));
    expect(calls).toEqual(['/api/update?confirm-active-sessions=1']);
    expect(r).toEqual({ kind: 'restarting' });
  });

  it('처음 부를 때는 확인 값을 붙이지 않는다', async () => {
    const calls: string[] = [];
    await requestUpdate(false, fakeFetch(200, { success: true }, calls));
    expect(calls).toEqual(['/api/update']);
  });

  it('로컬 변경·그 밖의 실패·네트워크 오류를 구분한다', async () => {
    expect(await requestUpdate(false, fakeFetch(409, { success: false, error: 'local_changes' }))).toEqual({ kind: 'local-changes' });
    expect(await requestUpdate(false, fakeFetch(500, { success: false, error: 'pull_failed' }))).toEqual({ kind: 'failed' });
    const boom = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    expect(await requestUpdate(false, boom)).toEqual({ kind: 'failed' });
  });
});
