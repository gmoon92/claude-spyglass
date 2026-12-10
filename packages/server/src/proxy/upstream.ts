/**
 * proxy 모듈 — upstream 라우팅 + 포워딩 헤더
 *
 * 책임:
 *  - request body의 model에 따라 어느 외부 API로 포워딩할지 결정 (Anthropic / Moonshot / 커스텀)
 *  - 클라이언트 → upstream 포워딩 시 hop-by-hop 헤더 제거
 *
 * 환경변수:
 *  - ANTHROPIC_UPSTREAM_URL: 기본 Anthropic 대상 (기본 https://api.anthropic.com)
 *  - MOONSHOT_UPSTREAM_URL : kimi-* 모델용 (기본 https://api.moonshot.ai/anthropic)
 *  - CUSTOM_UPSTREAMS      : "prefix1=url1,prefix2=url2" 형식의 추가 매핑
 *  - forward 헤더 덤프는 다른 정보성 로그와 같은 스위치(SPYGLASS_DIAG_ENABLED)를 따른다.
 *
 * 외부 노출 (proxy 내부 전용):
 *  - selectUpstreamUrl(model) : 모델 prefix → upstream URL
 *  - buildForwardHeaders(req) : hop-by-hop 제거된 헤더 생성
 *  - defaultUpstreamUrl()     : 기본값 (handler에서 비교용)
 *
 * 환경변수는 **부를 때마다** 읽는다. 예전엔 모듈을 읽을 때 한 번만 읽어, 같은 프로세스에서 먼저 이 모듈을 불러온
 *   테스트가 기본값으로 굳히면 뒤 테스트의 가짜 upstream 지정이 무시되고 실제 Anthropic API 로 요청이 나갔다.
 *   요청마다 문자열 몇 개를 읽는 비용이라 캐시하지 않는다.
 *
 * 의존성: @spyglass/storage#logVerbose (게이트 SSoT)
 */

import { isVerboseLogging, logVerbose } from '@spyglass/storage';

/** 기본 upstream — ANTHROPIC_UPSTREAM_URL(끝 / 제거), 없으면 Anthropic. */
export function defaultUpstreamUrl(): string {
  return (process.env.ANTHROPIC_UPSTREAM_URL || 'https://api.anthropic.com').replace(/\/$/, '');
}

/**
 * 모델 prefix → 커스텀 upstream URL 매핑.
 * 첫 매칭 prefix를 사용. 매칭 없으면 기본 upstream.
 */
function customUpstreams(): Array<{ prefix: string; url: string }> {
  return [
    {
      prefix: 'kimi-',
      url: (process.env.MOONSHOT_UPSTREAM_URL || 'https://api.moonshot.ai/anthropic').replace(/\/$/, ''),
    },
    ...(process.env.CUSTOM_UPSTREAMS || '')
      .split(',')
      .filter(Boolean)
      .map((entry) => {
        const [prefix, url] = entry.split('=');
        return { prefix: prefix.trim(), url: url?.trim() || '' };
      })
      .filter((e) => e.prefix && e.url),
  ];
}

/**
 * model 이름의 prefix가 매칭되는 첫 커스텀 upstream URL을 반환.
 * 매칭 없거나 model이 null이면 기본 upstream.
 */
export function selectUpstreamUrl(model: string | null): string {
  if (model) {
    for (const { prefix, url } of customUpstreams()) {
      if (model.startsWith(prefix)) return url;
    }
  }
  return defaultUpstreamUrl();
}

/**
 * RFC 7230 hop-by-hop 헤더 — proxy가 통과시키지 말아야 할 헤더 목록.
 */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'host',
]);

/**
 * 클라이언트 요청 헤더에서 hop-by-hop을 제거한 forwarding용 헤더를 생성.
 */
export function buildForwardHeaders(req: Request): Headers {
  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase())) headers.set(key, value);
  });
  if (isVerboseLogging()) {
    const obj: Record<string, string> = {};
    headers.forEach((v, k) => { obj[k] = v; });
    logVerbose('[PROXY] Request headers:', obj);
  }
  return headers;
}
