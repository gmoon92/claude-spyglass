/**
 * 왼쪽 요약 칩(사용·미사용·미등록 호출)은 처음 불러오는 동안 0 대신 스켈레톤 — 검증 대장 DH-5(msg_676ee3b9ea38).
 * 0 은 '없음'이라는 값이라, 아직 모르는 동안 보이면 빈 결과로 읽힌다(CON-019). 이미 행이 있으면 다시 읽는 동안 숫자를 둔다.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MetaDocsSummaryCards } from '../MetaDocsSummaryCards';

const noop = (): void => {};

describe('MetaDocsSummaryCards — 불러오는 중', () => {
  it('행이 없고 불러오는 중이면 숫자 자리가 스켈레톤(0 이 보이지 않음)', () => {
    const h = renderToStaticMarkup(<MetaDocsSummaryCards rows={[]} loading onSelectDisplay={noop} />);
    expect(h).not.toMatch(/meta-docs-summary-card-value[^>]*>0</);
    expect((h.match(/class="sk sk-line--inline"/g) ?? []).length).toBe(3);
    expect(h).toContain('aria-busy="true"');
  });
  it('불러오기가 끝나면 0 도 숫자로', () => {
    const h = renderToStaticMarkup(<MetaDocsSummaryCards rows={[]} onSelectDisplay={noop} />);
    expect(h).toMatch(/meta-docs-summary-card-value[^>]*>0</);
    expect(h).not.toContain('sk-line--inline');
  });
  it('이미 행이 있으면 다시 읽는 동안에도 숫자를 둔다', () => {
    const h = renderToStaticMarkup(<MetaDocsSummaryCards rows={[{ id: 1, type: 'skill', name: 'a', invocations: 2 }]} loading onSelectDisplay={noop} />);
    expect(h).not.toContain('sk-line--inline');
    expect(h).toMatch(/meta-docs-summary-card-value[^>]*>1</);
  });
});
