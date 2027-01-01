/**
 * menu.js — macOS 네이티브 메뉴바 정의.
 *
 * 책임:
 *   - macOS HIG 를 따르는 표준 메뉴 구조(App / Edit / View / Window / Help)를 만든다.
 *   - 업데이트 제안(앱 + 붙은 brew services 서버, 하나)이 있으면 앱 메뉴 맨 위에 항목 하나(desktop-text menu.update)를 둔다.
 *     누르면 확인 창이 열린다(창 안, 못 띄우면 macOS 확인 창) — 설치는 확인 뒤에만.
 *   - 설정·화면 이동·찾기는 main.js 가 넘긴 동작을 부른다. 창이 닫혀 있으면 창을 연다.
 *
 * 언어: 고른 언어(language.js)로 desktop-text.js 의 메뉴 문구를 고른다. role 항목도 label 을 직접 준다 —
 *   앱 번들에 언어 폴더가 없어 macOS·Electron 이 role 이름을 영어로만 보이기 때문이다.
 *
 * 의존성: electron.Menu, auto-updater(checkForUpdates·openUpdateDialog), update-offer(updateMenuLabel), desktop-text
 * 호출 흐름: main.js → buildAppMenu(plan, actions) → Menu.setApplicationMenu()  (제안이 바뀔 때마다 다시)
 */

import { Menu, shell } from 'electron';
import { checkForUpdates, openUpdateDialog } from './auto-updater.js';
import { updateMenuLabel } from './update-offer.js';
import { DESKTOP_TEXT, desktopText } from './desktop-text.js';
import { appLocale } from './language.js';
import { REPO_URL } from './update-source.js';

/** 메뉴에 적는 앱 이름. app.name 은 꾸러미 이름(@spyglass/desktop)이고, app.setName 으로 바꾸면 자료 폴더가 옮겨진다. */
const APP_NAME = 'Claude Spyglass';

/**
 * macOS 표준 메뉴를 빌드해서 활성화한다. macOS 외 플랫폼에서는 메뉴 자체를 비활성(null)으로 둔다.
 * @param {{ version: string } | null} [plan] 업데이트 제안(auto-updater updateOffer.plan()). 있으면 업데이트 항목을 단다.
 * @param {{ goTo?: (route: string) => void, find?: () => void, travel?: (way: 'back' | 'forward') => void, pickLanguage?: (lang: string) => void }} [actions] 화면 이동·찾기·언어(main.js)
 */
export function buildAppMenu(plan = null, { goTo, find, travel, pickLanguage } = {}) {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }

  const locale = appLocale();
  const m = desktopText(locale).menu;
  const updateLabel = updateMenuLabel(plan, locale);

  const template = [
    {
      label: APP_NAME,
      submenu: [
        ...(updateLabel
          ? [{ label: updateLabel, click: () => { openUpdateDialog().catch(() => {}); } }, { type: 'separator' }]
          : []),
        { role: 'about', label: m.about(APP_NAME) },
        { type: 'separator' },
        {
          // 명시 체크 — 최신 버전이어도 "최신입니다" 알림으로 사용자에게 결과를 확실히 전달.
          label: m.checkForUpdates,
          click: () => { checkForUpdates({ interactive: true }).catch(() => {}); },
        },
        { type: 'separator' },
        { label: m.settings, accelerator: 'CmdOrCtrl+,', click: () => goTo?.('/settings') },
        {
          // 모르는 말로 떠 있어도 찾도록 영어 이름을 함께 적고, 고를 말은 그 말로 적는다.
          label: m.language,
          submenu: Object.entries(DESKTOP_TEXT).map(([lang, { name: label }]) => ({ label, type: 'radio', checked: lang === locale, click: () => pickLanguage?.(lang) })),
        },
        { type: 'separator' },
        { role: 'services', label: m.services },
        { type: 'separator' },
        { role: 'hide', label: m.hide(APP_NAME) },
        { role: 'hideOthers', label: m.hideOthers },
        { role: 'unhide', label: m.unhide },
        { type: 'separator' },
        { role: 'quit', label: m.quit(APP_NAME) },
      ],
    },
    {
      label: m.edit,
      submenu: [
        { role: 'undo', label: m.undo },
        { role: 'redo', label: m.redo },
        { type: 'separator' },
        { role: 'cut', label: m.cut },
        { role: 'copy', label: m.copy },
        { role: 'paste', label: m.paste },
        { role: 'selectAll', label: m.selectAll },
        { type: 'separator' },
        // ⌘F 는 화면이 먼저 받아 처리한다(web use-keyboard-shortcuts). 이 항목은 메뉴에서 눌렀을 때 쓴다.
        { label: m.find, accelerator: 'CmdOrCtrl+F', click: () => find?.() },
      ],
    },
    {
      label: m.view,
      submenu: [
        { label: m.today, accelerator: 'CmdOrCtrl+1', click: () => goTo?.('/') },
        { label: m.sessions, accelerator: 'CmdOrCtrl+2', click: () => goTo?.('/sessions') },
        { label: m.docs, accelerator: 'CmdOrCtrl+3', click: () => goTo?.('/docs') },
        { type: 'separator' },
        { label: m.back, accelerator: 'CmdOrCtrl+[', click: () => travel?.('back') },
        { label: m.forward, accelerator: 'CmdOrCtrl+]', click: () => travel?.('forward') },
        { type: 'separator' },
        { role: 'reload', label: m.reload },
        { role: 'forceReload', label: m.forceReload },
        { role: 'toggleDevTools', label: m.toggleDevTools },
        { type: 'separator' },
        { role: 'resetZoom', label: m.resetZoom },
        { role: 'zoomIn', label: m.zoomIn },
        { role: 'zoomOut', label: m.zoomOut },
        { type: 'separator' },
        { role: 'togglefullscreen', label: m.togglefullscreen },
      ],
    },
    {
      // macOS 가 열린 창 목록을 이 메뉴에 붙인다.
      role: 'window',
      label: m.window,
      submenu: [
        { role: 'close', label: m.close },
        { role: 'minimize', label: m.minimize },
        { role: 'zoom', label: m.zoom },
        { type: 'separator' },
        { role: 'front', label: m.front },
      ],
    },
    {
      role: 'help',
      label: m.help,
      submenu: [
        {
          label: m.github,
          click: async () => {
            await shell.openExternal(REPO_URL);
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
