/**
 * menu-help-link.test.js — 도움말 > spyglass GitHub 이 저장소를 연다(4.16.2 — 예전엔 github.com 첫 화면).
 * 주소는 update-source.js REPO_URL 한 곳(릴리스 주소와 같은 저장소).
 */
import { describe, expect, it, mock } from 'bun:test';

const opened = [];
let template = null;
mock.module('electron', () => ({
  app: { getPreferredSystemLanguages: () => ['ko-KR'], name: '@spyglass/desktop', getVersion: () => '0.0.0', on() {}, relaunch() {}, quit() {} },
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => { template = t; return t; } },
  shell: { openExternal: async (url) => { opened.push(url); } },
  dialog: { showMessageBox: async () => ({ response: 1 }) },
  Notification: class { static isSupported() { return false; } },
}));

const { buildAppMenu } = await import('../main/menu.js');
const { REPO_URL } = await import('../main/update-source.js');

describe('도움말 메뉴', () => {
  it('spyglass GitHub 은 저장소 주소를 연다', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    buildAppMenu();
    const help = template.find((m) => m.role === 'help');
    await help.submenu[0].click();
    expect(REPO_URL).toBe('https://github.com/gmoon92/claude-spyglass');
    expect(opened).toEqual([REPO_URL]);
  });
});
