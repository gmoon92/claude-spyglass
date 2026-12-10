/**
 * tray.js — 메뉴 막대 아이콘(Tray) 1단계: 상주, 아이콘 4모양, 메뉴 ①상태 ⑥열기 ⑦종료.
 *
 * 입력: 사용자가 컨펌한 시안(허브 `.claude/docs/design/spyglass-layout/menubar.html`)과 기획
 *   (허브 `.claude/docs/spyglass/ux-clarity/menubar-plan.md`). 네이티브 메뉴(팝오버 아님), 16px 흑백 템플릿 이미지,
 *   색·움직임 없음. 업데이트는 아이콘에 올리지 않는다(메뉴 ⑤ 는 2단계).
 *
 * 책임:
 *   - Tray 를 만들고, 판정(tray-state.js judgeTray)이 바뀌면 아이콘·툴팁·메뉴를 바꾼다.
 *   - 서버 확인 주기는 tray-poller.js(/health 60초, /api/status 120초, 실패 백오프). 절전 중 멈춤·깨어나면 한 번.
 *   - 메뉴가 열려 있는 동안은 다시 그리지 않는다(줄 순서 고정) — 닫힐 때 밀린 것을 반영한다.
 *   - 메뉴 줄의 할 일(open·restart-server·show-recovery·copy-diagnostics·quit)을 main.js 가 준 함수로 실행한다.
 *     quit 은 app.quit() — 기존 before-quit(활성 세션 확인, quit-guard.js)을 그대로 거친다.
 *
 * 의존성: electron(Tray·Menu·nativeImage·powerMonitor·app), tray-state.js, tray-poller.js.
 * 호출 흐름: main.js app.whenReady → startTray(ctx) → poller.start
 *            server-process onManagedExit → tray.serverExited() · 업데이트 상태 변경 → tray.refresh()
 */

import { app, Menu, nativeImage, powerMonitor, Tray } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeTray, trayMenuRows, trayTooltip } from './tray-state.js';
import { createTrayPoller } from './tray-poller.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICON_DIR = path.join(__dirname, '..', 'assets', 'tray');
/** 요청 하나의 시간 제한 — 응답이 늦은 것도 실패로 센다. */
const REQUEST_TIMEOUT_MS = 3000;

/** 모양별 템플릿 이미지 — 이름이 Template 로 끝나 macOS 가 메뉴 막대 밝기에 맞춰 색을 바꾼다. @2x 는 Electron 이 고른다. */
function iconFor(shape) {
  const img = nativeImage.createFromPath(path.join(ICON_DIR, `tray-${shape}Template.png`));
  img.setTemplateImage(true);
  return img;
}

/**
 * @param {{
 *   getOrigin: () => string | null,
 *   getManagedMode: () => string,
 *   isUpdating: () => boolean,
 *   actions: {
 *     open: (path: string) => void,
 *     restartServer: () => Promise<boolean>,
 *     showRecovery: () => void,
 *     copyDiagnostics: () => void,
 *   },
 * }} ctx
 */
export function startTray(ctx) {
  const startedAt = Date.now();
  let serverExited = false;
  let restartFailed = false;
  let snapshot = { health: { lastOkAt: null, consecutiveFailures: 0 }, status: null, statusAt: null };
  let menuOpen = false;
  let dirty = false;
  let shownShape = null;

  const tray = new Tray(iconFor('pending'));

  const fetchJson = async (route) => {
    const origin = ctx.getOrigin();
    if (!origin) return null;
    const res = await fetch(`${origin}${route}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    return res.ok ? res.json() : null;
  };
  const poller = createTrayPoller({
    // service 필드로 spyglass 인지 확인한다(서버 runtime/dispatch.ts /health — 훅도 같은 필드로 판별).
    checkHealth: async () => (await fetchJson('/health'))?.service === 'spyglass',
    checkStatus: async () => (await fetchJson('/api/status'))?.data ?? null,
    onUpdate: (s) => { snapshot = s; render(); },
  });

  function judge() {
    return judgeTray({
      now: Date.now(), startedAt, updating: ctx.isUpdating(), managedMode: ctx.getManagedMode(),
      serverExited, restartFailed, health: snapshot.health, status: snapshot.status,
    });
  }

  function run(action) {
    switch (action.type) {
      case 'open': ctx.actions.open(action.path); break;
      case 'restart-server': restart(); break;
      case 'show-recovery': ctx.actions.showRecovery(); break;
      case 'copy-diagnostics': ctx.actions.copyDiagnostics(); break;
      case 'quit': app.quit(); break; // before-quit → 활성 세션 확인(quit-guard) → 앱이 띄운 서버만 멈춘다
      default: break;
    }
  }

  async function restart() {
    const ok = await ctx.actions.restartServer().catch(() => false);
    serverExited = !ok;
    restartFailed = !ok;
    render();
    if (ok) await poller.checkNow();
  }

  function render() {
    if (menuOpen) { dirty = true; return; } // 열린 메뉴의 줄 순서를 바꾸지 않는다
    dirty = false;
    const j = judge();
    const locale = app.getLocale();
    if (j.shape !== shownShape) {
      tray.setImage(iconFor(j.shape));
      shownShape = j.shape;
    }
    tray.setToolTip(trayTooltip(j.shape, locale));
    const rows = trayMenuRows(j, { now: Date.now(), managedMode: ctx.getManagedMode(), locale });
    const menu = Menu.buildFromTemplate(rows.map((r) => (r.type === 'separator'
      ? { type: 'separator' }
      : {
        label: r.label,
        enabled: r.enabled !== false,
        ...(r.accelerator ? { accelerator: r.accelerator } : {}),
        ...(r.action ? { click: () => run(r.action) } : {}),
      })));
    menu.on('menu-will-show', () => { menuOpen = true; });
    menu.on('menu-will-close', () => {
      menuOpen = false;
      // 닫힘 이벤트 직후 같은 틱에 메뉴를 바꾸면 macOS 가 닫히는 메뉴를 다시 그리려 한다 — 한 틱 미룬다.
      if (dirty) setImmediate(render);
    });
    tray.setContextMenu(menu);
  }

  powerMonitor.on('suspend', () => poller.pause());
  powerMonitor.on('resume', () => { poller.resume().catch(() => {}); });

  render();
  poller.start().catch(() => {});
  // 첫 응답이 끝내 없을 때 판정 전 → 끊김(30초)으로 넘어가도록 한 번 더 그린다(확인 결과가 오지 않아도).
  setTimeout(render, 31_000).unref?.();

  return {
    /** 앱이 띄운 서버가 앱 모르게 끝났다 — 바로 끊김. */
    serverExited() { serverExited = true; restartFailed = false; render(); poller.checkNow().catch(() => {}); },
    /** 업데이트 진행 상태 등 바깥 상태가 바뀌었다. */
    refresh() { render(); },
    /** 서버를 새로 띄웠다(주소가 바뀌었을 수 있다) — 바로 다시 본다. */
    serverStarted() { serverExited = false; restartFailed = false; render(); poller.checkNow().catch(() => {}); },
  };
}
