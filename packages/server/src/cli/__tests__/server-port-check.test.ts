/**
 * server-port-check — doctor 의 포트 줄이 실제 설정 포트를 보는지.
 *
 * 버그: cli/checks/server.ts 가 포트를 3000 으로 박아 두어, 실제 서버 포트(설정 PORT, 기본 45277)와 무관한
 *   "포트 3000 가용" 을 찍었다. 실제 포트만 보면 spyglass 가 떠 있을 때 늘 "사용 중" 경고가 되므로,
 *   사용 중이면 /health 로 spyglass 인지 확인한다.
 *
 * 단정:
 *  - 기본 대상은 설정 PORT·HOST.
 *  - 비어 있으면 ok(서버 꺼짐), spyglass 가 쓰고 있으면 ok(실행 중), 다른 프로그램이면 warn.
 * 운영 포트를 건드리지 않도록 테스트는 임시 포트를 주입한다.
 */

import { afterEach, describe, expect, it } from 'bun:test';
import { checkServerPort, serverPortTarget } from '../checks/server';
import { HOST, PORT } from '../../runtime/config';
import { initI18n } from '../../i18n';

initI18n('ko');

const servers: Array<{ stop(force?: boolean): void }> = [];
afterEach(() => { while (servers.length) servers.pop()!.stop(true); });

function hold(body: unknown): number {
  const s = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json(body) });
  servers.push(s);
  return s.port!;
}

function freePort(): number {
  const s = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
  const p = s.port!;
  s.stop(true);
  return p;
}

describe('checkServerPort', () => {
  it('기본 대상은 설정 PORT·HOST(3000 아님)', () => {
    expect(serverPortTarget()).toEqual({ port: PORT, host: HOST });
  });

  it('비어 있으면 ok — 서버 꺼짐', async () => {
    const port = freePort();
    const r = await checkServerPort({ port, host: '127.0.0.1' });
    expect(r.status).toBe('ok');
    expect(r.message).toContain(String(port));
  });

  it('spyglass 가 쓰고 있으면 ok — 실행 중', async () => {
    const port = hold({ status: 'ok', service: 'spyglass', version: '4.14.0' });
    const r = await checkServerPort({ port, host: '127.0.0.1' });
    expect(r.status).toBe('ok');
    expect(r.message).toContain(String(port));
    expect(r.message).toContain('spyglass');
  });

  it('다른 프로그램이 쓰고 있으면 warn + 확인 힌트', async () => {
    const port = hold({ hello: 'world' });
    const r = await checkServerPort({ port, host: '127.0.0.1' });
    expect(r.status).toBe('warn');
    expect(r.hint).toContain(String(port));
  });
});
