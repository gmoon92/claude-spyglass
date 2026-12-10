/**
 * 설정 줄 문구 가드 (5.0.0 설정 최소안 ①, 개발 대장 검토) — 한 칸에 정보 하나.
 *
 * 설정 줄은 값·설명 두 칸이다. 값이나 설명 한 칸 안에서 두 정보를 줄표(—)나 가운데점(·)으로 잇지 않는다 —
 * 두 번째 정보는 설명 칸으로 옮기거나 뺀다. 4개 언어의 settings-view.sheet.* 와 설정 줄 문구로 쓰는 status.* 를 본다.
 *  - status.version.update-available 은 상단 줄 문구다. 설정 버전 줄은 settings-view.sheet.version.* 전용 키를 쓴다(sheet-logic versionLine).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANGS, loadLocale } from '../../../test-support/locales';

const NOT_SETTINGS = new Set(['status.version.update-available']);

describe('설정 줄 문구 — 줄표·가운데점으로 두 정보를 잇지 않는다', () => {
  for (const lang of LANGS) {
    it(lang, () => {
      const d = loadLocale(lang) as Record<string, string>;
      const bad = Object.entries(d)
        .filter(([k]) => (k.startsWith('settings-view.sheet.') || k.startsWith('status.')) && !NOT_SETTINGS.has(k))
        .filter(([, v]) => v.includes('—') || v.includes(' · '))
        .map(([k]) => k);
      expect(bad).toEqual([]);
    });
  }
});

describe('설정 줄 격자 — 연결·저장 공간이 같은 x 에서 값을 시작한다(개발 대장 검토 2)', () => {
  const css = readFileSync(join(__dirname, '../../../../assets/css/settings-view.css'), 'utf8');
  const columns = (selector: string): string => {
    const block = css.slice(css.indexOf(`${selector} {`));
    return /grid-template-columns:\s*([^;]+);/.exec(block)?.[1].trim() ?? '';
  };
  it('두 줄 모두 빈 아이콘 칸 18px + 같은 이름 칸 변수로 시작하고 간격이 같다', () => {
    expect(columns('.sheet-line')).toMatch(/^18px var\(--settings-label-col\) /);
    expect(columns('.storage-kv-row')).toMatch(/^18px var\(--settings-label-col\) /);
    const gap = (selector: string) => /column-gap:\s*([^;]+);/.exec(css.slice(css.indexOf(`${selector} {`)))?.[1].trim();
    expect(gap('.storage-kv-row')).toBe(gap('.sheet-line'));
  });
  it('저장 공간 값은 고정폭 숫자(데이터 글꼴 + 숫자 폭, 5.0.1 대조 ST5), 이름은 흐린 글, 보조 줄 이름은 꺾지 않는다', () => {
    const value = css.slice(css.indexOf('.storage-kv-value {'), css.indexOf('}', css.indexOf('.storage-kv-value {')));
    expect(value).toContain('font-family: var(--font-data)');
    expect(value).toContain('tabular-nums');
    expect(css).toMatch(/\.storage-kv-label \{[^}]*color: var\(--text-3\)/);
    expect(css).not.toContain('.storage-kv-value--good');
    expect(css).toMatch(/\.storage-kv-row--secondary \.storage-kv-label \{[^}]*white-space: nowrap/);
  });
});
