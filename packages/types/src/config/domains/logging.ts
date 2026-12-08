/**
 * config/domains/logging — 로그·진단 설정(`spyglass.logging.*`). 진단 로그 켜기·폴더·SSE 원문·로그 보존·로그 파일 경로.
 *
 * 책임: 이 도메인의 키·기본값·타입·설명·옛 환경변수 이름만 선언한다.
 * 의존성: ../schema.
 * 호출 흐름: registry.ts → loader.ts → settings.ts 호환층 → server 진단 로거·데몬·로그 정리.
 */

import { defineConfigDomain } from '../schema';

export const loggingConfig = defineConfigDomain({
  prefix: 'logging',
  title: '로그·진단',
  properties: {
    'diag-enabled': { legacyEnv: 'SPYGLASS_DIAG_ENABLED', type: 'flag', description: '1 이면 진단 로그 파일·정보성 콘솔 출력(평문 payload 가 디스크에 남음)' },
    'diag-log-dir': { legacyEnv: 'SPYGLASS_DIAG_LOG_DIR', type: 'path', description: '진단 로그 폴더. 없으면 ~/.spyglass/logs' },
    'diag-raw-sse': { legacyEnv: 'SPYGLASS_DIAG_RAW_SSE', type: 'flag', description: '1 이면 proxy SSE 원문까지 진단 로그에' },
    'raw-log-retention-days': { legacyEnv: 'SPYGLASS_RAW_LOG_RETENTION_DAYS', type: 'int', default: '7', description: '로그 파일 버킷 보존 일수' },
    'server-log': { legacyEnv: 'SPYGLASS_SERVER_LOG', type: 'path', description: '서버 로그 파일 경로 덮어쓰기' },
    'daemon-log': { legacyEnv: 'SPYGLASS_DAEMON_LOG', type: 'path', description: '데몬 stdout/stderr 경로 덮어쓰기' },
  },
});
