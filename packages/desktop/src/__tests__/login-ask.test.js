/**
 * login-ask.test.js — 로그인 시 시작을 첫 실행에 한 번 묻기 (5.0.0 C1, 기획 대장 결정 · menubar-plan.md 결정 4).
 *
 * 단정:
 *   - 패키징된 macOS 앱의 첫 실행에만 앱 확인 창으로 묻는다. [시작할 때 열기](기본·첫 초점) · [열지 않기]. '나중에' 없음.
 *   - 어느 쪽을 고르든(창을 Esc 로 닫아도 = 열지 않기) 다시 묻지 않는다 — '물었음' 은 userData 상태 파일.
 *   - 묻지 않는 경우: 개발 실행(!isPackaged)·macOS 아님 / 이미 물었음 / 이미 로그인 항목에 있음(물었음으로 남겨 다시 묻지 않음).
 *   - 업데이트 제안이 있으면 업데이트 창을 먼저 — 이번에는 묻지 않고 상태도 남기지 않아 다음 실행에 묻는다.
 *   - [시작할 때 열기] 면 로그인 항목을 켠다. [열지 않기] 면 건드리지 않는다.
 *   - 상태 파일이 깨졌거나 읽지 못하면 묻지 않았던 것으로 본다(한 번 더 묻는 쪽이 놓치는 것보다 낫다).
 */
import { describe, expect, it } from 'bun:test';
import { askLoginItemOnce, decideLoginAsk, loginAskDialogOptions, readLoginAskState } from '../main/login-ask.js';

