/**
 * config/domains/paths — 파일·폴더 위치 설정(`spyglass.paths.*`). 데이터 루트·DB·마이그레이션·PID·웹 정적 파일.
 *
 * 책임: 이 도메인의 키·기본값·타입·설명·옛 환경변수 이름만 선언한다.
 *   `home` 은 application.yml 자신이 그 아래(`<home>/config/`)에 있으므로 envOnly — 환경변수로만 바꾼다.
 * 의존성: ../schema.
 * 호출 흐름: registry.ts → loader.ts(configHome 이 home 을 직접 읽음) → settings.ts 호환층 → storage/server 경로 계산.
 */

import { defineConfigDomain } from '../schema';

export const pathsConfig = defineConfigDomain({
  prefix: 'paths',
  title: '경로',
  properties: {
    home: { legacyEnv: 'SPYGLASS_HOME', type: 'path', envOnly: true, description: 'spyglass 데이터 루트. 없으면 ~/.spyglass' },
    'db-path': { legacyEnv: 'SPYGLASS_DB_PATH', type: 'path', description: 'SQLite DB 경로. 없으면 <home>/spyglass.db' },
    'migrations-root': { legacyEnv: 'SPYGLASS_MIGRATIONS_ROOT', type: 'path', description: '마이그레이션 SQL 폴더(데스크톱 번들용)' },
    'pid-file': { legacyEnv: 'SPYGLASS_PID_FILE', type: 'path', description: '데몬 PID 파일. 없으면 ~/.spyglass/server.pid' },
    'web-root': { legacyEnv: 'SPYGLASS_WEB_ROOT', type: 'path', description: '웹 정적 파일 폴더. 없으면 packages/web/dist' },
  },
});
