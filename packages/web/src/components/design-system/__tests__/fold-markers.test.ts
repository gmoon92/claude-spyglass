/**
 * 접힘 표시는 공용 Chevron 하나 — CSS 글자 삼각형과 summary 기본 마커를 남기지 않는다 (5.0.0 #8, 디자이너 4 반복 동작 대조)
 *
 * 화면마다 '▸'(::before)·'▾'·브라우저 기본 ▶ 가 섞여 접힘 모양이 달랐다. CSS 에 글자 삼각형 content 가 다시 생기면 막는다.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CSS_ROOT = join(__dirname, '../../../../assets/css');
function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? cssFiles(p) : n.endsWith('.css') ? [p] : [];
  });
}

describe('접힘 표시 — CSS 글자 삼각형 금지', () => {
  it('content 에 ▸ ▾ ▶ ▼ 를 쓰지 않는다', () => {
    const hits = cssFiles(CSS_ROOT).flatMap((f) =>
      readFileSync(f, 'utf8').split('\n')
        .map((l, i) => [l, i + 1] as const)
        .filter(([l]) => /content:\s*['"][▸▾▶▼]/.test(l))
        .map(([, n]) => `${f.slice(CSS_ROOT.length + 1)}:${n}`),
    );
    expect(hits).toEqual([]);
  });
});
