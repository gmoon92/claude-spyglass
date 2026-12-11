/**
 * cache-hit-copy.test.tsx — 캐시 적중률 문구 두 곳 (5.1 C9 추가, 기획 msg_87f14680d656)
 *
 * 지키는 것:
 *   - 시스템 프롬프트 상세의 값이 % 인 칸 이름은 '캐시 적중' 이 아니라 '캐시 적중률'(syslib.usage-cache).
 *   - 시스템 프롬프트 칩의 [n회 참조] 툴팁(llm-input.ref-count-btn-title)은 가운뎃점으로 이은 한 줄이 아니라 네 줄:
 *     재사용 횟수 / 캐시 적중률 / 누적 입력 / 누르면 무엇을 보나. 줄표·가운데점 없음.
 *   - 툴팁은 data-tip(hooks/use-tooltip TooltipLayer)이고 desc 의 \n 을 줄바꿈으로 그린다 — 실제로 네 줄로 보인다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LANGS, msg } from '../../../test-support/locales';
import { ensureDom } from '../../../test-support/ensure-dom';
import { TooltipLayer } from '../../../hooks/use-tooltip';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k]));

describe('캐시 적중률 문구', () => {
  it('syslib.usage-cache 는 비율 이름이다', () => {
    expect(msg('ko', 'ui:syslib.usage-cache')).toBe('캐시 적중률');
    expect(msg('en', 'ui:syslib.usage-cache')).toBe('Cache hit rate');
    expect(msg('ja', 'ui:syslib.usage-cache')).toBe('キャッシュヒット率');
    expect(msg('zh', 'ui:syslib.usage-cache')).toBe('缓存命中率');
  });

  it('ref-count-btn-title 은 4개 언어 모두 네 줄이고 가운뎃점·줄표가 없다', () => {
    expect(msg('ko', 'ui:llm-input.ref-count-btn-title')!.split('\n')).toEqual([
      '{{count}}회 재사용',
      '캐시 적중률 {{pct}}%',
      '누적 입력 {{tokens}} 토큰',
      '눌러서 재사용과 캐시 상세를 봅니다.',
    ]);
    for (const lang of LANGS) {
      const v = msg(lang, 'ui:llm-input.ref-count-btn-title')!;
      expect(v.split('\n'), lang).toHaveLength(4);
      expect(v, lang).not.toMatch(/[·・—–]/);
      for (const name of ['count', 'pct', 'tokens']) expect(v, `${lang} ${name}`).toContain(`{{${name}}}`);
    }
  });
});

describe('ref-count 툴팁이 화면에서 네 줄로 보인다', () => {
  let host: HTMLElement;
  let root: Root;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });

  it('data-tip 에 넣은 문구가 줄바꿈 셋으로 그려진다', () => {
    const trigger = document.createElement('button');
    trigger.setAttribute('data-tip', fill(msg('ko', 'ui:llm-input.ref-count-btn-title')!, { count: 12, pct: 87, tokens: '1.2M' }));
    document.body.appendChild(trigger);
    act(() => root.render(<TooltipLayer />));
    act(() => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 10, clientY: 10 })); });
    const tip = document.querySelector('.stat-tooltip')!;
    expect(tip.querySelectorAll('br')).toHaveLength(3);
    expect(tip.textContent).toBe('12회 재사용캐시 적중률 87%누적 입력 1.2M 토큰눌러서 재사용과 캐시 상세를 봅니다.');
  });
});
