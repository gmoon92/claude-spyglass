/**
 * native-module.ts — `@ladybugdb/core` 네이티브 모듈 열기
 *
 * 책임:
 *   파일 열기가 잠깐 거부(EPERM)되면 간격을 두고 다시 연다. 기계가 바쁠 때 18MB 네이티브 파일의 open() 이 거부됐다가
 *   잠시 뒤 되는 일이 있었는데, 첫 실패로 굳으면 서버를 다시 띄울 때까지 그래프가 꺼진다.
 *
 * 디자인 결정:
 *   - `import()` 가 아니라 `require` 로 연다. Bun 은 실패한 import 를 기억해, 같은 프로세스에서는 다시 불러도(뒤이은 require 도)
 *     같은 오류만 준다. require 는 실패를 기억하지 않는다.
 *   - 모듈을 읽기 전에 네이티브 파일을 비동기로 먼저 열어 본다. 거부될 때 open() 이 0.6초쯤 걸리는데, require 는 그동안
 *     이벤트 루프를 막는다.
 *
 * 호출자: client.ts(open)
 */

import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { LadybugNativeModule } from '../ladybug-native-types';

const MODULE_NAME = '@ladybugdb/core';
const NATIVE_FILE = 'lbugjs.node';
/** 실측에서 0.3초 간격으로 최대 18번 다시 해야 열렸다. */
const MAX_ATTEMPTS = 20;
const RETRY_WAIT_MS = 500;

export interface NativeModuleLoader {
  /** 네이티브 파일을 읽을 수 있는지 미리 본다 — 이벤트 루프를 막지 않는다. */
  probe(): Promise<void>;
  load(): LadybugNativeModule | Promise<LadybugNativeModule>;
  wait(ms: number): Promise<void>;
}

const defaultLoader: NativeModuleLoader = {
  async probe() {
    let file: string;
    try {
      file = join(dirname(import.meta.require.resolve(MODULE_NAME)), NATIVE_FILE);
    } catch {
      return; // 못 찾는 이유는 load 가 알린다
    }
    const handle = await open(file, 'r');
    await handle.close();
  },
  load() {
    try {
      return import.meta.require(MODULE_NAME) as LadybugNativeModule;
    } catch (err) {
      // 컴파일한 실행 파일은 모듈 위치에 따라 import 로만 찾기도 한다.
      if (isNotFound(err)) return import(/* @vite-ignore */ MODULE_NAME as string);
      throw err;
    }
  },
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** 열기가 거부되면 정해진 횟수까지 다시 한다. 그 밖의 실패(설치 안 됨 등)는 바로 던진다. */
export async function loadNativeModule(loader: NativeModuleLoader = defaultLoader): Promise<LadybugNativeModule> {
  for (let attempt = 1; ; attempt++) {
    try {
      await loader.probe();
      return await loader.load();
    } catch (err) {
      if (!isPermissionDenied(err) || attempt >= MAX_ATTEMPTS) throw err;
      if (attempt === 1) console.warn(`[graph-client] native module open was denied — retrying: ${String(err).slice(0, 200)}`);
      await loader.wait(RETRY_WAIT_MS);
    }
  }
}

function isNotFound(err: unknown): boolean {
  return /Cannot find (module|package)/.test(String((err as Error)?.message));
}

/** 파일 열기 거부 — 잠시 뒤 풀리는 실패라 그래프를 꺼진 채로 굳히지 않는다(client.ts open). */
export function isPermissionDenied(err: unknown): boolean {
  const { code, message } = err as { code?: unknown; message?: unknown };
  return code === 'EPERM' || /EPERM|not permitted|errno=1\b/.test(String(message));
}
