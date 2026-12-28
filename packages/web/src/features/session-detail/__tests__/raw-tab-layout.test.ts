/**
 * 원본 탭 배치 — 대화 원문이 칸의 주인이다 (5.2 최종 검증 F7)
 *
 * 재현한 문제: 원본 탭(#detailLlmInputView)에 라이브러리 표(S25)를 같이 넣자 대화 원문(.chat-room) 높이가 0 이 됐다.
 *   llm-input-chat.css 가 chat 뷰에서 .llm-input-body 를 flex:1(기본 크기 0)로 두어 남는 높이만 받는데,
 *   라이브러리 표가 칸을 다 써서 남는 높이가 없었다(1440×900·1600 모두 0, 대화·전문/원본 전환이 안 보임).
 * 검증(jsdom 은 배치를 재지 않으므로 CSS 규칙으로): 이 칸 안에서 대화 쪽은 줄지 않고(flex 0 0 auto) 넓은 폭에서 칸 높이를 갖고,
 *   라이브러리 표·이동 줄도 줄지 않아 아래로 이어진다. 칸은 스크롤한다.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(__dirname, '../../../../assets/css/default-view.css'), 'utf8');
/** 선택자 하나의 선언 블록(여러 번 나오면 이어 붙임) — @media 안 블록도 잡는다. */
function decl(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\>#:]/g, '\\$&');
  return [...css.matchAll(new RegExp(`(?:^|\\n|\\}|,)\\s*${esc}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join(';');
}

describe('원본 탭 — 대화 원문이 칸 높이를 갖는다(F7)', () => {
  it('대화 쪽(.llm-input-body)은 이 칸에서 줄지 않는다 — 기본 0 으로 남는 높이만 받지 않는다', () => {
    expect(decl('#detailLlmInputView > .llm-input-body')).toMatch(/flex:\s*0 0 auto/);
  });
  it('넓은 폭에서 대화 원문은 칸 높이(아래 이동 줄 44px 를 뺀 만큼)를 갖는다', () => {
    const block = /@media \(min-width: 1081px\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(block).toContain('#detailLlmInputView > .llm-input-body:has(.chat-room)');
    expect(block).toMatch(/height:\s*calc\(100% - 44px\)/);
    expect(decl('#detailLlmInputView > .detail-syslib-jump')).toMatch(/height:\s*44px/);
  });
  it('라이브러리 표는 줄지 않고 아래로 이어지며 칸이 스크롤한다', () => {
    expect(decl('#detailLlmInputView > .detail-syslib')).toMatch(/flex:\s*0 0 auto/);
    expect(decl('#detailLlmInputView')).toMatch(/overflow-y:\s*auto/);
  });
  it('넓은 폭에서 머리는 늘 한 줄이다 — 칩이 뒤늦게 붙어도 대화가 아래로 밀리지 않는다', () => {
    const head = readFileSync(join(__dirname, '../../../../assets/css/llm-input.css'), 'utf8');
    const block = /@media \(min-width: 1081px\)\s*\{([\s\S]*?)\n\}/.exec(head)?.[1] ?? '';
    expect(block).toMatch(/\.llm-input-abar \{ flex-wrap: nowrap; \}/);
    expect(block).toMatch(/\.llm-input-abar-meta \{[^}]*flex-wrap: nowrap; overflow: hidden/); // 넘치면 접히지 않고 줄어든다
    expect(block).toMatch(/\.llm-input-abar-search \{ flex-basis: \d+px; \}/);
    expect(/:not\(([^)]*)\) \{ flex-shrink: 0; \}/.exec(block)?.[1]).not.toContain('abar-search'); // 검색 칸은 줄지 않는다
    expect(block).toMatch(/\.llm-input-abar-proxy-scope \{[^}]*text-overflow: ellipsis/);
  });
});
