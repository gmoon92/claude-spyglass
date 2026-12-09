/**
 * proxy-install-undo.test.ts — 프록시(셸 프로필) 설치 미리보기·백업 보관·되돌리기
 *
 * 배경: 훅 설치(E2)와 같은 문제 — 프록시 설치는 미리보기 없이 셸 프로필을 고치고, 구문 검증에 성공하면 백업을 지웠다.
 *   되돌리기 API(POST /proxy/restore)는 있었지만 화면에서 쓰지 않았고 되돌릴 백업도 남지 않았다.
 *
 * 계약:
 *   - 미리보기(GET /proxy/preview)는 셸·프로필 경로·바뀌는 줄·예전 함수 잔존·바꿀 것 없음·지문을 주고 파일은 그대로 둔다.
 *   - 설치는 백업을 남기고, 바꿀 것이 없으면 쓰지도 백업하지도 않는다. 지문이 다르면 쓰지 않고 409.
 *   - 되돌리기 지점(GET /proxy/undo)은 최근 설치 백업이 지금 파일과 다를 때만 있고, 되돌리면 사라진다.
 *   - 백업 정리는 대상 파일 이름별로 — 셸 프로필 정리가 settings.json 백업을 건드리지 않는다.
 *
 * 격리: HOME 을 임시 폴더로, SHELL 을 zsh 로 고정한다. 운영 ~/.zshrc 에 닿지 않는지 매번 먼저 확인한다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildMarkerBlock,
  detectShellProfile,
  installProxyHook,
  lineDiff,
  MARKER_CLOSE,
  MARKER_OPEN,
  previewProxyInstall,
  ProfileChangedError,
  proxyUndoPoint,
  restoreProxyHook,
} from '../proxy-installer';
import { BACKUP_KEEP, fileFingerprint, listBackups, pruneBackups } from '../backup-history';
import { settingsRouter } from '../../routes/settings';

const saved = { home: process.env.HOME, shell: process.env.SHELL };
let tmp = '';
let rc = '';

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'spyglass-proxy-undo-'));
  process.env.HOME = tmp;
  process.env.SHELL = '/bin/zsh';
  rc = join(tmp, '.zshrc');
  // 운영 셸 프로필에 닿지 않는지 — 아니면 여기서 멈춘다.
  expect((await detectShellProfile('auto')).profilePath).toBe(rc);
});

afterEach(async () => {
  process.env.HOME = saved.home;
  if (saved.shell === undefined) delete process.env.SHELL;
  else process.env.SHELL = saved.shell;
  await rm(tmp, { recursive: true, force: true });
});

const USER_RC = 'export FOO=bar\nalias ll="ls -la"\n';
const bakNames = () => readdirSync(tmp).filter((n) => n.startsWith('.zshrc.spyglass-bak-')).sort();
function route(path: string, init?: RequestInit): Promise<Response | null> {
  return settingsRouter(new Request(`http://localhost${path}`, init), {} as Database);
}
function post(path: string, body: unknown): Promise<Response | null> {
  return route(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

describe('lineDiff', () => {
  it('같은 줄은 위치대로 맞추고 지워지는 줄·생기는 줄만 순서대로', () => {
    expect(lineDiff(['a', 'b', 'fi', 'c', 'fi'], ['a', 'x', 'fi', 'c', 'fi'])).toEqual({ removed: ['b'], added: ['x'] });
    expect(lineDiff([], ['a', 'b'])).toEqual({ removed: [], added: ['a', 'b'] });
    expect(lineDiff(['a'], ['a'])).toEqual({ removed: [], added: [] });
  });
});

describe('previewProxyInstall', () => {
  it('블록이 없으면 appended — 생기는 줄 = 새 블록 전체, 파일은 그대로', async () => {
    writeFileSync(rc, USER_RC);
    const p = await previewProxyInstall({ port: 9999 });
    expect(p).toMatchObject({ shell: 'zsh', profilePath: rc, existed: true, action: 'appended', removed: [], noop: false, legacyUnmarked: false });
    expect(p.added).toEqual(buildMarkerBlock('zsh', 9999).split('\n'));
    expect(p.fingerprint).toBe(await fileFingerprint(rc));
    expect(readFileSync(rc, 'utf-8')).toBe(USER_RC);
  });

  it('포트만 바뀌면 replaced — 바뀐 줄만', async () => {
    writeFileSync(rc, USER_RC);
    await installProxyHook({ port: 9999 });
    const p = await previewProxyInstall({ port: 9998 });
    expect(p.action).toBe('replaced');
    expect(p.removed.length).toBeGreaterThan(0);
    expect(p.removed.every((l) => l.includes('9999'))).toBe(true);
    expect(p.added.every((l) => l.includes('9998'))).toBe(true);
  });

  it('설치 뒤 같은 설치는 noop', async () => {
    writeFileSync(rc, USER_RC);
    await installProxyHook({ port: 9999 });
    expect(await previewProxyInstall({ port: 9999 })).toMatchObject({ action: 'unchanged', noop: true, removed: [], added: [] });
  });

  it('마커 밖 예전 claude() 함수가 있으면 legacyUnmarked', async () => {
    writeFileSync(rc, `${USER_RC}claude() { command claude "$@"; }\n`);
    expect((await previewProxyInstall({ port: 9999 })).legacyUnmarked).toBe(true);
  });

  it('마커가 한쪽만 있으면 설치와 같은 오류', async () => {
    writeFileSync(rc, `${USER_RC}${MARKER_OPEN}\n`);
    await expect(previewProxyInstall({ port: 9999 })).rejects.toThrow(/corrupted/);
  });
});

describe('installProxyHook — 백업 보관·지문', () => {
  it('바꿀 것이 없으면 쓰지도 백업하지도 않는다', async () => {
    writeFileSync(rc, USER_RC);
    await installProxyHook({ port: 9999 });
    const names = bakNames();
    const text = readFileSync(rc, 'utf-8');
    const again = await installProxyHook({ port: 9999 });
    expect(again).toMatchObject({ unchanged: true, backupPath: null });
    expect(bakNames()).toEqual(names);
    expect(readFileSync(rc, 'utf-8')).toBe(text);
  });

  it('미리보기 지문과 다르면 쓰지 않고 ProfileChangedError', async () => {
    writeFileSync(rc, USER_RC);
    const { fingerprint } = await previewProxyInstall({ port: 9999 });
    writeFileSync(rc, `${USER_RC}export BAR=1\n`); // 미리보기 뒤 다른 곳에서 바뀜
    await expect(installProxyHook({ port: 9999, expectFingerprint: fingerprint })).rejects.toBeInstanceOf(ProfileChangedError);
    expect(readFileSync(rc, 'utf-8')).toBe(`${USER_RC}export BAR=1\n`);
    expect(bakNames()).toEqual([]);
  });

  it('지문이 맞으면 설치하고 백업을 남긴다', async () => {
    writeFileSync(rc, USER_RC);
    const { fingerprint } = await previewProxyInstall({ port: 9999 });
    const r = await installProxyHook({ port: 9999, expectFingerprint: fingerprint });
    expect(readFileSync(r.backupPath!, 'utf-8')).toBe(USER_RC);
    expect(readFileSync(rc, 'utf-8')).toContain(MARKER_CLOSE);
  });
});

describe('proxyUndoPoint', () => {
  it('설치 전에는 없고, 설치 뒤 생기고, 되돌리면 사라진다', async () => {
    writeFileSync(rc, USER_RC);
    expect(await proxyUndoPoint()).toBeNull();
    const r = await installProxyHook({ port: 9999 });
    const undo = await proxyUndoPoint();
    expect(undo?.backupPath).toBe(r.backupPath!);
    await restoreProxyHook({ backupPath: undo!.backupPath });
    expect(readFileSync(rc, 'utf-8')).toBe(USER_RC);
    expect(await proxyUndoPoint()).toBeNull();
  });
});

describe('backup-history — 대상 파일별 정리', () => {
  it('셸 프로필 백업을 종류별 5개로 정리해도 같은 폴더의 다른 파일 백업은 그대로', async () => {
    const make = (name: string, sec: number) => {
      writeFileSync(join(tmp, name), 'x');
      utimesSync(join(tmp, name), sec, sec);
    };
    for (let i = 0; i < 7; i++) make(`.zshrc.spyglass-bak-20260101-00000${i}`, 1000 + i);
    for (let i = 0; i < 6; i++) make(`.zshrc.spyglass-bak-20260102-00000${i}-pre-restore`, 2000 + i);
    make('settings.json.spyglass-bak-20260101-000000', 1);
    make('.zshrc.bak-manual', 1);
    make('.zshrcXspyglass-bak-20260101-000000', 1); // 점이 정규식 아무 글자로 새지 않는지
    expect((await pruneBackups(rc)).length).toBe(3);
    const left = await listBackups(rc);
    expect(left.filter((b) => b.kind === 'install').length).toBe(BACKUP_KEEP);
    expect(left.filter((b) => b.kind === 'pre-restore').length).toBe(BACKUP_KEEP);
    expect(existsSync(join(tmp, '.zshrc.spyglass-bak-20260101-000000'))).toBe(false);
    for (const keep of ['settings.json.spyglass-bak-20260101-000000', '.zshrc.bak-manual', '.zshrcXspyglass-bak-20260101-000000']) {
      expect(existsSync(join(tmp, keep)), keep).toBe(true);
    }
  });
});

describe('사용자가 직접 만든 백업은 건드리지 않는다 (6e0755d 위험)', () => {
  // 사람들이 흔히 쓰는 모양: cp ~/.zshrc ~/.zshrc.bak-$(date +%Y%m%d-%H%M%S)
  const MANUAL = '.zshrc.bak-20250101-120000';

  it('정리는 spyglass 가 만든 백업만 세고 지운다 — 같은 날짜 모양의 사용자 백업은 남는다', async () => {
    writeFileSync(join(tmp, MANUAL), 'my own copy');
    utimesSync(join(tmp, MANUAL), 1, 1); // 가장 오래됨 — 예전에는 맨 먼저 지워졌다
    writeFileSync(rc, USER_RC);
    for (let i = 0; i < BACKUP_KEEP + 1; i++) {
      writeFileSync(rc, `${USER_RC}# ${i}\n`);
      await installProxyHook({ port: 9999 });
      writeFileSync(rc, `${USER_RC}# edited ${i}\n`);
    }
    expect(readFileSync(join(tmp, MANUAL), 'utf-8')).toBe('my own copy');
    expect((await listBackups(rc)).map((b) => b.path)).not.toContain(join(tmp, MANUAL));
    expect((await listBackups(rc)).filter((b) => b.kind === 'install').length).toBe(BACKUP_KEEP);
  });

  it('사용자 백업이 가장 최근이어도 [되돌리기] 지점이 되지 않는다', async () => {
    writeFileSync(rc, USER_RC);
    await installProxyHook({ port: 9999 });
    const point = await proxyUndoPoint();
    writeFileSync(join(tmp, MANUAL), 'my own copy');
    utimesSync(join(tmp, MANUAL), Date.now() / 1000 + 60, Date.now() / 1000 + 60);
    expect((await proxyUndoPoint())?.backupPath).toBe(point?.backupPath);
  });

  it('되돌리기는 spyglass 백업 이름만 받는다 — 사용자 백업 경로는 거부', async () => {
    writeFileSync(rc, USER_RC);
    writeFileSync(join(tmp, MANUAL), 'my own copy');
    const res = await post('/api/settings/proxy/restore', { backupPath: join(tmp, MANUAL), shell: 'auto' });
    expect(res!.status).toBe(400);
    expect(readFileSync(rc, 'utf-8')).toBe(USER_RC);
  });
});

describe('라우트 응답 형태', () => {
  it('GET /proxy/preview — 미리보기, 파일은 그대로', async () => {
    writeFileSync(rc, USER_RC);
    const res = (await route('/api/settings/proxy/preview?shell=auto'))!;
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: Record<string, unknown> };
    expect(data).toMatchObject({ shell: 'zsh', profilePath: rc, existed: true, action: 'appended', noop: false, legacyUnmarked: false, removed: [] });
    expect(typeof data.fingerprint).toBe('string');
    expect((data.added as string[])[0]).toBe(MARKER_OPEN);
    expect(readFileSync(rc, 'utf-8')).toBe(USER_RC);
  });

  it('GET /proxy/preview — 마커가 깨졌으면 400', async () => {
    writeFileSync(rc, `${MARKER_CLOSE}\n`);
    expect((await route('/api/settings/proxy/preview'))!.status).toBe(400);
  });

  it('POST /proxy/install — 지문이 다르면 409 와 reason, 맞으면 설치·백업', async () => {
    writeFileSync(rc, USER_RC);
    const stale = await post('/api/settings/proxy/install', { shell: 'auto', fingerprint: 'deadbeefdeadbeef' });
    expect(stale!.status).toBe(409);
    expect(await stale!.json()).toMatchObject({ success: false, data: { reason: 'settings-changed' } });
    expect(readFileSync(rc, 'utf-8')).toBe(USER_RC);
    const ok = await post('/api/settings/proxy/install', { shell: 'auto', fingerprint: await fileFingerprint(rc) });
    expect(ok!.status).toBe(200);
    const { data } = (await ok!.json()) as { data: { backupPath: string; unchanged: boolean; backupRemoved: boolean } };
    expect(data).toMatchObject({ unchanged: false, backupRemoved: false });
    expect(existsSync(data.backupPath)).toBe(true);
  });

  it('POST /proxy/install — fingerprint 가 문자열이 아니면 400', async () => {
    expect((await post('/api/settings/proxy/install', { fingerprint: 1 }))!.status).toBe(400);
  });

  it('GET /proxy/undo — 설치 뒤 { undo }, POST /proxy/restore 로 되돌린 뒤 { undo: null }', async () => {
    writeFileSync(rc, USER_RC);
    expect(await (await route('/api/settings/proxy/undo'))!.json()).toEqual({ success: true, data: { undo: null } });
    await installProxyHook({ port: 9999 });
    const { data } = (await (await route('/api/settings/proxy/undo?shell=auto'))!.json()) as { data: { undo: { backupPath: string; createdAt: number } } };
    expect(data.undo.backupPath.startsWith(`${rc}.spyglass-bak-`)).toBe(true);
    expect(typeof data.undo.createdAt).toBe('number');
    const restored = await post('/api/settings/proxy/restore', { backupPath: data.undo.backupPath, shell: 'auto' });
    expect(restored!.status).toBe(200);
    expect(readFileSync(rc, 'utf-8')).toBe(USER_RC);
    expect(await (await route('/api/settings/proxy/undo'))!.json()).toEqual({ success: true, data: { undo: null } });
  });
});

// 임시 폴더 아래 .config 가 없어도 fish 경로 계산이 HOME 을 따르는지(운영 경로로 새지 않음).
describe('격리', () => {
  it('fish 프로필 경로도 임시 HOME 아래', async () => {
    mkdirSync(join(tmp, '.config', 'fish'), { recursive: true });
    expect((await detectShellProfile('fish')).profilePath.startsWith(tmp)).toBe(true);
  });
});
