/**
 * served-hostnames.test.ts — 바인드 주소별로 Host 검사·Origin 허용에 더할 호스트 이름(config.ts servedHostnamesForBind).
 */

import { describe, it, expect } from 'bun:test';
import { servedHostnamesForBind } from '../config';

const IFACES = {
  lo0: [{ address: '127.0.0.1' }, { address: '::1' }],
  en0: [{ address: '192.168.0.10' }, { address: 'fe80::1' }],
};

describe('servedHostnamesForBind', () => {
  it('루프백 바인드면 더할 것이 없다(루프백은 늘 허용)', () => {
    for (const h of ['127.0.0.1', 'localhost', '::1']) {
      expect(servedHostnamesForBind(h, IFACES, 'My-Mac')).toEqual([]);
    }
  });

  it('특정 주소 바인드면 그 주소만', () => {
    expect(servedHostnamesForBind('192.168.0.10', IFACES, 'My-Mac')).toEqual(['192.168.0.10']);
  });

  it('모든 인터페이스 바인드면 인터페이스 주소 + 컴퓨터 이름(.local 포함)', () => {
    const out = servedHostnamesForBind('0.0.0.0', IFACES, 'My-Mac');
    expect(out).toContain('192.168.0.10');
    expect(out).toContain('fe80::1');
    expect(out).toContain('my-mac');
    expect(out).toContain('my-mac.local');
    expect(out).toContain('0.0.0.0'); // 데스크톱 앱이 설정 주소 그대로 연다
  });
});
