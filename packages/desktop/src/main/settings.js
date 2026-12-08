/**
 * settings.js — 데스크톱 앱이 쓰는 서버 주소(포트·호스트)를 정한다.
 *
 * 책임:
 *   서버를 띄우기 전에도 포트가 필요하다. 아래 순서로 처음 나온 값을 쓴다.
 *     1) `${SPYGLASS_HOME:-~/.spyglass}/run/server.json` — 이미 떠 있는 서버가 listen 직후 쓴 실행 정보
 *        (서버 runtime/runtime-info.ts). 적힌 pid 가 살아 있을 때만 믿는다(죽은 서버가 남긴 파일 무시).
 *     2) 환경변수 SPYGLASS_SERVER_PORT > SPYGLASS_PORT (Dock 에서 연 앱은 셸 환경변수를 받지 못한다)
 *     3) 사람이 고치는 설정 `${SPYGLASS_HOME:-~/.spyglass}/config/application.yml` 의 spyglass.server.port
 *     4) 기본값 45277
 *   호스트는 환경변수 SPYGLASS_SERVER_HOST > SPYGLASS_HOST > 127.0.0.1.
 *
 * 의존성: node:fs·os·path 만. Electron 번들이라 TS 설정 모듈(@spyglass/types)과 YAML 파서를 가져오지 않는다 —
 *   yml 은 `port:` 한 줄만 읽는 전용 파서(readYamlPort)로 본다. 기본값은 @spyglass/types 와 맞출 것.
 *
 * 호출 흐름: main.js(app.whenReady) → resolveServerAddress() → server-process.ensureServer({ port, host })
 */

import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** @spyglass/types DEFAULT_SPYGLASS_PORT 와 같은 값(GLASS 키패드). */
export const DEFAULT_PORT = 45277;
export const DEFAULT_HOST = '127.0.0.1';

/** 데이터 루트 — 서버 configHome() 과 같은 규칙(새 이름 > 옛 이름 > ~/.spyglass). */
export function spyglassHome(env = process.env) {
  return env.SPYGLASS_PATHS_HOME || env.SPYGLASS_HOME || path.join(env.HOME || os.homedir(), '.spyglass');
}

export function runtimeInfoPath(env = process.env) {
  return path.join(spyglassHome(env), 'run', 'server.json');
}

export function configFilePath(env = process.env) {
  return path.join(spyglassHome(env), 'config', 'application.yml');
}

/** 양의 정수 포트면 숫자, 아니면 undefined. */
function toPort(v) {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** run/server.json 의 port — 파일이 없거나 깨졌거나 pid 가 죽었으면 undefined. */
export function readRuntimePort(file) {
  try {
    const info = JSON.parse(readFileSync(file, 'utf8'));
    return pidAlive(info.pid) ? toPort(info.port) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * application.yml 에서 spyglass.server.port 하나만 읽는 전용 파서.
 *   들여쓰기로 부모 키를 따라가며 `port: 45277` 줄을 찾는다. 주석 줄·`# …` 꼬리·따옴표를 무시하고,
 *   `spyglass.server.port: 1` 같은 점 표기도 같은 경로로 본다. 그 밖의 YAML 문법은 다루지 않는다.
 * @returns {number | undefined}
 */
export function readYamlPort(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return undefined; }
  const stack = []; // { indent, key }
  let found;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^(\s*)([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(raw);
    if (!m || raw.trim().startsWith('#')) continue;
    const indent = m[1].length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const value = m[3].replace(/\s+#.*$/, '').trim();
    if (!value) { stack.push({ indent, key: m[2] }); continue; }
    const full = [...stack.map((s) => s.key), m[2]].join('.');
    if (full === 'spyglass.server.port') found = toPort(value.replace(/^(['"])(.*)\1$/, '$2'));
  }
  return found;
}

/** @returns {{ port: number, host: string, source: 'run' | 'env' | 'file' | 'default' }} */
export function resolveServerAddress(env = process.env) {
  const host = env.SPYGLASS_SERVER_HOST || env.SPYGLASS_HOST || DEFAULT_HOST;
  const run = readRuntimePort(runtimeInfoPath(env));
  if (run) return { port: run, host, source: 'run' };
  const fromEnv = toPort(env.SPYGLASS_SERVER_PORT) ?? toPort(env.SPYGLASS_PORT);
  if (fromEnv) return { port: fromEnv, host, source: 'env' };
  const fromFile = readYamlPort(configFilePath(env));
  if (fromFile) return { port: fromFile, host, source: 'file' };
  return { port: DEFAULT_PORT, host, source: 'default' };
}
