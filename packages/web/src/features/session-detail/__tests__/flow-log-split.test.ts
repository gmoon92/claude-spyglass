/**
 * 흐름 탭 높이 나눔 — 5.2 최종 검증 F5 재현.
 *
 * 증상: 1440×900·768·390 에서 .log-pane 높이가 0 이라 고른 턴의 요청 행이 안 보였다.
 *   flow-pane 이 `flex: 0 0 auto` 로 줄지 않고, 턴 목록(최대 40vh)+도구 줄+머리줄이 #turnUnifiedBody 를 다 썼다.
 * 고친 뒤: log-pane 은 기준 크기 0 + 최소 높이를 갖고, 모자라는 높이는 flow-pane 안의 턴 목록만 줄어 진다.
 * jsdom 은 레이아웃을 계산하지 않으므로 turn-view.css 의 규칙 자체를 확인한다.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../../../assets/css/turn-view.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** 셀렉터가 정확히 같은 규칙 블록들의 선언을 합친다(뒤에 오는 선언이 이긴다). */
function decls(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    if (m[1].trim() !== selector) continue;
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
    }
  }
  return out;
}

/** 최소 높이는 :root 의 값으로 두고 상세 칸 최소 높이 계산과 함께 쓴다 — 그 값으로 풀어서 본다. */
const resolve = (v: string): string => v.replace(/var\((--[\w-]+)\)/g, (_, name: string) => decls(':root')[name] ?? '');

describe('흐름 탭 높이 나눔(F5)', () => {
  it('flow-pane 은 높이가 모자라면 줄어든다', () => {
    const d = decls('.flow-pane');
    expect(d.flex).toBe('0 1 auto');
    expect(d['min-height']).toBe('0');
  });

  it('log-pane 은 기준 크기 0 으로 남은 공간을 갖고, 최소 높이가 0 이 아니다', () => {
    const d = decls('.log-pane');
    expect(d.flex).toBe('1 1 0');
    expect(d['min-height']).toBeDefined();
    expect(d['min-height']).not.toBe('0');
    expect(resolve(d['min-height'])).toMatch(/rem|px|vh/);
  });

  it('flow-pane 안에서 줄어드는 것은 턴 목록뿐이고, 목록은 스스로 스크롤한다', () => {
    expect(decls('.flow-pane > :not(.turn-list)')['flex-shrink']).toBe('0');
    const list = decls('.turn-list');
    expect(list.flex).toBe('0 1 auto');
    expect(list['overflow-y']).toBe('auto');
    expect(resolve(list['min-height'])).toMatch(/rem|px/);
    expect(list['max-height']).toBe('40vh');
  });
});
