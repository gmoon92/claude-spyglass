/**
 * hook-install.test.ts — 훅 설치 미리보기·백업 보관·되돌리기 (E2)
 *
 * 배경: 설치 버튼이 미리보기 없이 settings.json 의 훅 이벤트를 통째로 바꾸고, 검증에 성공하면 백업을 지웠다.
 *   되돌리기 API 는 있었지만 되돌릴 백업이 남지 않았다.
 *
 * 계약:
 *   - 미리보기(GET /hooks/preview)는 이벤트별 바뀌는 줄·다른 도구 훅 삭제·바꿀 것 없음·지문을 준다.
 *   - 적용은 백업을 남긴다. 바꿀 것이 없으면 쓰지도 백업하지도 않는다. 백업은 종류별 최근 5개만.
 *   - 미리보기 뒤 파일이 바뀌면(지문 불일치) 쓰지 않고 409.
 *   - 되돌리기 지점(GET /hooks/undo)은 최근 설치 백업이 지금 파일과 다를 때만 있고, 되돌리면 사라진다.
 *
 * 격리: HOME 을 임시 폴더로, SPYGLASS_HOOKS_ROOT 를 임시 동봉 폴더로 바꾼다. 쓰기 전에 대상이 임시 HOME 인지 확인한다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyHookProfile, getSettingsPath, restoreFromBackup, SettingsChangedError, SettingsUnreadableError, type SettingsObject } from '../claude-hooks';
import {
  BACKUP_KEEP,
  describeHookChanges,
  findUndoPoint,
  listSettingsBackups,
  pruneSettingsBackups,
  settingsFingerprint,
} from '../hook-install';
import { settingsRouter } from '../../routes/settings';

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..');
const saved = { home: process.env.HOME, root: process.env.SPYGLASS_HOOKS_ROOT };
let tmp = '';

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'spyglass-hook-install-'));
  process.env.HOME = join(tmp, 'home');
  mkdirSync(join(process.env.HOME, '.claude'), { recursive: true });
  const root = join(tmp, 'app', 'hooks');
  mkdirSync(root, { recursive: true });
  copyFileSync(join(REPO, 'hooks', 'spyglass-collect.sh'), join(root, 'spyglass-collect.sh'));
  copyFileSync(join(REPO, 'docs', 'examples', 'settings.hooks.full.json'), join(root, 'settings.hooks.full.json'));
  process.env.SPYGLASS_HOOKS_ROOT = root;
  // 운영 ~/.claude/settings.json 에 닿지 않는지 — 아니면 여기서 멈춘다.
  expect(getSettingsPath()).toBe(join(tmp, 'home', '.claude', 'settings.json'));
});

afterEach(async () => {
  process.env.HOME = saved.home;
  if (saved.root === undefined) delete process.env.SPYGLASS_HOOKS_ROOT;
  else process.env.SPYGLASS_HOOKS_ROOT = saved.root;
  await rm(tmp, { recursive: true, force: true });
});

const OTHER_TOOL = 'node /opt/other-tool/guard.js';
const userSettings: SettingsObject = {
  model: 'opus',
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: OTHER_TOOL }] }],
    MyCustomEvent: [{ hooks: [{ type: 'command', command: 'echo keep' }] }],
  },
};

function writeSettings(obj: unknown): void {
  writeFileSync(getSettingsPath(), JSON.stringify(obj, null, 2) + '\n');
}
function readSettings(): string {
  return readFileSync(getSettingsPath(), 'utf-8');
}
function backupNames(): string[] {
  return readdirSync(join(tmp, 'home', '.claude')).filter((n) => n.startsWith('settings.json.spyglass-bak-')).sort();
}
function route(path: string, init?: RequestInit): Promise<Response | null> {
  return settingsRouter(new Request(`http://localhost${path}`, init), {} as Database);
}
function post(path: string, body: unknown): Promise<Response | null> {
  return route(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

describe('describeHookChanges', () => {
  it('새 이벤트는 added, 내용이 같으면 unchanged, 다르면 replaced 와 지워지는·생기는 줄', () => {
    const spy = [{ matcher: '*', hooks: [{ type: 'command', command: 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh', timeout: 1 }] }];
    const current: SettingsObject = {
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: OTHER_TOOL }] }], Stop: spy },
    };
    const merged: SettingsObject = { hooks: { PreToolUse: spy, Stop: spy, SessionStart: spy } };
    const changes = describeHookChanges(current, merged);
    expect(changes.map((c) => [c.event, c.kind])).toEqual([
      ['PreToolUse', 'replaced'],
      ['SessionStart', 'added'],
      ['Stop', 'unchanged'],
    ]);
    expect(changes[0]).toMatchObject({
      removed: [`[Bash] ${OTHER_TOOL}`],
      added: ['bash $SPYGLASS_DIR/hooks/spyglass-collect.sh'],
      foreignRemoved: [`[Bash] ${OTHER_TOOL}`],
    });
    expect(changes[1].foreignRemoved).toEqual([]);
  });

  it('옵션(timeout)만 바뀐 spyglass 훅은 무엇이 바뀌는지 옵션까지 적는다. 다른 도구 삭제는 없다', () => {
    const cmd = 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh';
    const current: SettingsObject = { hooks: { Stop: [{ hooks: [{ type: 'command', command: cmd, timeout: 5 }] }] } };
    const merged: SettingsObject = { hooks: { Stop: [{ hooks: [{ type: 'command', command: cmd, timeout: 1 }] }] } };
    const [c] = describeHookChanges(current, merged);
    expect(c).toMatchObject({ kind: 'replaced', removed: [`${cmd} {"timeout":5}`], added: [`${cmd} {"timeout":1}`], foreignRemoved: [] });
  });

  it('같은 훅이 둘이었다가 하나가 되면 지워지는 줄로 적는다', () => {
    const hook = { type: 'command', command: 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh' };
    const [c] = describeHookChanges({ hooks: { Stop: [{ hooks: [hook, hook] }] } }, { hooks: { Stop: [{ hooks: [hook] }] } });
    expect(c).toMatchObject({ kind: 'replaced', removed: [hook.command], added: [] });
  });
});

describe('applyHookProfile — 백업을 남긴다', () => {
  it('설치 뒤 백업이 남고 내용은 설치 전 파일이다 (예전: 검증 성공 시 삭제)', async () => {
    writeSettings(userSettings);
    const before = readSettings();
    const r = await applyHookProfile('full');
    expect(r.verify).toBe('ok');
    expect(r.unchanged).toBe(false);
    expect(r.backupPath).not.toBeNull();
    expect(existsSync(r.backupPath!)).toBe(true);
    expect(readFileSync(r.backupPath!, 'utf-8')).toBe(before);
    // 설치는 사용자 키와 프로필 밖 이벤트를 남긴다.
    const after = JSON.parse(readSettings());
    expect(after.model).toBe('opus');
    expect(after.hooks.MyCustomEvent).toEqual(userSettings.hooks && (userSettings.hooks as SettingsObject).MyCustomEvent);
  });

  it('바꿀 것이 없으면 쓰지도 백업하지도 않는다', async () => {
    writeSettings(userSettings);
    await applyHookProfile('full');
    const names = backupNames();
    const text = readSettings();
    const again = await applyHookProfile('full');
    expect(again).toMatchObject({ unchanged: true, backupPath: null, verify: 'ok' });
    expect(backupNames()).toEqual(names);
    expect(readSettings()).toBe(text);
  });

  it('미리보기 지문과 다르면 쓰지 않고 SettingsChangedError', async () => {
    writeSettings(userSettings);
    const fp = await settingsFingerprint();
    writeSettings({ ...userSettings, model: 'sonnet' }); // 미리보기 뒤 다른 곳에서 바뀜
    const text = readSettings();
    await expect(applyHookProfile('full', undefined, { expectFingerprint: fp })).rejects.toBeInstanceOf(SettingsChangedError);
    expect(readSettings()).toBe(text);
    expect(backupNames()).toEqual([]);
  });

  it('깨진 settings.json 은 쓰지도 백업하지도 않고 SettingsUnreadableError (예전: {} 로 읽고 새로 씀)', async () => {
    writeFileSync(getSettingsPath(), '{ "model": "opus", broken');
    await expect(applyHookProfile('full')).rejects.toBeInstanceOf(SettingsUnreadableError);
    expect(readSettings()).toBe('{ "model": "opus", broken');
    expect(backupNames()).toEqual([]);
  });

  it('JSON 이지만 객체가 아닌 settings.json 도 같다', async () => {
    writeFileSync(getSettingsPath(), '[]');
    await expect(applyHookProfile('full')).rejects.toBeInstanceOf(SettingsUnreadableError);
    expect(readSettings()).toBe('[]');
  });

  it('settings.json 이 없으면 새로 만든다', async () => {
    const r = await applyHookProfile('full');
    expect(r).toMatchObject({ unchanged: false, backupPath: null, verify: 'ok' });
    expect(Object.keys(JSON.parse(readSettings()).hooks).length).toBeGreaterThan(0);
  });
});

describe('applyHookProfile — 다른 도구의 훅을 남긴다 (ops#1)', () => {
  const SPY = 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh';
  const commandsOf = (event: unknown): string[] =>
    (event as Array<{ hooks: Array<{ command: string }> }>).flatMap((g) => g.hooks.map((h) => h.command));

  it('같은 이벤트에 걸린 다른 도구 훅은 그대로 두고 spyglass 훅만 더한다', async () => {
    writeSettings(userSettings);
    await applyHookProfile('full');
    const after = JSON.parse(readSettings());
    expect(after.hooks.PreToolUse).toContainEqual({ matcher: 'Bash', hooks: [{ type: 'command', command: OTHER_TOOL }] });
    expect(commandsOf(after.hooks.PreToolUse)).toEqual([OTHER_TOOL, SPY]);
  });

  it('예전 spyglass 훅은 그 자리에서 새 것으로 바꾸고, 같은 묶음에 넣어 둔 다른 훅과 나누지 않는다', async () => {
    writeSettings({
      hooks: {
        Stop: [
          { matcher: '*', hooks: [{ type: 'command', command: '/old/place/hooks/spyglass-collect.sh', timeout: 5 }, { type: 'command', command: 'say done' }] },
          { hooks: [{ type: 'command', command: 'notify-send stop' }] },
        ],
      },
    });
    await applyHookProfile('full');
    const after = JSON.parse(readSettings());
    expect(commandsOf(after.hooks.Stop)).toEqual([SPY, 'say done', 'notify-send stop']);
    const profile = JSON.parse(readFileSync(join(REPO, 'docs', 'examples', 'settings.hooks.full.json'), 'utf-8'));
    expect(after.hooks.Stop).toEqual([
      { matcher: '*', hooks: [profile.hooks.Stop[0].hooks[0], { type: 'command', command: 'say done' }] },
      { hooks: [{ type: 'command', command: 'notify-send stop' }] },
    ]);
  });

  describe('남의 훅의 차례, 묶음, matcher', () => {
    const ours = (): unknown => JSON.parse(readFileSync(join(REPO, 'docs', 'examples', 'settings.hooks.full.json'), 'utf-8')).hooks.Stop[0].hooks[0];
    const other = (command: string): object => ({ timeout: 30, command, type: 'command' });
    /** 설치한 뒤의 Stop. 적힌 글 그대로 견준다. */
    const installed = async (stop: unknown[]): Promise<string> => {
      writeSettings({ hooks: { Stop: stop } });
      await applyHookProfile('full');
      return JSON.stringify(JSON.parse(readSettings()).hooks.Stop);
    };
    const preview = async () => (await (await route('/api/settings/hooks/preview?profile=full'))!.json()) as {
      data: { noop: boolean; changes: Array<{ event: string; kind: string; removed: string[]; added: string[] }> };
    };

    it.each([
      ['한 묶음의 가운데', () => [{ hooks: [other('say a'), ours(), other('say b')] }]],
      ['빈 matcher', () => [{ matcher: '', hooks: [ours(), other('say a')] }]],
      ['모든 도구의 matcher, 모르는 칸', () => [{ hooks: [other('say a')], matcher: 'Bash' }, { note: '내 메모', hooks: [other('say b'), ours()], matcher: '*' }, { hooks: [] }, 'memo']],
    ])('이미 맞는 훅이 있으면 한 글자도 바뀌지 않는다 — %s', async (_, make) => {
      const stop = make();
      expect(await installed(stop)).toBe(JSON.stringify(stop));
      const { data } = await preview();
      expect([data.noop, data.changes.filter((c) => c.kind !== 'unchanged')]).toEqual([true, []]);
    });

    it('겹친 우리 훅과 좁은 묶음의 우리 훅만 빠지고, 미리보기가 그 둘을 적는다', async () => {
      const stop = [{ matcher: 'Bash', hooks: [other('say a'), ours()] }, { hooks: [other('say b'), ours(), other('say c'), ours()] }];
      writeSettings({ hooks: { Stop: stop } });
      expect((await preview()).data.changes.find((c) => c.event === 'Stop')).toMatchObject({ kind: 'replaced', removed: [`[Bash] ${SPY}`, SPY], added: [] });
      expect(await installed(stop)).toBe(JSON.stringify([{ matcher: 'Bash', hooks: [other('say a')] }, { hooks: [other('say b'), ours(), other('say c')] }]));
    });

    it('좁은 묶음에만 있던 우리 훅은 빼고 모든 도구의 묶음으로 따로 넣는다', async () => {
      expect(await installed([{ matcher: 'Bash', hooks: [other('say a'), ours()] }, { hooks: [other('say b')] }]))
        .toBe(JSON.stringify([{ hooks: [ours()] }, { matcher: 'Bash', hooks: [other('say a')] }, { hooks: [other('say b')] }]));
    });
  });

  it('다시 설치해도 바뀌지 않는다 — 다른 도구 훅이 섞여 있어도 쓰지 않고 백업도 늘지 않는다', async () => {
    writeSettings(userSettings);
    await applyHookProfile('full');
    const text = readSettings();
    const names = backupNames();
    expect(await applyHookProfile('full')).toMatchObject({ unchanged: true, backupPath: null });
    expect(readSettings()).toBe(text);
    expect(backupNames()).toEqual(names);
  });

  it('미리보기도 다른 도구 훅이 지워진다고 하지 않는다', async () => {
    writeSettings(userSettings);
    const { data } = (await (await route('/api/settings/hooks/preview?profile=full'))!.json()) as {
      data: { changes: Array<{ event: string; kind: string; removed: string[]; foreignRemoved: string[] }> };
    };
    expect(data.changes.flatMap((c) => c.foreignRemoved)).toEqual([]);
    expect(data.changes.find((c) => c.event === 'PreToolUse')).toMatchObject({ kind: 'replaced', removed: [], added: [SPY] });
  });
});

