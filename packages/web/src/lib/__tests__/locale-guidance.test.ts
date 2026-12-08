/**
 * locale-guidance.test.ts — 화면 안내 문구가 실제 화면·사용자 말과 맞는지 지키는 회귀 가드 (A4·A11)
 *
 * 책임:
 *   - 오류율 툴팁의 강조 기준이 화면 코드와 같은지.
 *   - 세션 컨텍스트 차트 툴팁에 구현 세부(마이그레이션·SQL·DB 시드)가 들어가지 않는지.
 *   (프록시 안내문·포트 변경 안내 검사는 해당 설정 화면이 설정 한 장으로 바뀌며 문구째 지워져 뺐다.)
 *
 * 의존성: packages/web/locales/{ko,en,ja,zh}/ui.json 을 파일로 직접 읽는다(i18next 초기화 불필요).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../locales');
const LANGS = ['ko', 'en', 'ja', 'zh'] as const;

type Json = Record<string, unknown>;

function loadUi(lang: string): Json {
  return JSON.parse(readFileSync(join(LOCALES_DIR, lang, 'ui.json'), 'utf8')) as Json;
}

function at(obj: Json, path: string): string {
  const v = path.split('.').reduce<unknown>((o, k) => (o as Json | undefined)?.[k], obj);
  if (typeof v !== 'string') throw new Error(`missing string key: ${path}`);
  return v;
}

describe.each(LANGS)('안내 문구 정합 — %s', (lang) => {
  const ui = loadUi(lang);

  it('오류율 툴팁의 강조 기준은 화면 코드와 같은 1% 다(TimelineMeta.tsx errCardCls)', () => {
    const desc = at(ui, 'stat-tooltip.err.desc');
    expect(desc).toContain('1%');
    expect(desc).not.toContain('5%');
    expect(desc).not.toContain('tool_call');
  });

  it('컨텍스트 차트 툴팁에 구현 세부(마이그레이션·SQL·DB 시드·헤더 토큰)가 없다', () => {
    const desc = at(ui, 'stat-tooltip.context-growth.desc');
    expect(desc).not.toMatch(/Migration|SQL|model_limits|anthropic-beta|context-1m|input_tokens/);
  });
});
