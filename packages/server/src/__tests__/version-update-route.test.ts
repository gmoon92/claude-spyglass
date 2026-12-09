/**
 * POST /api/update — git 판에서만 git pull 로 업데이트한다(B6).
 *
 * 배경: 핸들러가 채널을 보지 않고 process.cwd() 에서 git pull·bun install·bun run dev 를 돌렸다. brew 서비스의 cwd 는
 *   HOMEBREW_PREFIX 이고 Apple Silicon 의 /opt/homebrew 는 Homebrew 자체 git 저장소라, 이 API 가 불리면 Homebrew 를 pull 할 수 있었다.
 *   brew 는 `brew upgrade`, 데스크톱 앱은 앱이 스스로 업데이트한다 — 서버는 거절만 한다.
 *
 * 안전: 혹시 가드가 없어도 아무것도 바꾸지 않도록 git 저장소가 아닌 임시 폴더를 cwd 로 두고 부른다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Database } from 'bun:sqlite';
import { versionRouter } from '../routes/version';

const savedChannel = process.env.SPYGLASS_UPDATE_CHANNEL;
const savedCwd = process.cwd();
let tmp = '';

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'spyglass-update-route-'));
  process.chdir(tmp);
});
afterEach(() => {
  process.chdir(savedCwd);
  rmSync(tmp, { recursive: true, force: true });
  if (savedChannel === undefined) delete process.env.SPYGLASS_UPDATE_CHANNEL;
  else process.env.SPYGLASS_UPDATE_CHANNEL = savedChannel;
});

function postUpdate(): Response {
  const url = new URL('http://localhost/api/update');
  const res = versionRouter(new Request(url, { method: 'POST' }), null as unknown as Database, url, '/api/update', 'POST');
  if (!(res instanceof Response)) throw new Error('versionRouter 가 /api/update 를 처리하지 않았다');
  return res;
}

describe('POST /api/update — git 판이 아니면 거절', () => {
  for (const channel of ['brew', 'packaged'] as const) {
    it(`${channel} → 409 not_git_channel`, async () => {
      process.env.SPYGLASS_UPDATE_CHANNEL = channel;
      const res = postUpdate();
      expect(res.status).toBe(409);
      const body = (await res.json()) as { success: boolean; error: string; data?: { updateChannel?: string } };
      expect(body).toMatchObject({ success: false, error: 'not_git_channel', data: { updateChannel: channel } });
    });
  }
});
