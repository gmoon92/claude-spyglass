/**
 * 서버 런타임 설정 — application.yml(spyglass.server.*·paths.*)에서 PORT/HOST/DB_PATH/shutdown deadline 결정.
 *
 * 변경 이유: 환경변수 키·기본값·디폴트 설정 변경 시 한 곳만 수정.
 *
 * 사용처:
 *  - PORT/HOST/DB_PATH: lifecycle.startServer
 *  - SHUTDOWN_TIMEOUT_MS: daemon.gracefulShutdown(guard) + lifecycle.stopServer(awaitInFlight)
 */

import { getDefaultDbPath } from '@spyglass/storage';
import { DEFAULT_SPYGLASS_PORT, config, resolveSetting, type SettingKey } from '@spyglass/types';

/** 기본 포트 — 단일 출처는 @spyglass/types settings(45277, GLASS 키패드). */
export const DEFAULT_PORT = DEFAULT_SPYGLASS_PORT;

/**
 * 설정값 + 구철자 별칭(consistency-hardening P2.1).
 *
 * 값은 settings(환경변수 > ~/.spyglass/config/application.yml > 기본값)에서 읽는다.
 * 구버전은 `SPGLASS_*`(오타 — Y 누락)를 썼으므로, 신철자가 환경변수·설정 파일 어디에도 없을 때만
 * 구철자 환경변수를 하위 호환으로 본다. 우선순위: 신철자 env > 설정 파일 > 구철자 env > 기본값.
 */
export function withLegacyAlias(key: SettingKey): string | undefined {
  const r = resolveSetting(key);
  // 환경변수·설정 파일에 신철자가 있으면 그것. 없을 때만 구철자 환경변수, 그다음 기본값.
  if (r.source === 'env' || r.source === 'file') return r.value;
  const legacy = process.env[key.replace('SPYGLASS_', 'SPGLASS_')];
  return legacy && legacy.length > 0 ? legacy : r.value;
}

const parsedPort = parseInt(withLegacyAlias('SPYGLASS_PORT') ?? `${DEFAULT_PORT}`, 10);
// 잘못된 PORT 값(비숫자 → NaN)은 기본 포트로 폴백 — Bun.serve 기동 에러 방지.
export const PORT = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_PORT;
export const HOST = withLegacyAlias('SPYGLASS_HOST') || '127.0.0.1';
export const DB_PATH = withLegacyAlias('SPYGLASS_DB_PATH') || getDefaultDbPath();

/**
 * 함께 받는 옛 포트(spyglass.server.legacy-ports, 기본 없음 — 4.16.0 에서 9999 를 뺐다). 실행 중인 Claude 세션은 시작할 때 받은
 * ANTHROPIC_BASE_URL(옛 포트)을 계속 쓰므로, 포트를 바꿔도 그 세션들이 끊기지 않게 한다.
 * PORT 와 같거나 잘못된 값은 뺀다.
 */
export const LEGACY_PORTS: number[] = config.server.legacyPorts
  .map((v) => parseInt(v, 10))
  .filter((n, i, a) => Number.isFinite(n) && n > 0 && n !== PORT && a.indexOf(n) === i);

/** loopback(루프백) 주소 집합 — 이 외의 바인딩은 외부 노출 경고 대상. */
export const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/** host 가 loopback 이 아니면 true — non-loopback 바인딩 경고 판정용. */
export function isNonLoopbackHost(host: string): boolean {
  return !LOOPBACK_HOSTS.has(host);
}

/** 모든 인터페이스에 바인딩하는 주소. */
const WILDCARD_HOSTS = new Set(['0.0.0.0', '::', '[::]', '']);

/**
 * 바인드 주소 → Host 검사·Origin 허용에 더할 호스트 이름(루프백은 늘 허용이라 넣지 않는다).
 *   - 루프백: 없음
 *   - 특정 주소(192.168.0.10 등): 그 주소
 *   - 모든 인터페이스(0.0.0.0·::): 이 PC 의 인터페이스 주소 전부 + 컴퓨터 이름(.local 포함) + 바인드 주소 자체
 *     — 같은 네트워크의 다른 PC 가 IP 나 이름으로 화면을 연다. 데스크톱 앱은 설정 주소(0.0.0.0)를 그대로 연다.
 * @param interfaces 테스트 주입용(os.networkInterfaces() 형태). @param machineName 테스트 주입용(os.hostname()).
 */
export function servedHostnamesForBind(
  host: string,
  interfaces: Record<string, Array<{ address: string }> | undefined> = require('os').networkInterfaces(),
  machineName: string = require('os').hostname(),
): string[] {
  if (LOOPBACK_HOSTS.has(host)) return [];
  if (!WILDCARD_HOSTS.has(host)) return [host];
  const out = new Set<string>(host ? [host] : []);
  for (const list of Object.values(interfaces)) for (const a of list ?? []) out.add(a.address);
  const name = machineName.toLowerCase();
  if (name) {
    out.add(name);
    if (!name.endsWith('.local')) out.add(`${name}.local`);
  }
  return [...out];
}

/**
 * graceful shutdown deadline (ms).
 *  - daemon: SIGTERM/SIGINT 핸들러의 guard timer
 *  - lifecycle: awaitInFlight() 최대 대기
 *  - 기본 10초(spyglass.server.shutdown-timeout-ms) — proxy 응답 평균 + dev UX 절충.
 */
export const SHUTDOWN_TIMEOUT_MS = config.server.shutdownTimeoutMs;
