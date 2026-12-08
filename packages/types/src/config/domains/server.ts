/**
 * config/domains/server — 서버 프로세스 설정(`spyglass.server.*`). 포트·바인드 주소·종료 대기·CORS·언어·기동 보강.
 *
 * 책임: 이 도메인의 키·기본값·타입·설명·옛 환경변수 이름만 선언한다. 해석은 loader.ts 가 한다.
 * 의존성: ../schema(defineConfigDomain).
 * 호출 흐름: registry.ts(CONFIG_DOMAINS) → loader.ts → settings.ts 호환층 → server/runtime/config.ts 등.
 */

import { defineConfigDomain } from '../schema';

/** GLASS 를 전화 키패드로 친 번호(G=4 L=5 A=2 S=7 S=7). IANA 미할당·macOS 임시 포트 범위 밖. */
export const DEFAULT_SPYGLASS_PORT = 45277;

export const serverConfig = defineConfigDomain({
  prefix: 'server',
  title: '서버',
  properties: {
    port: { featured: true, legacyEnv: 'SPYGLASS_PORT', type: 'int', default: String(DEFAULT_SPYGLASS_PORT), description: '서버·proxy 포트. Claude 세션의 ANTHROPIC_BASE_URL 이 이 포트를 가리킨다' },
    host: { legacyEnv: 'SPYGLASS_HOST', type: 'string', default: '127.0.0.1', description: '바인드 주소' },
    'legacy-ports': { legacyEnv: 'SPYGLASS_LEGACY_PORTS', type: 'list', default: '9999', description: '전환 기간에 함께 받는 옛 포트(쉼표 구분). 빈 값이면 끔 — 옛 포트로 띄운 세션이 다 끝난 뒤 비운다' },
    'shutdown-timeout-ms': { legacyEnv: 'SPYGLASS_SHUTDOWN_TIMEOUT_MS', type: 'int', default: '10000', description: '종료 시 진행 중 작업을 기다리는 최대 시간(ms)' },
    'cors-origins': { legacyEnv: 'SPYGLASS_CORS_ORIGINS', type: 'list', description: '추가로 허용할 CORS origin(쉼표 구분). 기본은 로컬 주소만' },
    lang: { legacyEnv: 'SPYGLASS_LANG', type: 'string', description: '서버·TUI 메시지 언어(ko|en). 없으면 시스템 언어' },
    'skip-boot-prereqs': { legacyEnv: 'SPYGLASS_SKIP_BOOT_PREREQS', type: 'flag', description: '1 이면 기동 시 그래프 엔진·웹 빌드 보강을 건너뜀' },
  },
});
