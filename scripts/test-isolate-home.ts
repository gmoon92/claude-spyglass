/**
 * test-isolate-home.ts — 모든 bun test 실행 전에 HOME 을 임시 폴더로 바꾸는 preload.
 *
 * 왜: 기본 경로가 `~/.spyglass/*` 인 코드가 10곳이 넘는다(DB·그래프 DB·동기화 커서·암호화 키·PID·로그).
 *   경로를 명시하지 않는 테스트(server.test 의 startServer({ port }), storage-graph 의 getDatabase() 등)가
 *   개발자 머신의 실제 운영 DB 를 열고 마이그레이션까지 실행했다 — 2026-12-07 에 병합 전 브랜치의
 *   마이그레이션 074·075 가 운영 DB 에 적용되는 사고로 이어졌다. 경로마다 막으면 또 빠지므로 HOME 자체를 바꾼다.
 *
 * os.homedir() 도 임시 폴더를 준다: 이 함수는 process.env 가 아니라 프로세스의 환경변수를 읽어, process.env.HOME 만 바꾸면
 *   실제 홈을 돌려준다. 서버 테스트가 실제 ~/.spyglass/state/maintenance-state.json 을 고쳐 쓰고 있었다(2026-12-28 실측).
 *   모듈을 바꿔 끼우는 방법은 require 와 Worker 에 닿지 않아, setenv 를 직접 부른다(Windows 는 제외).
 *
 * 연결: 각 패키지 bunfig.toml 의 `[test] preload`. 빠지면 test-isolation.test.ts 가 실패한다.
 * 예외: 실제 HOME 이 꼭 필요한 수동 검증은 `SPYGLASS_TEST_REAL_HOME=1 bun test ...`.
 */

import { dlopen } from 'bun:ffi';
import { mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.env.SPYGLASS_TEST_REAL_HOME !== '1' && !process.env.SPYGLASS_TEST_HOME) {
  const home = mkdtempSync(join(tmpdir(), 'spyglass-test-home-'));
  process.env.SPYGLASS_TEST_ORIGINAL_HOME = process.env.HOME ?? '';
  process.env.SPYGLASS_TEST_HOME = home;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  if (process.platform !== 'win32') setProcessHome(home);
  // 경로 환경변수로 실제 위치를 가리키고 있었다면 함께 끊는다.
  delete process.env.SPYGLASS_DB_PATH;
  delete process.env.SPYGLASS_PATHS_DB_PATH;
  delete process.env.SPYGLASS_HOME;
  delete process.env.SPYGLASS_PATHS_HOME;
  delete process.env.SPGLASS_DB_PATH;
  delete process.env.SPYGLASS_PID_FILE;
  delete process.env.SPYGLASS_DAEMON_LOG;
  delete process.env.CLAUDE_CONFIG_DIR;
}

function setProcessHome(home: string): void {
  const libc = dlopen(process.platform === 'darwin' ? 'libSystem.B.dylib' : 'libc.so.6', {
    setenv: { args: ['cstring', 'cstring', 'int'], returns: 'int' },
  });
  libc.symbols.setenv(Buffer.from('HOME\0'), Buffer.from(`${home}\0`), 1);
  if (homedir() !== home) throw new Error(`Test isolation failed: os.homedir() is still ${homedir()}`);
}
