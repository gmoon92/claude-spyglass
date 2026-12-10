/**
 * menu.js — macOS 네이티브 메뉴바 정의.
 *
 * 책임:
 *   - macOS HIG 를 따르는 표준 메뉴 구조(App / Edit / View / Window / Help)를 만든다.
 *   - 업데이트 제안(앱·brew services 서버)이 있으면 앱 메뉴 맨 위에 업데이트 항목(desktop-text menu.update·menu.server)을 둔다
 *     (사용자 결정 2026-12-10 — 알림 → 클릭해야 설치·재시작).
 *
 * 언어: 시스템 언어(app.getLocale())로 desktop-text.js 의 메뉴 문구를 고른다. role 항목도 label 을 직접 준다 —
 *   앱 번들에 언어 폴더가 없어 macOS·Electron 이 role 이름을 영어로만 보이기 때문이다.
 *
 * 의존성: electron.Menu, electron.app, auto-updater(checkForUpdates·applyUpdate), update-offer(updateMenuLabel), desktop-text
 * 호출 흐름: main.js → buildAppMenu(offer) → Menu.setApplicationMenu()  (제안이 바뀔 때마다 다시)
 */

import { Menu, app, shell } from 'electron';
import { checkForUpdates, applyUpdate, applyServerUpgrade } from './auto-updater.js';
import { updateMenuLabel, serverUpdateMenuLabel } from './update-offer.js';
import { desktopText } from './desktop-text.js';
import { REPO_URL } from './update-source.js';

/**
 * macOS 표준 메뉴를 빌드해서 활성화한다. macOS 외 플랫폼에서는 메뉴 자체를 비활성(null)으로 둔다.
 * @param {{ version: string } | null} [offer] 업데이트 제안(auto-updater updateOffer.get()). 있으면 업데이트 항목을 단다.
 * @param {{ version: string } | null} [serverOffer] brew services 서버 맞추기 제안(serverUpgradeOffer.get()).
 */
export function buildAppMenu(offer = null, serverOffer = null) {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }

  const locale = app.getLocale();
  const m = desktopText(locale).menu;
  const name = app.name;
  const updateLabel = updateMenuLabel(offer, locale);
  const serverLabel = serverUpdateMenuLabel(serverOffer, locale);

  const template = [
    {
      label: app.name,
      submenu: [
        ...(updateLabel
          ? [{ label: updateLabel, click: () => { applyUpdate().catch(() => {}); } }]
          : []),
        ...(serverLabel
          ? [{ label: serverLabel, click: () => { applyServerUpgrade().catch(() => {}); } }]
          : []),
        ...(offer || serverOffer ? [{ type: 'separator' }] : []),
        { role: 'about', label: m.about(name) },
        { type: 'separator' },
        {
          // 명시 체크 — 최신 버전이어도 "최신입니다" 알림으로 사용자에게 결과를 확실히 전달.
          label: m.checkForUpdates,
          click: () => { checkForUpdates({ interactive: true }).catch(() => {}); },
        },
        { type: 'separator' },
        { role: 'services', label: m.services },
        { type: 'separator' },
        { role: 'hide', label: m.hide(name) },
        { role: 'hideOthers', label: m.hideOthers },
        { role: 'unhide', label: m.unhide },
        { type: 'separator' },
        { role: 'quit', label: m.quit(name) },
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
      ],
    },
    {
      label: m.view,
      submenu: [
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
      label: m.window,
      submenu: [
        { role: 'minimize', label: m.minimize },
        { role: 'zoom', label: m.zoom },
        { type: 'separator' },
        { role: 'front', label: m.front },
        { type: 'separator' },
        { role: 'window' },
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
