/**
 * menu.js — macOS 네이티브 메뉴바 정의.
 *
 * 책임:
 *   - macOS HIG 를 따르는 표준 메뉴 구조(App / Edit / View / Window / Help)를 만든다.
 *   - 업데이트 제안(앱·brew services 서버)이 있으면 앱 메뉴 맨 위에 "spyglass X.Y.Z 업데이트 — 누르면 업데이트 후 다시 시작" 항목을 둔다
 *     (사용자 결정 2026-12-10 — 알림 → 클릭해야 설치·재시작).
 *
 * 의존성: electron.Menu, electron.app, auto-updater(checkForUpdates·applyUpdate), update-offer(updateMenuLabel)
 * 호출 흐름: main.js → buildAppMenu(offer) → Menu.setApplicationMenu()  (제안이 바뀔 때마다 다시)
 */

import { Menu, app, shell } from 'electron';
import { checkForUpdates, applyUpdate, applyServerUpgrade } from './auto-updater.js';
import { updateMenuLabel, serverUpdateMenuLabel } from './update-offer.js';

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

  const template = [
    {
      label: app.name,
      submenu: [
        ...(updateMenuLabel(offer)
          ? [{ label: updateMenuLabel(offer), click: () => { applyUpdate().catch(() => {}); } }]
          : []),
        ...(serverUpdateMenuLabel(serverOffer)
          ? [{ label: serverUpdateMenuLabel(serverOffer), click: () => { applyServerUpgrade().catch(() => {}); } }]
          : []),
        ...(offer || serverOffer ? [{ type: 'separator' }] : []),
        { role: 'about' },
        { type: 'separator' },
        {
          // 명시 체크 — 최신 버전이어도 "최신입니다" 알림으로 사용자에게 결과를 확실히 전달.
          label: 'Check for Updates…',
          click: () => { checkForUpdates({ interactive: true }).catch(() => {}); },
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
        { type: 'separator' },
        { role: 'window' },
      ],
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'spyglass GitHub',
          click: async () => {
            await shell.openExternal('https://github.com/');
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
