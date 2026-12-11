/**
 * storage-text-value-font.test.tsx — 저장 공간 값 칸에서 숫자가 아닌 값은 본문 글꼴 (5.1 C9, 501 검증 경미 1)
 *
 * 배경: 값 칸이 모두 고정폭 숫자 글꼴(--font-data)이라 '아직 정리 전' 같은 글자 값의 글자 사이가 벌어졌다.
 * 지키는 것: 글자 값(valueKey)에는 storage-kv-value--text 가 붙고, 그 규칙은 본문 글꼴을 쓴다. 숫자 값(value)은 그대로.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { StorageSection } from '../StorageSection';
import type { StorageRow } from '../storage-logic';

const t = ((k: string) => k) as never;
const row = (id: string, rest: Partial<StorageRow>): StorageRow => ({ id, labelKey: `l.${id}`, value: null, valueKey: null, sub: null, tone: null, ...rest });

describe('저장 공간 글자 값 글꼴', () => {
  it('글자 값 칸에만 --text 표지가 붙는다', () => {
    const h = renderToStaticMarkup(
      <StorageSection t={t} loading={false} failed={false} rows={{ main: [row('used', { value: '824.9 MB' }), row('last-cleanup', { valueKey: { key: 'k.not-cleaned' } })], detail: [] }} />,
    );
    expect(h).toMatch(/data-storage-row="used"[^]*?class="storage-kv-value"/);
    expect(h).toMatch(/data-storage-row="last-cleanup"[^]*?class="storage-kv-value storage-kv-value--text"/);
  });
  it('--text 규칙은 본문 글꼴', () => {
    const css = readFileSync(join(__dirname, '../../../../assets/css/settings-view.css'), 'utf8');
    expect(css).toMatch(/\.storage-kv-value--text\s*\{[^}]*font-family:\s*var\(--font-ui\)/);
  });
});
