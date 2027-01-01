/**
 * docs-links.test.ts — 디자인·기획·개발 글이 서로를 바르게 가리키는지 본다.
 *
 * 왜: 기능 번호(T01, K05 …)로 세 곳의 글을 잇는다. 파일을 옮기거나 지우면 링크가 말없이 끊긴다.
 * 보는 곳: docs/design, docs/product, docs/development. 끊긴 링크, 200줄을 넘는 글, 쓴 사람의 컴퓨터 경로.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '../../../..');
const AREAS = ['docs/design', 'docs/product', 'docs/development'];
const MAX_LINES = 200;

const pages = AREAS.filter((area) => existsSync(path.join(ROOT, area))).flatMap((area) =>
  readdirSync(path.join(ROOT, area), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md'))
    .map((name) => path.join(area, name)),
);

/** 코드 블록과 백틱 안의 글은 링크가 아니다. */
function linksOf(text: string): string[] {
  const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  return [...prose.matchAll(/\]\(<?([^)>\s]+)>?(?:\s+"[^"]*")?\)/g)].map((m) => m[1]!);
}

function brokenLinks(page: string): string[] {
  return linksOf(readFileSync(path.join(ROOT, page), 'utf8'))
    .filter((link) => !/^(https?:|mailto:|#)/.test(link))
    .filter((link) => !existsSync(path.resolve(ROOT, path.dirname(page), decodeURIComponent(link.split('#')[0]!))))
    .map((link) => `${page} → ${link}`);
}

describe('디자인·기획·개발 글', () => {
  test('끊긴 링크가 없다', () => {
    expect(pages.flatMap(brokenLinks)).toEqual([]);
  });

  test('한 장은 200줄을 넘지 않는다', () => {
    const long = pages.filter((page) => readFileSync(path.join(ROOT, page), 'utf8').split('\n').length > MAX_LINES);
    expect(long).toEqual([]);
  });

  test('쓴 사람의 컴퓨터 경로가 없다', () => {
    const local = pages.filter((page) => /\/(Users|home)\/[a-z]/i.test(readFileSync(path.join(ROOT, page), 'utf8')));
    expect(local).toEqual([]);
  });

  test('링크를 읽는 법: 코드 안의 것은 세지 않는다', () => {
    expect(linksOf('[a](b.md) `[c](d.md)` ![그림](images/e.png "제목")\n```\n[f](g.md)\n```')).toEqual(['b.md', 'images/e.png']);
  });
});