function fakeApp({ isPackaged = true, openAtLogin = false } = {}) {
  const calls = [];
  return {
    calls,
    isPackaged,
    getLoginItemSettings: () => ({ openAtLogin }),
    setLoginItemSettings: (o) => { calls.push(o); openAtLogin = o.openAtLogin; },
  };
}
function fakeFs(initial = null) {
  const files = new Map(initial == null ? [] : [['/u/login-ask.json', initial]]);
  return {
    files,
    readFileSync: (p) => { if (!files.has(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return files.get(p); },
    writeFileSync: (p, s) => { files.set(p, s); },
    mkdirSync: () => {},
  };
}
const base = (o = {}) => ({ platform: 'darwin', isPackaged: true, openAtLogin: false, asked: false, updateOffered: false, ...o });

describe('decideLoginAsk', () => {
  it('패키징된 macOS 첫 실행이면 묻는다', () => {
    expect(decideLoginAsk(base())).toBe('ask');
  });
  it('개발 실행·macOS 아님은 묻지 않는다', () => {
    expect(decideLoginAsk(base({ isPackaged: false }))).toBe('unsupported');
    expect(decideLoginAsk(base({ platform: 'linux' }))).toBe('unsupported');
  });
  it('이미 물었으면, 이미 로그인 항목에 있으면 묻지 않는다', () => {
    expect(decideLoginAsk(base({ asked: true }))).toBe('asked');
    expect(decideLoginAsk(base({ openAtLogin: true }))).toBe('enabled');
  });
  it('업데이트 제안이 있으면 다음 실행으로 미룬다', () => {
    expect(decideLoginAsk(base({ updateOffered: true }))).toBe('defer');
  });
});

describe('askLoginItemOnce', () => {
  const run = async ({ app = fakeApp(), fs = fakeFs(), response = 0, updateOffered = false } = {}) => {
    const shown = [];
    const result = await askLoginItemOnce({
      app, platform: 'darwin', fs, statePath: '/u/login-ask.json', locale: 'ko', now: () => 1000,
      updateOffered: () => updateOffered,
      showMessageBox: async (opts) => { shown.push(opts); return { response }; },
    });
    return { app, fs, shown, result };
  };

  it('[시작할 때 열기] 면 로그인 항목을 켜고 물었음을 남긴다', async () => {
    const { app, fs, shown, result } = await run({ response: 0 });
    expect(shown).toHaveLength(1);
    expect(app.calls).toEqual([{ openAtLogin: true }]);
    expect(result).toBe('opened');
    expect(JSON.parse(fs.files.get('/u/login-ask.json'))).toEqual({ asked: true, answer: 'open', at: 1000 });
  });

  it('[열지 않기](Esc 포함)면 건드리지 않고 물었음을 남긴다 — 다음 실행에 다시 묻지 않는다', async () => {
    const first = await run({ response: 1 });
    expect(first.app.calls).toEqual([]);
    expect(first.result).toBe('declined');
    const again = await run({ fs: first.fs });
    expect(again.shown).toHaveLength(0);
    expect(again.result).toBe('asked');
  });

  it('이미 로그인 항목에 있으면 묻지 않고 물었음만 남긴다(나중에 풀려도 조용히 다시 켜지 않는다)', async () => {
    const { shown, fs, result } = await run({ app: fakeApp({ openAtLogin: true }) });
    expect(shown).toHaveLength(0);
    expect(result).toBe('enabled');
    expect(JSON.parse(fs.files.get('/u/login-ask.json'))).toMatchObject({ asked: true, answer: 'already-enabled' });
  });

  it('업데이트 제안이 있으면 묻지 않고 상태도 남기지 않는다', async () => {
    const { shown, fs, result } = await run({ updateOffered: true });
    expect(shown).toHaveLength(0);
    expect(result).toBe('defer');
    expect(fs.files.has('/u/login-ask.json')).toBe(false);
  });

  it('개발 실행은 아무것도 하지 않는다', async () => {
    const { shown, fs, result } = await run({ app: fakeApp({ isPackaged: false }) });
    expect([shown.length, fs.files.size, result]).toEqual([0, 0, 'unsupported']);
  });
});

describe('readLoginAskState · loginAskDialogOptions', () => {
  it('없거나 깨진 상태 파일은 묻지 않았던 것으로 본다', () => {
    expect(readLoginAskState(fakeFs(), '/u/login-ask.json')).toEqual({ asked: false });
    expect(readLoginAskState(fakeFs('{not json'), '/u/login-ask.json')).toEqual({ asked: false });
    expect(readLoginAskState(fakeFs('{"asked":true}'), '/u/login-ask.json')).toEqual({ asked: true });
  });

  it('확인 창 — 질문 창, [시작할 때 열기] 가 기본·첫 초점, Esc 는 [열지 않기]', () => {
    const o = loginAskDialogOptions('ko');
    expect(o).toMatchObject({ type: 'question', defaultId: 0, cancelId: 1 });
    expect(o.buttons).toHaveLength(2);
    expect(o.title).toBe('Mac 을 켤 때 spyglass 도 시작할까요?');
    expect(o.message).toBe('Mac 을 켤 때 spyglass 도 시작할까요?');
    expect(o.detail).toContain('로그인 항목');
    for (const lang of ['en', 'ja', 'zh']) {
      const l = loginAskDialogOptions(lang);
      expect(l.title).not.toBe(o.title);
      expect(l.buttons.every((b) => typeof b === 'string' && b.length > 0)).toBe(true);
    }
  });
});

describe('main.js 연결 — 서버 준비·첫 창 뒤에만, 첫 업데이트 확인을 기다린 다음', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(import.meta.dir, '../main/main.js'), 'utf8');
  it('loadURL 뒤 startAutoUpdate 의 첫 확인을 askLoginAfter 로 넘긴다(서버 실패 경로에서는 묻지 않는다)', () => {
    const ready = src.slice(src.indexOf('app.whenReady().then('));
    const tryBlock = ready.slice(ready.indexOf('const result = await ensureServer'), ready.indexOf('} catch (err) {'));
    expect(tryBlock.indexOf('await mainWindow.loadURL(serverOrigin)')).toBeLessThan(tryBlock.indexOf('askLoginAfter(firstUpdateCheck)'));
    expect(tryBlock).toContain('const firstUpdateCheck = startAutoUpdate(');
    const catchBlock = ready.slice(ready.indexOf('} catch (err) {'), ready.indexOf('} finally {'));
    expect(catchBlock).not.toContain('askLoginAfter');
  });
  it('업데이트 제안 판정은 updateOffer.plan(), 상태 파일은 userData', () => {
    expect(src).toContain("updateOffered: () => updateOffer.plan() != null");
    expect(src).toContain("path.join(app.getPath('userData'), 'login-ask.json')");
  });
});
