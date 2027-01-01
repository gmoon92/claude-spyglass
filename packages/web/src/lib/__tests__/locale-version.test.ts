/** locale-version.test.ts — 새 빌드가 브라우저에 저장된 옛 문구를 쓰지 않게, 문구 주소에 내용 값이 붙는다 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18next from '../i18n';
import { localeVersion } from '../../../locale-version';

const LOCALES_DIR = resolve(__dirname, '../../../locales');

describe('문구를 읽는 주소', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function requestedUrls(): Promise<string[]> {
    const fetchMock = vi.fn(async (_url: string) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    await i18next.reloadResources(['ko'], ['ui']);
    return fetchMock.mock.calls.map(([url]) => url);
  }

  it('빌드가 넣은 값이 붙는다', async () => {
    vi.stubGlobal('__LOCALE_VERSION__', 'abc123');
    expect(await requestedUrls()).toEqual(['/locales/ko/ui.json?v=abc123']);
  });

  it('값이 없는 개발 서버에서는 파일 주소 그대로 읽는다', async () => {
    expect(await requestedUrls()).toEqual(['/locales/ko/ui.json']);
  });
});

describe('문구 내용으로 만든 값', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'locale-version-'));
    cpSync(LOCALES_DIR, dir, { recursive: true });
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('문구가 같으면 같고, 한 언어의 한 문구만 바뀌어도 달라진다', () => {
    const before = localeVersion(LOCALES_DIR);
    expect(localeVersion(dir)).toBe(before);

    const file = join(dir, 'zh/common.json');
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
    writeFileSync(file, JSON.stringify({ ...words, [Object.keys(words)[0]]: '바뀐 문구' }));
    expect(localeVersion(dir)).not.toBe(before);
  });
});
