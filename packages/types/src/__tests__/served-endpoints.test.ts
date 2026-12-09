/**
 * served-endpoints.test.ts — 이 서버가 받는 주소(Host 검사·Origin 허용 공통 기준) 계약.
 *
 * 단정:
 *   - 서버가 등록한 포트·바인드 주소만 이 서버 주소로 인정한다.
 *   - 등록 전에는 설정값(포트·옛 포트)을 쓴다 — 환경변수로 바꾸면 바로 반영된다.
 *   - 루프백 이름(localhost·127.0.0.1·::1·[::1])은 늘 인정하고, 비슷한 도메인은 인정하지 않는다.
 */

import { afterEach, describe, expect, it } from 'bun:test';
import {
  isServedAddress,
  isServedHostname,
  registerServedEndpoints,
  resetServedEndpoints,
  servedPorts,
} from '../served-endpoints';

const ENV = ['SPYGLASS_PORT', 'SPYGLASS_LEGACY_PORTS'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

afterEach(() => {
  resetServedEndpoints();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('served-endpoints — 포트', () => {
  it('등록 전에는 설정값(포트 + 옛 포트)을 쓴다', () => {
    process.env.SPYGLASS_PORT = '41000';
    process.env.SPYGLASS_LEGACY_PORTS = '41001, 41002';
    expect([...servedPorts()].sort()).toEqual([41000, 41001, 41002]);
  });

  it('옛 포트가 빈 값이면 기본 포트 하나', () => {
    process.env.SPYGLASS_PORT = '41000';
    process.env.SPYGLASS_LEGACY_PORTS = '';
    expect([...servedPorts()]).toEqual([41000]);
  });

  it('서버가 등록하면 실제로 듣는 포트만 쓴다', () => {
    process.env.SPYGLASS_PORT = '41000';
    registerServedEndpoints({ ports: [52000] });
    expect(isServedAddress('127.0.0.1', 52000)).toBe(true);
    expect(isServedAddress('127.0.0.1', 41000)).toBe(false);
  });
});

describe('served-endpoints — 호스트 이름', () => {
  it('루프백 이름은 늘 인정한다', () => {
    for (const h of ['localhost', 'LOCALHOST', '127.0.0.1', '::1', '[::1]', 'localhost.']) {
      expect(isServedHostname(h)).toBe(true);
    }
  });

  it('루프백을 흉내 낸 도메인·다른 주소는 인정하지 않는다(DNS rebinding)', () => {
    for (const h of ['localhost.evil.com', '127.0.0.1.nip.io', 'evil.example', '192.168.0.10', '0.0.0.0']) {
      expect(isServedHostname(h)).toBe(false);
    }
  });

  it('등록된 바인드 주소는 인정한다', () => {
    registerServedEndpoints({ ports: [52000], hostnames: ['192.168.0.10', 'my-mac.local'] });
    expect(isServedHostname('192.168.0.10')).toBe(true);
    expect(isServedHostname('MY-MAC.local')).toBe(true);
    expect(isServedHostname('192.168.0.11')).toBe(false);
  });
});
