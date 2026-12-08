/**
 * packaging-env.test.js — 배포판(DMG·brew)이 서버에 주입하는 환경과 동봉 자원의 회귀 가드
 *
 * 배포 설정 파일을 텍스트로 읽어 검사한다(빌드·electron 실행 없음).
 *   - packages/desktop/src/main/server-process.js : DMG 앱이 서버 child 에 주입하는 env
 *   - tap-template/Formula/spyglass.rb            : brew wrapper 가 주입하는 env·install 블록
 *   - packages/desktop/electron-builder.yml       : DMG 동봉 자원(extraResources)
 *
 * 단정:
 *   - 서버가 읽지 않는 SPYGLASS_GRAPH_MODE 를 어디서도 주입하지 않는다(v4.3.x 에서 그래프 모드 개념 제거,
 *     판마다 다른 값(off·shadow)만 남아 "판마다 동작이 다르다" 는 오해를 만들었다).
 */

import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '../../../..');
const read = (rel) => readFileSync(resolve(ROOT, rel), 'utf8');

const SERVER_PROCESS = 'packages/desktop/src/main/server-process.js';
const FORMULA = 'tap-template/Formula/spyglass.rb';
const BUILDER = 'packages/desktop/electron-builder.yml';

describe('배포판 주입 env — 죽은 설정 없음', () => {
  for (const file of [SERVER_PROCESS, FORMULA, BUILDER]) {
    it(`${file} 에 SPYGLASS_GRAPH_MODE 가 없다`, () => {
      expect(read(file)).not.toContain('SPYGLASS_GRAPH_MODE');
    });
  }
});
