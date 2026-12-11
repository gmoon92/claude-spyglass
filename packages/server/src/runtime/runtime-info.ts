/**
 * runtime-info — 실행 중인 서버의 실행 정보 파일 `${SPYGLASS_HOME:-~/.spyglass}/run/server.json`.
 *
 * 책임:
 *   - 사람이 고치는 설정(config/application.yml)과 프로그램이 찾는 실행 정보를 나눈다.
 *     YAML 을 읽기 어려운 소비자(bash 훅, zsh/bash/fish claude() 스니펫, Electron 앱)는
 *     이 파일 하나에서 "지금 떠 있는 서버의 포트"를 얻는다.
 *   - 내용: `{ "port", "host", "pid", "version", "startedAt" }` 한 줄 JSON. 데스크톱 앱이 띄운 서버는 `appBundle`(띄울 때의
 *     앱 번들 경로, SPYGLASS_APP_BUNDLE)도 적는다 — 옮긴 앱이 붙을 때 번들이 다르면 교체한다(desktop server-version.js, 5.1 C2).
 *     셸 소비자가 jq 없이 `sed` 한 줄로 port 숫자를 뽑을 수 있게 `"port":<숫자>` 를 맨 앞에 둔다.
 *   - 쓰기는 원자적(임시 파일 → rename) — 읽는 쪽이 반쯤 쓴 파일을 보지 않는다.
 *   - 지우기는 자기 pid 가 적힌 파일일 때만 — 뒤이어 뜬 다른 서버의 파일을 지우지 않는다.
 *
 * 의존성:
 *   - @spyglass/types configHome (SPYGLASS_HOME 해석 단일 출처)
 *   - 루트 package.json (version — 읽지 못하면 'unknown')
 *
 * 호출 흐름:
 *   lifecycle.startServer → Bun.serve(listen) 직후 writeRuntimeInfo({ port, host })
 *   lifecycle.stopServer  → server.stop() 직후 removeRuntimeInfo()
 *
 * 소비자(같은 파일·같은 순서: run/server.json → 환경변수 → 45277):
 *   - hooks/spyglass-collect.sh
 *   - settings/proxy-installer.ts buildProxySnippet (셸 프로필 claude() 함수)
 *   - packages/desktop/src/main/settings.js
 */

import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configHome } from '@spyglass/types';
import { watchedBundlePath } from './app-bundle-watch';

/** run/server.json 의 내용. */
export interface RuntimeInfo {
  port: number;
  host: string;
  pid: number;
  version: string;
  startedAt: string;
  /** 데스크톱 앱이 띄운 서버만 — 띄울 때의 앱 번들 경로. */
  appBundle?: string;
}

/** 실행 정보 파일 경로 — `<home>/run/server.json`. 호출 때마다 SPYGLASS_HOME 을 다시 본다(테스트 격리). */
export function runtimeInfoPath(): string {
  return join(configHome(), 'run', 'server.json');
}

/** 루트 package.json 의 version. 번들·배포 위치가 달라 못 읽으면 'unknown'. */
function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, '..', '..', '..', '..', 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * listen 직후 실행 정보를 원자적으로 쓴다. 실패해도 기동은 막지 않는다(소비자는 env·기본 포트로 폴백).
 * @returns 쓴 내용(실패 시 null)
 */
export function writeRuntimeInfo(opts: { port: number; host: string }): RuntimeInfo | null {
  // 감시하는 번들과 같은 값(realpath, App Translocation 임시 경로면 없음) — app-bundle-watch.ts watchedBundlePath.
  const appBundle = watchedBundlePath(process.env);
  const info: RuntimeInfo = {
    port: opts.port,
    host: opts.host,
    pid: process.pid,
    version: readVersion(),
    startedAt: new Date().toISOString(),
    ...(appBundle ? { appBundle } : {}),
  };
  const path = runtimeInfoPath();
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    mkdirSync(join(configHome(), 'run'), { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(info)}\n`, { mode: 0o644 });
    renameSync(tmp, path);
    return info;
  } catch (err) {
    console.warn(`[Server] could not write ${path}:`, (err as Error).message);
    try { unlinkSync(tmp); } catch { /* 없으면 그만 */ }
    return null;
  }
}

/** 실행 정보 읽기 — 없거나 깨졌으면 null. */
export function readRuntimeInfo(): RuntimeInfo | null {
  try {
    const v = JSON.parse(readFileSync(runtimeInfoPath(), 'utf8'));
    return v && typeof v.port === 'number' ? (v as RuntimeInfo) : null;
  } catch {
    return null;
  }
}

/**
 * 정상 종료 시 실행 정보를 지운다 — 파일의 pid 가 이 프로세스일 때만.
 * @returns 지웠으면 true
 */
export function removeRuntimeInfo(): boolean {
  const info = readRuntimeInfo();
  if (!info || info.pid !== process.pid) return false;
  try {
    unlinkSync(runtimeInfoPath());
    return true;
  } catch {
    return false;
  }
}