describe('Worktree 이벤트 은퇴 — spyglass 훅을 걸지 않고 남은 것은 지운다', () => {
  // Claude Code 는 WorktreeCreate 훅이 있으면 기본 git 워크트리 생성 대신 그 훅을 부르고 stdout 을 워크트리 경로로 읽는다.
  //   수집 훅은 경로를 내지 않아 "hook succeeded but returned no worktree path" 로 워크트리 생성이 모두 실패했다.
  const SPY = 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh';
  const spyGroup = { hooks: [{ type: 'command', command: SPY, timeout: 1, async: true }] };
  const otherGroup = { hooks: [{ type: 'command', command: OTHER_TOOL }] };
  type Change = { event: string; kind: string; removed: string[]; added: string[] };

  it('기존 settings 에 spyglass 훅만 있던 WorktreeCreate·WorktreeRemove 는 이벤트 키째 사라진다', async () => {
    writeSettings({ model: 'opus', hooks: { WorktreeCreate: [spyGroup], WorktreeRemove: [spyGroup] } });
    await applyHookProfile('full');
    const after = JSON.parse(readSettings());
    expect(after.hooks).not.toHaveProperty('WorktreeCreate');
    expect(after.hooks).not.toHaveProperty('WorktreeRemove');
    expect(after.model).toBe('opus');
  });

  it('같은 이벤트에 다른 도구 훅이 있으면 spyglass 훅만 빠지고 다른 도구 훅은 남는다', async () => {
    writeSettings({ hooks: { WorktreeCreate: [otherGroup, spyGroup], WorktreeRemove: [{ hooks: [spyGroup.hooks[0], otherGroup.hooks[0]] }] } });
    await applyHookProfile('full');
    const after = JSON.parse(readSettings());
    expect(after.hooks.WorktreeCreate).toEqual([otherGroup]);
    expect(after.hooks.WorktreeRemove).toEqual([otherGroup]);
  });

  it('새 설치(settings 없음) 결과에 Worktree 이벤트가 없다', async () => {
    await applyHookProfile('full');
    const after = JSON.parse(readSettings());
    expect(after.hooks).not.toHaveProperty('WorktreeCreate');
    expect(after.hooks).not.toHaveProperty('WorktreeRemove');
  });

  it('미리보기 diff 에 제거가 보인다 — 키가 사라지면 removed, 다른 도구 훅이 남으면 replaced', async () => {
    writeSettings({ hooks: { WorktreeCreate: [spyGroup], WorktreeRemove: [otherGroup, spyGroup] } });
    const { data } = (await (await route('/api/settings/hooks/preview?profile=full'))!.json()) as {
      data: { noop: boolean; changes: Change[]; diff: { retired: string[] } };
    };
    expect(data.noop).toBe(false);
    expect(data.changes.find((c) => c.event === 'WorktreeCreate')).toMatchObject({ kind: 'removed', removed: [SPY], added: [] });
    expect(data.changes.find((c) => c.event === 'WorktreeRemove')).toMatchObject({ kind: 'replaced', removed: [SPY], added: [] });
    expect(data.diff.retired).toEqual(['WorktreeCreate', 'WorktreeRemove']);
  });

  it('지운 뒤 다시 설치하면 바꿀 것이 없다', async () => {
    writeSettings({ hooks: { WorktreeCreate: [otherGroup, spyGroup] } });
    await applyHookProfile('full');
    expect(await applyHookProfile('full')).toMatchObject({ unchanged: true });
  });
});

