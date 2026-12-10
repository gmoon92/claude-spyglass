/**
 * locale-order.test.ts — 언어리소스 키 순서 규칙(lib/locale-order.ts).
 *
 * 규칙: 새 키는 파일 끝이 아니라 같은 첫 접두어 묶음 안의 알파벳 자리에 넣는다. 묶음이 없으면 묶음끼리의 알파벳 자리에.
 *   어기면 `bun scripts/sort-locales.ts` 로 맞춘다. 끝에 덧붙이면 동시 브랜치가 같은 줄을 고쳐 rebase 마다 충돌했다.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { compareLocaleKeys, firstOrderViolation, formatLocaleFile, localePrefix, orderLocaleKeys } from '../locale-order';
import { LANGS, LOCALES_DIR, localeKeyOrder } from '../../test-support/locales';

const NAMESPACES = readdirSync(join(LOCALES_DIR, 'ko')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));

describe('규칙 함수', () => {
  it('첫 접두어로 묶고 묶음끼리·묶음 안 모두 코드 포인트 알파벳 순', () => {
    expect(localePrefix('settings-view.sheet.title')).toBe('settings-view');
    expect(localePrefix('plain')).toBe('plain');
    expect(orderLocaleKeys(['ui.b', 'top.z', 'ui.a', 'top-x.a', 'top.a'])).toEqual(['top.a', 'top.z', 'top-x.a', 'ui.a', 'ui.b']);
    // 접두어가 먼저 — 'top' 묶음이 'top-x' 묶음보다 앞(키 전체 비교였다면 'top-x.a' < 'top.a').
    expect(compareLocaleKeys('top.z', 'top-x.a')).toBeLessThan(0);
  });

  it('어긴 첫 자리를 알려 준다', () => {
    expect(firstOrderViolation(['a.a', 'a.b', 'b.a'])).toBeNull();
    expect(firstOrderViolation(['a.b', 'b.a', 'a.c'])).toEqual({ index: 2, prev: 'b.a', key: 'a.c' });
  });

  it('파일 본문 형식 — 값은 그대로, 2칸 들여쓰기, 끝 줄바꿈', () => {
    expect(formatLocaleFile({ 'b.x': '줄\n바꿈 "따옴표"', 'a.y': 'A' })).toBe('{\n  "a.y": "A",\n  "b.x": "줄\\n바꿈 \\"따옴표\\""\n}\n');
    expect(formatLocaleFile({})).toBe('{}\n');
  });
});

describe('언어리소스 파일이 순서 규칙을 지킨다', () => {
  for (const lang of LANGS) {
    for (const ns of NAMESPACES) {
      it(`${lang}/${ns}.json`, () => {
        const v = firstOrderViolation(localeKeyOrder(lang, ns));
        expect(v, v ? `"${v.key}" 가 "${v.prev}" 뒤에 있다 — 같은 접두어 묶음 안 알파벳 자리로 옮기거나 bun scripts/sort-locales.ts` : '').toBeNull();
      });
    }
  }
});
