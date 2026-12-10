/**
 * install-probe.test.ts — brew keg 버전(M3)·tap 버전(M7) 읽기.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { brewKegVersion, fetchTapVersion, homebrewPrefix, parseTapVersion } from '../install-probe';

let dir: string | null = null;
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = null; });

describe('brew 설치 버전', () => {
  it('실행 파일이 Cellar 안이면 그 접두사', () => {
    expect(homebrewPrefix('/opt/homebrew/Cellar/spyglass/4.16.1/libexec/spyglass-bin', [])).toBe('/opt/homebrew');
  });

  it('Cellar 밖이면 brew 위치에서 — 없으면 null', () => {
    expect(homebrewPrefix('/usr/bin/bun', [])).toBeNull();
  });

  it('opt/spyglass 링크가 가리키는 keg 버전 — revision 은 뗀다', () => {
    dir = mkdtempSync(join(tmpdir(), 'probe-'));
    mkdirSync(join(dir, 'Cellar/spyglass/4.16.2_1'), { recursive: true });
    mkdirSync(join(dir, 'opt'));
    symlinkSync('../Cellar/spyglass/4.16.2_1', join(dir, 'opt/spyglass'));
    expect(brewKegVersion(dir)).toBe('4.16.2');
  });

  it('링크가 없으면 null', () => {
    dir = mkdtempSync(join(tmpdir(), 'probe-'));
    expect(brewKegVersion(dir)).toBeNull();
    expect(brewKegVersion(null)).toBeNull();
  });
});

describe('tap 버전', () => {
  it('Formula 의 version 줄', () => {
    expect(parseTapVersion('class Spyglass < Formula\n  desc "x"\n  version "4.16.2"\n')).toBe('4.16.2');
    expect(parseTapVersion('no version')).toBeNull();
  });

  it('brew 는 Formula, packaged 는 Cask 를 읽고 git 은 읽지 않는다', async () => {
    const urls: string[] = [];
    const fake = (async (u: string) => { urls.push(String(u)); return new Response('  version "4.16.2"\n'); }) as unknown as typeof fetch;
    expect(await fetchTapVersion('brew', fake)).toBe('4.16.2');
    expect(await fetchTapVersion('packaged', fake)).toBe('4.16.2');
    expect(await fetchTapVersion('git', fake)).toBeNull();
    expect(urls.map((u) => u.split('/HEAD/')[1])).toEqual(['Formula/spyglass.rb', 'Casks/spyglass-app.rb']);
  });

  it('실패하면 null — 막지 않는다', async () => {
    const down = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    const nf = (async () => new Response('', { status: 404 })) as unknown as typeof fetch;
    expect(await fetchTapVersion('brew', down)).toBeNull();
    expect(await fetchTapVersion('brew', nf)).toBeNull();
  });
});
