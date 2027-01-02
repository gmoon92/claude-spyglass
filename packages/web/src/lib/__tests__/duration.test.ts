// 걸린 시간의 글: 일본어에서 수와 단위가 떨어지지 않는다
import { afterEach, expect, it, vi } from 'vitest';

const lang = vi.hoisted(() => ({ now: 'ja' }));
vi.mock('../i18n-utils', async (load) => ({ ...(await load<typeof import('../i18n-utils')>()), getLocale: () => lang.now }));

import { spentText } from '../../components/panels/hook-tools/hook-words';
import { sizeName } from '../../components/panels/this-computer/computer-rows';
import { tookName } from '../../components/panels/ToolsPanel';
import { tookText } from '../../features/talks/talks-words';
import { lastedText } from '../duration';

const MINUTE = 60_000;
afterEach(() => { lang.now = 'ja'; });

it('일본어는 수와 단위를 붙인다. 걸린 시간을 적는 자리가 모두 같다', () => {
  expect([lastedText(47 * MINUTE), lastedText(2 * 60 * MINUTE), tookText(11_000), tookText(74_000), tookName(11_000), spentText(1_500)])
    .toEqual(['47分', '2時間', '11秒', '1分 14秒', '11秒', '1.5秒']);
  expect(lastedText(3 * 1440 * MINUTE)).toBe('3日');
});

it('파일의 크기는 그대로 띄운다', () => {
  expect(sizeName(12e6)).toBe('12 MB');
});

it.each([['ko', '47분', '1분 14초'], ['en', '47 minutes', '1m 14s'], ['zh', '47分钟', '1分钟 14秒']])('나머지 언어는 그대로다: %s', (now, long, short) => {
  lang.now = now;
  expect([lastedText(47 * MINUTE), tookText(74_000)]).toEqual([long, short]);
});