describe('pruneSettingsBackups', () => {
  it('종류별로 최근 5개만 남기고, 규칙에 맞지 않는 이름은 건드리지 않는다', async () => {
    const dir = join(tmp, 'home', '.claude');
    const make = (name: string, sec: number) => {
      writeFileSync(join(dir, name), '{}');
      utimesSync(join(dir, name), sec, sec);
    };
    for (let i = 0; i < 7; i++) make(`settings.json.spyglass-bak-20260101-00000${i}`, 1000 + i);
    for (let i = 0; i < 6; i++) make(`settings.json.spyglass-bak-20260102-00000${i}-pre-restore`, 2000 + i);
    make('settings.json.bak-manual-copy', 1);
    make('settings.json.bak-20250101-120000', 1); // 사람이 직접 만든 날짜 모양 백업
    const removed = await pruneSettingsBackups();
    expect(removed.length).toBe(3);
    const left = await listSettingsBackups();
    expect(left.filter((b) => b.kind === 'install').length).toBe(BACKUP_KEEP);
    expect(left.filter((b) => b.kind === 'pre-restore').length).toBe(BACKUP_KEEP);
    // 가장 오래된 것부터 지워졌다.
    expect(existsSync(join(dir, 'settings.json.spyglass-bak-20260101-000000'))).toBe(false);
    expect(existsSync(join(dir, 'settings.json.spyglass-bak-20260101-000006'))).toBe(true);
    expect(existsSync(join(dir, 'settings.json.bak-manual-copy'))).toBe(true);
    expect(existsSync(join(dir, 'settings.json.bak-20250101-120000'))).toBe(true);
  });
});

