/**
 * settings.js — 데스크톱 앱이 쓰는 서버 주소(포트·호스트)를 정한다.
 *
 * 우선순위는 서버(packages/types/src/settings.ts)와 같다:
 *   환경변수 SPYGLASS_* > `${SPYGLASS_HOME:-~/.spyglass}/config/spyglass.properties` > 기본값.
 * Dock 에서 연 앱은 셸 환경변수를 받지 못하므로 사실상 설정 파일이 기준이 된다.
 * JS 번들이라 TS 설정 모듈을 가져오지 않고 같은 규칙만 따른다(기본값은 settings.ts 와 맞출 것).
 *
 * 호출: main.js(app.whenReady) → resolveServerAddress()
 */

import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** settings.ts DEFAULT_SPYGLASS_PORT 와 같은 값(GLASS 키패드). */
export const DEFAULT_PORT = 45277;
export const DEFAULT_HOST = '127.0.0.1';

/** `KEY=VALUE` 줄을 읽는다. `#`/`!` 주석·빈 줄 무시, 값의 따옴표 제거. 파일이 없으면 빈 객체. */
export function readPropertiesFile(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return {}; }
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

export function settingsFilePath(env = process.env) {
  const home = env.SPYGLASS_HOME || path.join(env.HOME || os.homedir(), '.spyglass');
  return path.join(home, 'config', 'spyglass.properties');
}

/** @returns {{ port: number, host: string }} */
export function resolveServerAddress(env = process.env) {
  const file = readPropertiesFile(settingsFilePath(env));
  const port = parseInt(env.SPYGLASS_PORT || file.SPYGLASS_PORT || '', 10);
  const host = env.SPYGLASS_HOST || file.SPYGLASS_HOST || DEFAULT_HOST;
  return { port: Number.isInteger(port) && port > 0 ? port : DEFAULT_PORT, host };
}
