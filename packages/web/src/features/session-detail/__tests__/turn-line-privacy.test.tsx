/**
 * 턴 막대 툴팁 가리기(5.0.1 전수 점검에서 찾은 빈틈) — 비활성 턴 줄의 title 이 턴 첫 입력 원문(경로·사용자 이름 포함)을
 * 그대로 보였다. 가리는 중이면 '입력 가림' 별칭으로 바꾼다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TurnLine } from '../TurnSpine';
import { setPrivacyMask } from '../../../lib/privacy-mask';

const TURN = { turn_id: 't1', turn_index: 3, prompt: { preview: 'cd /Users/someone/secret-repo && ls' } } as never;

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  globalThis.__setTestT?.((key) => key);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  act(() => setPrivacyMask(false));
  document.body.innerHTML = '';
});

describe('TurnLine — 가리기', () => {
  it('가리는 중이면 비활성 턴 줄 title 이 원문이 아니라 입력 가림', () => {
    act(() => setPrivacyMask(true));
    act(() => root.render(<TurnLine turn={TURN} isActive={false} />));
    expect(container.querySelector('.turn-line')!.getAttribute('title')).toBe('ui:privacy.input');
  });
  it('가리지 않으면 원문 그대로', () => {
    act(() => root.render(<TurnLine turn={TURN} isActive={false} />));
    expect(container.querySelector('.turn-line')!.getAttribute('title')).toBe('cd /Users/someone/secret-repo && ls');
  });
});