describe('findUndoPoint', () => {
  it('설치 전에는 없고, 설치 뒤 생기고, 되돌리면 사라진다', async () => {
    writeSettings(userSettings);
    const before = readSettings();
    expect(await findUndoPoint()).toBeNull();
    const r = await applyHookProfile('full');
    const undo = await findUndoPoint();
    expect(undo?.backupPath).toBe(r.backupPath!);
    await restoreFromBackup(undo!.backupPath);
    expect(readSettings()).toBe(before);
    expect(await findUndoPoint()).toBeNull();
  });
});

describe('라우트 응답 형태', () => {
  it('GET /hooks/preview — changes·noop·unreadable·fingerprint, 파일은 그대로', async () => {
    writeSettings(userSettings);
    const text = readSettings();
    const res = (await route('/api/settings/hooks/preview?profile=full'))!;
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: Record<string, unknown> };
    expect(data).toMatchObject({ profile: 'full', noop: false, unreadable: false, fingerprint: await settingsFingerprint() });
    const changes = data.changes as Array<{ event: string; kind: string; foreignRemoved: string[] }>;
    expect(changes.find((c) => c.event === 'PreToolUse')).toMatchObject({ kind: 'replaced', foreignRemoved: [] });
    expect(readSettings()).toBe(text);
  });

  it('설치 뒤 미리보기는 noop', async () => {
    writeSettings(userSettings);
    await applyHookProfile('full');
    const { data } = (await (await route('/api/settings/hooks/preview?profile=full'))!.json()) as { data: { noop: boolean } };
    expect(data.noop).toBe(true);
  });

  it('POST /hooks/apply — 지문이 맞으면 적용, 다르면 409 와 reason', async () => {
    writeSettings(userSettings);
    const stale = await post('/api/settings/hooks/apply', { profile: 'full', fingerprint: 'deadbeefdeadbeef' });
    expect(stale!.status).toBe(409);
    expect(await stale!.json()).toMatchObject({ success: false, data: { reason: 'settings-changed' } });
    const ok = await post('/api/settings/hooks/apply', { profile: 'full', fingerprint: await settingsFingerprint() });
    expect(ok!.status).toBe(200);
    const { data } = (await ok!.json()) as { data: { backupPath: string; unchanged: boolean; backupRemoved: boolean } };
    expect(data.unchanged).toBe(false);
    expect(data.backupRemoved).toBe(false);
    expect(existsSync(data.backupPath)).toBe(true);
  });

  it('POST /hooks/apply — 깨진 settings.json 이면 409 settings-unreadable, 미리보기는 unreadable', async () => {
    writeFileSync(getSettingsPath(), '{ broken');
    const { data: pv } = (await (await route('/api/settings/hooks/preview?profile=full'))!.json()) as { data: { unreadable: boolean; noop: boolean; fingerprint: string } };
    expect(pv).toMatchObject({ unreadable: true, noop: false });
    const res = await post('/api/settings/hooks/apply', { profile: 'full', fingerprint: pv.fingerprint });
    expect(res!.status).toBe(409);
    expect(await res!.json()).toMatchObject({ success: false, data: { reason: 'settings-unreadable' } });
    expect(readSettings()).toBe('{ broken');
    expect(backupNames()).toEqual([]);
  });

  it('POST /hooks/apply — fingerprint 가 문자열이 아니면 400', async () => {
    const res = await post('/api/settings/hooks/apply', { profile: 'full', fingerprint: 1 });
    expect(res!.status).toBe(400);
  });

  it('GET /hooks/undo — 설치 뒤 { undo: { backupPath, createdAt } }, 되돌린 뒤 { undo: null }', async () => {
    writeSettings(userSettings);
    expect(await (await route('/api/settings/hooks/undo'))!.json()).toEqual({ success: true, data: { undo: null } });
    await applyHookProfile('full');
    const { data } = (await (await route('/api/settings/hooks/undo'))!.json()) as { data: { undo: { backupPath: string; createdAt: number } } };
    expect(data.undo.backupPath).toContain('settings.json.spyglass-bak-');
    expect(typeof data.undo.createdAt).toBe('number');
    const restored = await post('/api/settings/hooks/restore', { backupPath: data.undo.backupPath });
    expect(restored!.status).toBe(200);
    expect(await (await route('/api/settings/hooks/undo'))!.json()).toEqual({ success: true, data: { undo: null } });
  });
});
