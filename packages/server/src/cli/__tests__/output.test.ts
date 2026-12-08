/**
 * output — doctor 출력 한 줄(log)이 이미 번역된 문구를 그대로 찍는지.
 *
 * 버그: log() 가 받은 문구를 t() 로 한 번 더 넘겨, 개발 모드에서 doctor 의 모든 줄마다
 *   "[i18n] missing key "<번역된 문구>"" 경고가 함께 찍혔다(호출부는 모두 이미 t() 로 번역해서 넘긴다).
 *
 * 단정: log() 는 번역 경고를 내지 않고, 문구·힌트를 바꾸지 않고 출력한다.
 */

import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { log } from '../output';
import { initI18n } from '../../i18n';

initI18n('ko');

const spies: Array<{ mockRestore(): void }> = [];
afterEach(() => { while (spies.length) spies.pop()!.mockRestore(); });

describe('log', () => {
  it('번역된 문구를 다시 번역하지 않는다 — missing key 경고 없음', () => {
    const out = spyOn(console, 'log').mockImplementation(() => {});
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    spies.push(out, warn);
    log('fail', '훅이 등록되지 않았습니다', '설정 화면 > 훅에서 [고치기]를 누르세요');
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('missing key'))).toEqual([]);
    const printed = out.mock.calls.map((c) => String(c[0])).join('\n');
    expect(printed).toContain('훅이 등록되지 않았습니다');
    expect(printed).toContain('→ 설정 화면 > 훅에서 [고치기]를 누르세요');
  });

  it('문구를 번역 키로 다시 해석하지 않는다(NODE_ENV 와 무관한 재현)', () => {
    const out = spyOn(console, 'log').mockImplementation(() => {});
    spies.push(out);
    log('ok', 'doctor.title');
    expect(String(out.mock.calls[0][0])).toContain('doctor.title');
  });
});
