/**
 * brand-copies.test.js — 로고의 원본(packages/desktop/brand)과 그 사본이 같다.
 *
 * 왜: 문서의 그림(docs/design/brand)과 탭 아이콘은 원본의 사본이다. 원본만 바꾸고 scripts/build-icons.sh 를 돌리지 않으면
 *   앱과 문서와 탭이 서로 다른 로고를 보인다.
 */
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const SOURCE = path.join(ROOT, 'packages/desktop/brand');
const DOCS = path.join(ROOT, 'docs/design/brand');
const read = (...at) => readFileSync(path.join(...at), 'utf8');

describe('로고의 사본', () => {
  const names = readdirSync(SOURCE).filter((name) => name.endsWith('.svg')).sort();

  it('문서의 그림은 원본과 이름도 내용도 같다', () => {
    expect(names.length).toBeGreaterThan(0);
    expect(readdirSync(DOCS).filter((name) => name.endsWith('.svg')).sort()).toEqual(names);
    for (const name of names) expect({ name, same: read(DOCS, name) === read(SOURCE, name) }).toEqual({ name, same: true });
  });

  it('탭 아이콘은 원본과 같다', () => {
    expect(read(ROOT, 'packages/web/favicon.svg')).toBe(read(SOURCE, 'favicon.svg'));
  });

  // 맥의 sips 는 filter 를 그리지 않고, width 를 이미 적은 SVG 에서는 오류로 멈춘다(scripts/build-icons.sh).
  it('앱과 메뉴 막대의 원본은 sips 가 그릴 수 있는 꼴이다', () => {
    for (const name of names.filter((n) => n !== 'favicon.svg')) {
      const svg = read(SOURCE, name);
      expect({ name, filter: svg.includes('<filter'), size: /<svg [^>]*\b(width|height)=/.test(svg) }).toEqual({ name, filter: false, size: false });
    }
  });

  // 맥은 Template 그림의 짙고 옅음만 읽는다. 다른 색이 섞이면 밝은 막대와 어두운 막대에서 다르게 보인다.
  it('메뉴 막대의 그림은 검정 한 색이다', () => {
    for (const name of names.filter((n) => n.startsWith('tray-'))) {
      expect({ name, colors: [...new Set(read(SOURCE, name).match(/(?<=(?:fill|stroke)=")[^"]+/g))].filter((c) => c !== 'none') }).toEqual({ name, colors: ['#000'] });
    }
  });
});
