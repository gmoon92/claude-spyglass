/**
 * install-layout — 설치 형태(git·brew·packaged)와 git 판 소스 위치를 한 곳에서 정하는지.
 *
 * 배경(B6): git 판의 소스 위치를 process.cwd() 로 정했다. 서버를 저장소 밖에서 띄우면(데스크톱 dev 는 cwd 를 넘기지 않고,
 *   `bun run <repo>/packages/server/src/index.ts start` 를 다른 폴더에서 실행) 훅 경로·업데이트가 엉뚱한 폴더를 가리켰다.
 *   채널 판별도 version.ts(config)·boot-prereqs(env 직접) 두 갈래였다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeChannel, resolveUpdateChannel, sourceRoot } from '../install-layout';

describe('normalizeChannel', () => {
  it('brew·packaged 는 그대로, 나머지·없음은 git', () => {
    expect(normalizeChannel('brew')).toBe('brew');
    expect(normalizeChannel('packaged')).toBe('packaged');
    expect(normalizeChannel('git')).toBe('git');
    expect(normalizeChannel(undefined)).toBe('git');
    expect(normalizeChannel('')).toBe('git');
    expect(normalizeChannel('desktop')).toBe('git');
  });
});

describe('resolveUpdateChannel', () => {
  const saved = process.env.SPYGLASS_UPDATE_CHANNEL;
  afterEach(() => {
    if (saved === undefined) delete process.env.SPYGLASS_UPDATE_CHANNEL;
    else process.env.SPYGLASS_UPDATE_CHANNEL = saved;
  });

  it('배포판이 주입한 SPYGLASS_UPDATE_CHANNEL 을 따른다', () => {
    process.env.SPYGLASS_UPDATE_CHANNEL = 'brew';
    expect(resolveUpdateChannel()).toBe('brew');
    process.env.SPYGLASS_UPDATE_CHANNEL = 'packaged';
    expect(resolveUpdateChannel()).toBe('packaged');
    delete process.env.SPYGLASS_UPDATE_CHANNEL;
    expect(resolveUpdateChannel()).toBe('git');
  });
});

describe('sourceRoot', () => {
  const cwd = process.cwd();
  let tmp = '';
  beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'spyglass-install-layout-')); });
  afterEach(() => {
    process.chdir(cwd);
    rmSync(tmp, { recursive: true, force: true });
  });

  it('저장소 루트(서버 진입점이 있는 곳)를 가리킨다', () => {
    expect(existsSync(join(sourceRoot(), 'packages', 'server', 'src', 'index.ts'))).toBe(true);
    expect(existsSync(join(sourceRoot(), 'hooks', 'spyglass-collect.sh'))).toBe(true);
  });

  it('서버를 띄운 폴더(cwd)와 상관없다', () => {
    const before = sourceRoot();
    process.chdir(tmp);
    expect(sourceRoot()).toBe(before);
  });
});
