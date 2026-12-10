/**
 * upstream-env.test.ts — upstream 주소는 부를 때마다 환경변수를 읽는다.
 *
 * 버그: `UPSTREAM_URL` 이 모듈을 읽을 때 `ANTHROPIC_UPSTREAM_URL` 을 한 번만 읽었다. 같은 프로세스에서 먼저 도는 테스트
 *   (server.test.ts → index → runtime/dispatch → proxy)가 기본값으로 굳히면, 뒤 테스트가 가짜 upstream 을 env 로 지정해도
 *   무시되고 **실제 https://api.anthropic.com 으로 인증 없이 POST** 했다(rate-limit-persist 가 전체 실행에서만 실패).
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { defaultUpstreamUrl, selectUpstreamUrl } from '../upstream';

const keys = ['ANTHROPIC_UPSTREAM_URL', 'MOONSHOT_UPSTREAM_URL', 'CUSTOM_UPSTREAMS'] as const;
const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of keys) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('upstream 주소', () => {
  it('모듈을 읽은 뒤 바꾼 ANTHROPIC_UPSTREAM_URL 도 바로 쓴다(끝 / 는 뗀다)', () => {
    process.env.ANTHROPIC_UPSTREAM_URL = 'http://127.0.0.1:1111/';
    expect(selectUpstreamUrl('claude-haiku-5-5')).toBe('http://127.0.0.1:1111');
    expect(defaultUpstreamUrl()).toBe('http://127.0.0.1:1111');
    process.env.ANTHROPIC_UPSTREAM_URL = 'http://127.0.0.1:2222';
    expect(selectUpstreamUrl(null)).toBe('http://127.0.0.1:2222');
  });

  it('없으면 Anthropic 기본값', () => {
    delete process.env.ANTHROPIC_UPSTREAM_URL;
    expect(selectUpstreamUrl('claude-opus-5-5')).toBe('https://api.anthropic.com');
  });

  it('kimi-·CUSTOM_UPSTREAMS 도 부를 때 읽는다', () => {
    process.env.MOONSHOT_UPSTREAM_URL = 'http://127.0.0.1:3333/anthropic/';
    process.env.CUSTOM_UPSTREAMS = 'glm-=http://127.0.0.1:4444, bad, =x';
    expect(selectUpstreamUrl('kimi-k2')).toBe('http://127.0.0.1:3333/anthropic');
    expect(selectUpstreamUrl('glm-4.6')).toBe('http://127.0.0.1:4444');
    expect(selectUpstreamUrl('claude-x')).toBe(defaultUpstreamUrl());
  });
});
