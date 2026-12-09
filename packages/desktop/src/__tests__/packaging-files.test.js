/**
 * packaging-files.test.js — 패키징(electron-builder.yml files)이 preload.cjs 를 앱에 넣는지.
 *
 * 왜: preload 를 .js → .cjs 로 바꿨다(sandbox preload 는 ESM import 불가). files 패턴이 *.js 만 잡으면
 *   패키징본에서 preload 가 빠져 window.electronAPI 가 없고, 화면 [업데이트] 버튼이 조용히 사라진다.
 * 단정: main.js 가 가리키는 preload 와 메인 진입점이 files 포함 패턴에 걸리고, 제외(!) 패턴에 걸리지 않는다.
 */

import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const pkgRoot = path.resolve(import.meta.dir, '..', '..');
const config = Bun.YAML.parse(readFileSync(path.join(pkgRoot, 'electron-builder.yml'), 'utf8'));

/** electron-builder files 규칙: 포함 패턴 중 하나에 걸리고, 그 뒤 제외(!) 패턴에 걸리지 않으면 들어간다. */
function packaged(file) {
  const patterns = (config.files ?? []).filter((p) => typeof p === 'string');
  const included = patterns.filter((p) => !p.startsWith('!')).some((p) => new Bun.Glob(p).match(file));
  const excluded = patterns.filter((p) => p.startsWith('!')).some((p) => new Bun.Glob(p.slice(1)).match(file));
  return included && !excluded;
}

describe('electron-builder files', () => {
  it('main.js 가 쓰는 preload 파일이 패키징된다', () => {
    const main = readFileSync(path.join(pkgRoot, 'src', 'main', 'main.js'), 'utf8');
    const m = /path\.join\(__dirname, '\.\.', 'preload', '([^']+)'\)/.exec(main);
    expect(m?.[1]).toBe('preload.cjs');
    expect(packaged(`src/preload/${m[1]}`)).toBe(true);
  });

  it('메인 진입점과 업데이트 모듈이 패키징된다', () => {
    for (const f of ['src/main/main.js', 'src/main/auto-updater.js', 'src/main/update-offer.js', 'src/main/update-retry.js']) {
      expect(packaged(f)).toBe(true);
    }
  });

  it('판정 함수 자체 확인 — *.js 만 잡는 패턴이면 .cjs 를 놓친다', () => {
    expect(new Bun.Glob('src/**/*.js').match('src/preload/preload.cjs')).toBe(false);
  });
});
