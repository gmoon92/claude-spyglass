/**
 * native-module.test.ts — 네이티브 모듈 열기가 잠깐 거부돼도 그래프가 꺼진 채로 남지 않는다.
 *
 * 왜: 기계가 바쁠 때 네이티브 파일 open() 이 EPERM 으로 거부됐다가 잠시 뒤 되는 일이 있었다. 첫 실패로 굳으면
 *   서버를 다시 띄울 때까지 그래프가 꺼진다.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadNativeModule, type NativeModuleLoader } from '../runtime/native-module';

let warn: ReturnType<typeof spyOn>;
beforeEach(() => { warn = spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { warn.mockRestore(); });

const denied = (message = 'EPERM: operation not permitted, open'): Error => Object.assign(new Error(message), { code: 'EPERM' });

/** step 마다 실패를 정해 두는 로더. 기다린 시간은 모으기만 한다. */
function fakeLoader(steps: { probe?: Error[]; load?: Error[] }) {
  const waits: number[] = [];
  const calls = { probe: 0, load: 0 };
  const next = (kind: 'probe' | 'load') => { const err = steps[kind]?.[calls[kind]++]; if (err) throw err; };
  const loader: NativeModuleLoader = {
    probe: async () => next('probe'),
    load: () => { next('load'); return { loaded: true }; },
    wait: async (ms) => { waits.push(ms); },
  };
  return { loader, waits, calls };
}

describe('loadNativeModule', () => {
  it('열기가 거부되면 간격을 두고 다시 한다', async () => {
    const dlopenDenied = new Error('dlopen(/x/lbugjs.node, 0x0001): tried: (errno=1)');
    const { loader, waits, calls } = fakeLoader({ probe: [denied(), denied()], load: [dlopenDenied] });
    expect(await loadNativeModule(loader)).toEqual({ loaded: true });
    expect(waits).toEqual([500, 500, 500]);
    expect(calls.load).toBe(2); // 거부된 동안은 이벤트 루프를 막는 load 를 부르지 않는다
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('계속 거부되면 20번에서 그만둔다', async () => {
    const { loader, calls } = fakeLoader({ probe: Array.from({ length: 50 }, () => denied()) });
    await expect(loadNativeModule(loader)).rejects.toThrow('EPERM');
    expect(calls.probe).toBe(20);
  });

  it('설치되지 않은 것 같은 다른 실패는 바로 던진다', async () => {
    const { loader, waits } = fakeLoader({ load: [new Error("Cannot find module '@ladybugdb/core'")] });
    await expect(loadNativeModule(loader)).rejects.toThrow('Cannot find module');
    expect(waits).toEqual([]);
  });

  it('실제 모듈을 연다', async () => {
    const native = await loadNativeModule();
    expect(typeof (native.default ?? native).Database).toBe('function');
  }, 30_000);
});

describe('Bun 의 모듈 읽기', () => {
  it('한 번 실패한 require 는 다시 부르면 다시 읽는다 — import 는 실패를 기억한다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'graph-native-'));
    try {
      const failsOnce = (name: string): string => {
        mkdirSync(join(dir, name));
        const file = join(dir, name, 'index.cjs');
        writeFileSync(file, `globalThis.${name} = (globalThis.${name} ?? 0) + 1; if (globalThis.${name} < 2) throw new Error('denied'); module.exports = { ok: true };`);
        return file;
      };
      const required = failsOnce('requiredOnce');
      expect(() => import.meta.require(required)).toThrow('denied');
      expect(import.meta.require(required)).toEqual({ ok: true });

      const imported = failsOnce('importedOnce');
      await expect(import(imported)).rejects.toThrow('denied');
      await expect(import(imported)).rejects.toThrow('denied');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
