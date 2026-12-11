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
const TARBALL = 'scripts/build-release-tarball.sh';

describe('배포판 훅 동봉 — SPYGLASS_HOOKS_ROOT', () => {
  // 디렉토리 규약: <HOOKS_ROOT>/spyglass-collect.sh + <HOOKS_ROOT>/settings.hooks.full.json
  //   DMG  : Resources/app/hooks          (server-process.js 가 주입)
  //   brew : opt_share/spyglass/hooks     (Formula 가 주입. 업그레이드에도 바뀌지 않는 opt 경로 —
  //          이 경로가 ~/.claude/settings.json 에 기록되므로 버전이 든 Cellar 경로를 쓰면 업그레이드 뒤 훅이 끊긴다)

  it('DMG: electron-builder 가 훅 스크립트와 프로필을 app/hooks 로 동봉한다', () => {
    const cfg = Bun.YAML.parse(read(BUILDER));
    const hooks = cfg.extraResources.filter((r) => r.to === 'app/hooks');
    const shipped = hooks.flatMap((r) => (r.filter ?? []).map((f) => `${r.from}/${f}`));
    expect(shipped).toContain('../../hooks/spyglass-collect.sh');
    expect(shipped).toContain('../../docs/examples/settings.hooks.full.json');
  });

  it('DMG: 서버 child 에 SPYGLASS_HOOKS_ROOT=Resources/app/hooks 를 주입한다', () => {
    expect(read(SERVER_PROCESS)).toContain("SPYGLASS_HOOKS_ROOT: path.join(process.resourcesPath, 'app', 'hooks')");
  });

  it('DMG: 서버 child 에 SPYGLASS_APP_BUNDLE=띄운 앱 번들 경로를 주입한다(앱을 지우면 서버가 스스로 내려감, 5.1 C2)', () => {
    // App Translocation 임시 경로면 appBundlePath 가 null — 주입하지 않는다(5.0.2 동작 그대로)
    expect(read(SERVER_PROCESS)).toContain('...(bundle ? { SPYGLASS_APP_BUNDLE: bundle } : {})');
  });

  it('brew: tarball 이 share/spyglass/hooks 에 훅 스크립트와 프로필을 넣는다', () => {
    const s = read(TARBALL);
    expect(s).toContain('mkdir -p "$STAGE_DIR/share/spyglass/hooks"');
    expect(s).toContain('cp hooks/spyglass-collect.sh docs/examples/settings.hooks.full.json "$STAGE_DIR/share/spyglass/hooks/"');
  });

  it('brew: Formula 가 SPYGLASS_HOOKS_ROOT 를 opt 경로로 주입한다(Cellar 버전 경로 아님)', () => {
    const f = read(FORMULA);
    expect(f).toContain('SPYGLASS_HOOKS_ROOT:      opt_share/"spyglass/hooks"');
    expect(f).toContain('(share/"spyglass").install Dir["share/spyglass/*"]');
  });

  it('동봉 원본 파일이 저장소에 있다', () => {
    expect(() => read('hooks/spyglass-collect.sh')).not.toThrow();
    expect(() => JSON.parse(read('docs/examples/settings.hooks.full.json'))).not.toThrow();
  });
});

describe('배포판 주입 env — 죽은 설정 없음', () => {
  for (const file of [SERVER_PROCESS, FORMULA, BUILDER]) {
    it(`${file} 에 SPYGLASS_GRAPH_MODE 가 없다`, () => {
      expect(read(file)).not.toContain('SPYGLASS_GRAPH_MODE');
    });
  }
});
