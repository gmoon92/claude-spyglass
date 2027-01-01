/**
 * cli/open.ts — `spyglass open`. 맥에 앱이 있으면 앱을, 없으면 서버의 화면을 브라우저로 연다.
 *
 * 앱은 서버가 꺼져 있으면 스스로 켜므로 앱을 열 때는 서버를 기다리지 않는다.
 * 앱이 있는데 못 열면 브라우저로 넘어가지 않고 그렇다고 적는다.
 * 묻지 않는다 — 브라우저로 열 서버가 꺼져 있으면 칠 명령을 적고 1 로 끝난다.
 * 의존성: app/open-app.ts, runtime/config 의 PORT·HOST. 호출 흐름: runtime/daemon.ts → openCommand
 */

import { spawn } from 'node:child_process';
import { openApp } from '../app/open-app';
import { PORT, HOST } from '../runtime/config';

const FETCH_TIMEOUT_MS = 1000;
const RETRY_INTERVAL_MS = 200;
// 5회(=1s)는 정상 Apple Silicon 에선 충분하나, 첫 부팅 시 ~/.spyglass/spyglass.db 생성 +
// 42 migrations 적용이 느린 디스크에서 1초를 초과할 수 있다. 15회(=3s)로 cold-start buffer 확보.
//   정상 시나리오는 첫 probe 에서 성공 → 사용자 체감 영향 없음.
const MAX_RETRIES = 15;

/** /health 단발 호출 — 1초 안에 200 응답이 없으면 false. */
async function probeHealth(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`http://${HOST}:${PORT}/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * `spyglass start && spyglass open` 흐름에서 detached child 가 listen 시작하기 전에
 * open 이 도달하는 startup race 대응 — 200ms × 5회 retry 로 ~1초까지 기다린다.
 */
async function waitForServer(): Promise<boolean> {
  for (let i = 0; i < MAX_RETRIES; i++) {
    if (await probeHealth()) return true;
    if (i < MAX_RETRIES - 1) {
      if (i === 0) process.stdout.write('[Open] Waiting for spyglass...\n');
      await new Promise((r) => setTimeout(r, RETRY_INTERVAL_MS));
    }
  }
  return false;
}

/** OS 별 시스템 브라우저로 URL open. spawn detached + unref 하여 부모 즉시 종료 가능. */
function openBrowser(url: string): boolean {
  const cmd =
    process.platform === 'darwin' ? 'open' :
    process.platform === 'win32' ? 'cmd' :
    'xdg-open';
  const args =
    process.platform === 'win32' ? ['/c', 'start', '', url] :
    [url];

  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

export async function openCommand(): Promise<void> {
  const app = process.platform === 'darwin' ? await openApp() : 'missing';
  if (app === 'opened') {
    console.log('[Open] Opened Claude Spyglass.');
    return;
  }
  if (app === 'failed') {
    console.log('[Open] Could not open the app. Open Claude Spyglass from your Applications folder.');
    process.exit(1);
  }

  const url = `http://${HOST}:${PORT}`;
  const ready = await waitForServer();

  if (!ready) {
    console.log('[Open] spyglass is not running.');
    console.log('');
    console.log('To start:');
    console.log('  brew services start spyglass');
    console.log('  spyglass start');
    process.exit(1);
  }

  if (openBrowser(url)) {
    console.log(`[Open] Opened ${url}`);
    return;
  }
  console.log('[Open] spyglass is running, but browser open failed.');
  console.log(`[Open] Dashboard: ${url}`);
}
