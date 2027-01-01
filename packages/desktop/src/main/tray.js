/**
 * tray.js — 메뉴 막대 아이콘(Tray). 모양과 곁의 글자를 바꾸고, 누르면 작은 창을 띄운다. 맥의 메뉴는 쓰지 않는다.
 *
 * 그림은 assets/tray/tray-<모양>Template(@2x).png 다. 원본은 brand 의 SVG 이고 scripts/build-icons.sh 가 만든다.
 * 기록이 멈추면 같은 그림을 옅게 그린다. 확인 주기는 tray-poller.js, 판정은 tray-state.js.
 * /api/status 에 실려 온 새 알림을 시스템 알림으로 띄운다(alert-notifier.js — 요청을 더 보내지 않는다).
 *
 * 의존성: electron(Tray·nativeImage·powerMonitor), tray-state.js, tray-poller.js, menubar-window.js(main.js 가 준다).
 * 호출 흐름: main.js app.whenReady → startTray(ctx) → poller.start
 *            server-process onManagedExit → tray.serverExited() · 업데이트 상태 변경 → tray.refresh()
 */

import { nativeImage, powerMonitor, Tray } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeTray, STARTING_MS, trayTooltip } from './tray-state.js';
import { createTrayPoller } from './tray-poller.js';
import { createAlertNotifier } from './alert-notifier.js';
import { withHiddenWord } from './desktop-text.js';
import { appLocale } from './language.js';
import { notify } from './notify.js';

const ICON_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'tray');
/** 요청 하나의 시간 제한 — 응답이 늦은 것도 실패로 센다. */
const REQUEST_TIMEOUT_MS = 3000;
/** 기록이 멈췄을 때의 짙기. */
const STOPPED_ALPHA = 0.4;
const PICTURES = { normal: 'ok', asking: 'wait', limit: 'near' };

/** 이름이 Template 로 끝나 macOS 가 막대 밝기와 눌림에 맞춰 색을 바꾼다. @2x 는 Electron 이 같은 이름으로 고른다. */
function iconFor(icon, stopped) {
  const full = nativeImage.createFromPath(path.join(ICON_DIR, `tray-${PICTURES[icon]}Template.png`));
  const image = stopped ? faded(full) : full;
  image.setTemplateImage(true);
  return image;
}

function faded(image) {
  const out = nativeImage.createEmpty();
  for (const scaleFactor of image.getScaleFactors()) {
    const { width, height } = image.getSize(scaleFactor);
    const buffer = image.toBitmap({ scaleFactor }).map((byte) => Math.round(byte * STOPPED_ALPHA));
    out.addRepresentation({ scaleFactor, width: Math.round(width * scaleFactor), height: Math.round(height * scaleFactor), buffer });
  }
  return out;
}

/**
 * @param {{
 *   getOrigin: () => string | null,
 *   getServerOwner: () => 'app' | 'external' | 'none',
 *   isUpdating: () => boolean,
 *   isMasked: () => boolean,
 *   popup: ReturnType<typeof import('./menubar-window.js').createMenubarWindow>,
 *   open: (path: string) => void,
 *   restartServer: () => Promise<boolean>,
 * }} ctx
 */
export function startTray(ctx) {
  const startedAt = Date.now();
  let serverExited = false;
  let restartFailed = false;
  let snapshot = { health: { lastOkAt: null, consecutiveFailures: 0 }, now: null, status: null };
  let drawn = '';

  const tray = new Tray(iconFor('normal', false));

  const fetchJson = async (route, onStatus) => {
    const origin = ctx.getOrigin();
    if (!origin) return null;
    const res = await fetch(`${origin}${route}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    onStatus?.(res.status);
    return res.ok ? JSON.parse(withHiddenWord(await res.text(), appLocale())) : null;
  };
  const alerts = createAlertNotifier({ notify, open: ctx.open, isMasked: ctx.isMasked, getLocale: appLocale });
  const poller = createTrayPoller({
    // service 필드로 spyglass 인지 확인한다(서버 runtime/dispatch.ts /health — 훅도 같은 필드로 판별).
    checkHealth: async () => (await fetchJson('/health'))?.service === 'spyglass',
    // 이 조회가 없는 옛 서버면 빈 답으로 본다 — 없다고 멈춘 것으로 세지 않게.
    readNow: async () => {
      let missing = false;
      const answer = await fetchJson('/api/now', (code) => { missing = code === 404; });
      return missing ? {} : answer?.data ?? null;
    },
    checkStatus: async () => (await fetchJson('/api/status'))?.data ?? null,
    onUpdate: (s) => { snapshot = s; render(); alerts.show(s.status?.alerts, s.now?.waiting); },
  });

  const judge = () => judgeTray({
    now: Date.now(), startedAt, updating: ctx.isUpdating(), serverOwner: ctx.getServerOwner(),
    serverExited, restartFailed, health: snapshot.health, talks: snapshot.now, status: snapshot.status,
  });

  function render() {
    const j = judge();
    const icon = `${j.icon} ${j.stopped}`;
    if (icon !== drawn) tray.setImage(iconFor(j.icon, j.stopped));
    drawn = icon;
    // 숫자 폭을 고정해 86% → 87% 처럼 바뀔 때 메뉴 막대 항목이 흔들리지 않게.
    tray.setTitle(j.beside, { fontType: 'monospacedDigit' });
    tray.setToolTip(trayTooltip(j, appLocale()));
    ctx.popup.show(j.server);
  }

  const toggle = () => ctx.popup.toggle(tray.getBounds());
  tray.on('click', toggle);
  tray.on('right-click', toggle);
  powerMonitor.on('suspend', () => poller.pause());
  powerMonitor.on('resume', () => { poller.resume().catch(() => {}); });

  render();
  poller.start().catch(() => {});
  // 첫 답이 끝내 없으면 확인 결과가 오지 않아도 멈춘 것으로 넘어가게 한 번 더 그린다.
  setTimeout(render, STARTING_MS + 1000).unref?.();

  return {
    /** 작은 창을 띄우거나 닫는다. */
    toggle,
    /** 앱이 켜져 있는 동안 이번에 띄운 서버가 끝났다 — 바로 멈춘 것으로. */
    serverExited() { serverExited = true; restartFailed = false; render(); poller.checkNow().catch(() => {}); },
    /** 업데이트 진행 상태나 언어가 바뀌었다. */
    refresh: render,
    /** 서버를 새로 띄웠다(주소가 바뀌었을 수 있다) — 바로 다시 본다. */
    serverStarted() { ctx.popup.serverStarted(); serverExited = false; restartFailed = false; render(); poller.checkNow().catch(() => {}); },
    /** 작은 창의 [다시 시작]. */
    async restart() {
      const ok = await ctx.restartServer().catch(() => false);
      if (ok) ctx.popup.serverStarted();
      serverExited = !ok;
      restartFailed = !ok;
      if (ok) await poller.checkNow().catch(() => {});
      render();
    },
    /** 서버가 마지막으로 답한 때. */
    lastOkAt: () => snapshot.health.lastOkAt,
  };
}
