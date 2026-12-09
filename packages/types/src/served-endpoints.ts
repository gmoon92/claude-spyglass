/**
 * served-endpoints.ts — 이 spyglass 서버가 받는 주소(호스트 이름·포트)의 단일 출처.
 *
 * 책임:
 *   "이 요청이 정말 이 서버를 향한 것인가" 를 두 곳이 같은 기준으로 판단하게 한다.
 *   - Host 검사(DNS rebinding 차단, server runtime/origin-guard.ts): Host 헤더가 이 서버 주소가 아니면 거절.
 *   - Origin 허용(CORS·쓰기 출처 검사, cors.ts): 이 서버가 내준 화면(같은 주소)만 허용.
 *   예전엔 localhost 계열이면 포트를 보지 않아, 같은 PC 의 다른 개발 서버 페이지(localhost:3000 등)가
 *   대화 기록을 읽고 POST 도 할 수 있었다.
 *
 * 주소:
 *   - 호스트 이름: 루프백(localhost·127.0.0.1·::1) + 서버가 등록한 바인드 주소(루프백이 아닐 때).
 *   - 포트: 서버가 실제로 듣는 포트(기본 포트 + 옛 포트). 서버가 등록하기 전(테스트·CLI)에는
 *     설정값(spyglass.server.port·legacy-ports)을 쓴다.
 *
 * 의존성: ./settings(포트 설정값)
 *
 * 호출 흐름:
 *   server runtime/lifecycle.ts::startServer → registerServedEndpoints(실제 포트·바인드 주소)
 *   cors.ts::resolveAllowedOrigin → isServedAddress
 *   server runtime/origin-guard.ts::rejectForeignRequest → isServedAddress(Host 헤더)
 */

import { setting, settingInt } from './settings';

/** 어떤 설정에서도 받는 루프백 이름. URL.hostname 은 IPv6 대괄호를 벗긴 형태(::1)를 준다. */
const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '::1'];

interface Registered {
  ports: Set<number>;
  hostnames: Set<string>;
}

let registered: Registered | null = null;

/** 대괄호·대소문자·끝의 점을 정리한 호스트 이름(비교용). */
function normalizeHostname(h: string): string {
  return h.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
}

/**
 * 서버가 기동하면서 실제로 듣는 포트와 추가로 받는 호스트 이름(루프백이 아닌 바인드 주소)을 알린다.
 * 다시 부르면 덮어쓴다.
 */
export function registerServedEndpoints(e: { ports: number[]; hostnames?: string[] }): void {
  registered = {
    ports: new Set(e.ports.filter((p) => Number.isInteger(p) && p > 0)),
    hostnames: new Set((e.hostnames ?? []).map(normalizeHostname).filter((h) => h.length > 0)),
  };
}

/** 등록을 지운다(테스트용). 이후엔 설정값 기준으로 돌아간다. */
export function resetServedEndpoints(): void {
  registered = null;
}

/** 이 서버가 받는 포트 — 등록값, 없으면 설정값(기본 포트 + 옛 포트). */
export function servedPorts(): Set<number> {
  if (registered) return registered.ports;
  const ports = new Set<number>();
  const primary = settingInt('SPYGLASS_PORT');
  if (primary && primary > 0) ports.add(primary);
  for (const part of (setting('SPYGLASS_LEGACY_PORTS') ?? '').split(',')) {
    const n = parseInt(part.trim(), 10);
    if (Number.isFinite(n) && n > 0) ports.add(n);
  }
  return ports;
}

/** 이 서버 주소로 인정하는 호스트 이름인가(루프백 + 등록된 바인드 주소). */
export function isServedHostname(hostname: string): boolean {
  const h = normalizeHostname(hostname);
  if (LOOPBACK_HOSTNAMES.includes(h)) return true;
  return registered?.hostnames.has(h) ?? false;
}

/**
 * 호스트 이름 + 포트가 이 서버 주소인가.
 * @param port 숫자 포트. URL 에 포트가 없으면 호출자가 스킴 기본값(80)을 넘긴다.
 */
export function isServedAddress(hostname: string, port: number): boolean {
  return isServedHostname(hostname) && servedPorts().has(port);
}
