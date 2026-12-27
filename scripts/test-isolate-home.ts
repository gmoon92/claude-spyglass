/**
 * test-isolate-home.ts — 모든 bun test 실행 전에 HOME 을 임시 폴더로 바꾸는 preload.
 *
 * 왜: 기본 경로가 `~/.spyglass/*` 인 코드가 10곳이 넘는다(DB·그래프 DB·동기화 커서·암호화 키·PID·로그).
 *   경로를 명시하지 않는 테스트(server.test 의 startServer({ port }), storage-graph 의 getDatabase() 등)가
 *   개발자 머신의 실제 운영 DB 를 열고 마이그레이션까지 실행했다 — 2026-12-07 에 병합 전 브랜치의
 *   마이그레이션 074·075 가 운영 DB 에 적용되는 사고로 이어졌다. 경로마다 막으면 또 빠지므로 HOME 자체를 바꾼다.
 *
 * 연결: 각 패키지 bunfig.toml 의 `[test] preload`. 빠지면 test-isolation.test.ts 가 실패한다.
 * 예외: 실제 HOME 이 꼭 필요한 수동 검증은 `SPYGLASS_TEST_REAL_HOME=1 bun test ...`.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.env.SPYGLASS_TEST_REAL_HOME !== '1' && !process.env.SPYGLASS_TEST_HOME) {
  const home = mkdtempSync(join(tmpdir(), 'spyglass-test-home-'));
  process.env.SPYGLASS_TEST_ORIGINAL_HOME = process.env.HOME ?? '';
  process.env.SPYGLASS_TEST_HOME = home;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  // 경로 환경변수로 실제 위치를 가리키고 있었다면 함께 끊는다.
  delete process.env.SPYGLASS_DB_PATH;
  delete process.env.SPYGLASS_PATHS_DB_PATH;
  delete process.env.SPYGLASS_HOME;
  delete process.env.SPYGLASS_PATHS_HOME;
  delete process.env.SPGLASS_DB_PATH;
  delete process.env.SPYGLASS_PID_FILE;
  delete process.env.SPYGLASS_DAEMON_LOG;
}
