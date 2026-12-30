/**
 * tray.js — 메뉴 막대 아이콘(Tray): 상주, 아이콘 4모양 + 옆 글자, 메뉴 ①상태 ②한도 ③오늘 ④손볼 세션 ⑤업데이트 ⑥열기 ⑦종료.
 *
 * 입력: 사용자가 컨펌한 시안(허브 `.claude/docs/design/spyglass-layout/menubar.html`)과 기획
 *   (허브 `.claude/docs/spyglass/ux-clarity/menubar-plan.md`). 네이티브 메뉴(팝오버 아님), 16px 흑백 템플릿 이미지,
 *   색·움직임 없음. 업데이트는 아이콘에 올리지 않는다(메뉴 ⑤ 만). 4모양의 그림은 앱 아이콘과 같은 조준 렌즈
 *   (assets/tray/<모양>.svg → scripts/build-tray-icons.sh)이고, 주의·끊김에만 색 점이 붙는다.
 *
 * 책임:
 *   - Tray 를 만들고, 판정(tray-state.js judgeTray)이 바뀌면 아이콘·툴팁·메뉴를 바꾼다.
 *   - 서버 확인 주기는 tray-poller.js(60초 틱 하나에 생존 확인 하나, /api/status 120초, 세부 확인 300초, 실패 백오프).
 *     절전 중 멈춤·깨어나면 한 번. 세부 확인(checkDetail)은 활성 세션·한도·오늘을 묻고, 활성 세션이 있을 때만
 *     컨텍스트·연속 실패를 묻는다. 서버 응답을 판정 입력으로 고르는 것은 tray-data.js.
 *   - 아이콘 옆 글자(한도 경고 82%·막힘 15:40)는 Tray.setTitle. 주의·끊김 아이콘은 색 점 이미지(막대 밝기별 두 벌),
 *     메뉴가 열린 동안(눌린 상태)은 흑백 템플릿.
 *   - 메뉴 줄 제목·값·보조 정보는 menuItemText 로 label·sublabel(macOS 14.4+, 그 아래는 한 줄 호환안).
 *   - /api/status 에 실려 온 새 알림을 시스템 알림으로 띄운다(alert-notifier.js — 요청을 더 보내지 않는다).
 *   - 메뉴가 열려 있는 동안은 다시 그리지 않는다(줄 순서 고정) — 닫힐 때 밀린 것을 반영한다.
 *   - 메뉴 줄의 할 일(open·restart-server·show-recovery·copy-diagnostics·update·quit)을 main.js 가 준 함수로 실행한다.
 *     quit 은 app.quit() — 앱만 끝나고 서버는 그대로 돈다(앱은 보기 전용, server-process.js). 묻지 않는다.
 *
 * 의존성: electron(Tray·Menu·nativeImage·nativeTheme·systemPreferences·powerMonitor·app), tray-state.js, tray-data.js, tray-poller.js.
 * 호출 흐름: main.js app.whenReady → startTray(ctx) → poller.start
 *            server-process onManagedExit → tray.serverExited() · 업데이트·가리기 상태 변경 → tray.refresh()
 */

import { app, Menu, nativeImage, nativeTheme, powerMonitor, systemPreferences, Tray } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeTray, menuItemText, supportsSublabel, trayBesideText, trayIcon, trayMenuRows, trayTooltip } from './tray-state.js';
import { pickAttention, pickQuota, readLimits, readToday } from './tray-data.js';
import { createTrayPoller } from './tray-poller.js';
import { createAlertNotifier } from './alert-notifier.js';
import { notify } from './notify.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICON_DIR = path.join(__dirname, '..', 'assets', 'tray');
/** 요청 하나의 시간 제한 — 응답이 늦은 것도 실패로 센다. */
const REQUEST_TIMEOUT_MS = 3000;
/** 연속 실패를 볼 기간 — 지금 막혀 있는 세션만(어제 막혔다 풀린 세션은 빼고). */
const FRICTION_WINDOW_MS = 30 * 60_000;
/** 컨텍스트를 한 번에 물을 세션 수 상한 — 서버 routes/sessions-context.ts MAX_IDS. */
const MAX_CONTEXT_IDS = 100;
/** /api/usage/today 가 없는 서버(404)면 이만큼 쉰다 — 서버가 업데이트되면 다시 쓴다. */
const TODAY_RETRY_MS = 60 * 60_000;

/**
 * 아이콘 이미지 — 정상·판정 전은 템플릿(이름이 Template 로 끝나 macOS 가 막대 밝기·강조에 맞춰 색을 바꾼다), 주의·끊김은
 * 색 점이 든 색 이미지(tray-state.js trayIcon — 막대 밝기별 두 벌). @2x 는 Electron 이 같은 이름으로 고른다.
 */
function iconFor(shape, dark) {
  const { file, template } = trayIcon(shape, dark);
  const img = nativeImage.createFromPath(path.join(ICON_DIR, file));
  img.setTemplateImage(template);
  return img;
}

/** 눌린(메뉴가 열린) 상태 — 늘 템플릿. 색 이미지는 macOS 가 강조 배경에 맞춰 바꾸지 않아, 열린 동안은 흑백으로 대비를 지킨다. */
function pressedIconFor(shape) {
  const img = nativeImage.createFromPath(path.join(ICON_DIR, `tray-${shape}Template.png`));
  img.setTemplateImage(true);
  return img;
}

/**
 * 메뉴 막대가 어두운가 — 시스템 외관(AppleInterfaceStyle)을 직접 읽는다. 이 앱은 창 제목 표시줄을 맞추려고
 * nativeTheme.themeSource = 'dark' 로 고정해서(main.js) nativeTheme.shouldUseDarkColors 는 늘 true 다 — 막대 판단에 못 쓴다.
 * 밝은 모드에서도 배경 그림 따라 막대가 어둡게 보이는 경우는 구분하지 못한다(실기기 확인 항목).
 */
function menuBarIsDark() {
  try { return systemPreferences.getUserDefault('AppleInterfaceStyle', 'string') === 'Dark'; } catch { return false; }
}

/** MenuItem.sublabel 이 보이는 macOS 인가(14.4+) — 실행 중 바뀌지 않는다. */
const SUBLABEL = supportsSublabel(process.platform, typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : '0');

/**
 * @param {{
 *   getOrigin: () => string | null,
 *   getServerOwner: () => 'app' | 'external' | 'none',
 *   isUpdating: () => boolean,
 *   isMasked: () => boolean,
 *   getUpdate: () => { state: string, version: string | null },
 *   actions: {
 *     openUpdate: () => void,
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
  let snapshot = { health: { lastOkAt: null, consecutiveFailures: 0 }, status: null, statusAt: null, detail: null, detailAt: null };
  let todayRetryAt = 0;
  let menuOpen = false;
  let dirty = false;
  let shownIcon = null;

  const tray = new Tray(iconFor('pending', menuBarIsDark()));

  const fetchJson = async (route, onStatus) => {
    const origin = ctx.getOrigin();
    if (!origin) return null;
    const res = await fetch(`${origin}${route}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    onStatus?.(res.status);
    return res.ok ? res.json() : null;
  };
  /** 나머지 요청 하나 — 실패하면 null(그 줄만 숨는다). */
  const optional = (route, onStatus) => fetchJson(route, onStatus).then((r) => r?.data ?? null, () => null);

  /**
   * 세부 확인 — 첫 요청 /api/sessions/active 가 답하지 않으면 null(생존 확인일 때 실패로 센다).
   * 유휴(활성 세션 없음)면 3요청: 활성 세션·한도·오늘. 활성 세션이 있으면 컨텍스트·연속 실패 2요청을 더한다.
   */
  async function checkDetail() {
    const active = await fetchJson('/api/sessions/active');
    if (!Array.isArray(active?.data)) return null;
    const sessions = active.data;
    const ids = sessions.map((x) => x?.id).filter((id) => typeof id === 'string').slice(0, MAX_CONTEXT_IDS);
    const now = Date.now();
    const askToday = now >= todayRetryAt;
    const [limits, usageToday, context, friction] = await Promise.all([
      optional('/api/usage/limits'),
      // 평소 대비(ADR-417 ADR-002) — 이 API 가 없는 서버면 한동안 묻지 않고 /api/status 오늘 세션 수로 대신한다.
      askToday ? optional('/api/usage/today', (code) => { if (code === 404) todayRetryAt = now + TODAY_RETRY_MS; }) : null,
      ids.length > 0 ? optional(`/api/sessions/context?ids=${ids.map(encodeURIComponent).join(',')}`) : null,
      ids.length > 0 ? optional(`/api/friction?from=${now - FRICTION_WINDOW_MS}`) : null,
    ]);
    return { sessions, limits, usageToday, context, friction };
  }
  const alerts = createAlertNotifier({ notify, open: ctx.actions.open, isMasked: ctx.isMasked, getLocale: () => app.getLocale() });
  const poller = createTrayPoller({
    // service 필드로 spyglass 인지 확인한다(서버 runtime/dispatch.ts /health — 훅도 같은 필드로 판별).
    checkHealth: async () => (await fetchJson('/health'))?.service === 'spyglass',
    checkStatus: async () => (await fetchJson('/api/status'))?.data ?? null,
    checkDetail,
    onUpdate: (s) => { snapshot = s; render(); alerts.show(s.status?.alerts); },
  });

  /** 판정 입력 — 세부 확인 값은 몇 분 묵을 수 있어 그리는 시각 기준으로 다시 고른다(리셋 지난 한도 창은 빠진다). */
  function inputs(now) {
    const d = snapshot.detail;
    const limits = readLimits(d?.limits, now);
    return {
      limits,
      quota: pickQuota(limits),
      today: readToday(d?.usageToday, snapshot.status?.today),
      attention: pickAttention(d?.sessions, d?.context, d?.friction),
    };
  }

  function judge(now, x) {
    return judgeTray({
      now, startedAt, updating: ctx.isUpdating(), serverOwner: ctx.getServerOwner(),
      serverExited, restartFailed, health: snapshot.health, status: snapshot.status,
      quota: x.quota, attention: x.attention,
    });
  }

  function run(action) {
    switch (action.type) {
      case 'open': ctx.actions.open(action.path); break;
      case 'restart-server': restart(); break;
      case 'show-recovery': ctx.actions.showRecovery(); break;
      case 'copy-diagnostics': ctx.actions.copyDiagnostics(); break;
      case 'update': ctx.actions.openUpdate(); break; // 창을 열고 기존 업데이트 확인 창(main.js openUpdateFromTray)
      case 'quit': app.quit(); break; // 앱만 끝난다 — 서버는 계속 돈다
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
    const now = Date.now();
    const x = inputs(now);
    const j = judge(now, x);
    const locale = app.getLocale();
    const dark = menuBarIsDark();
    const iconKey = `${j.shape}:${dark}`;
    if (iconKey !== shownIcon) {
      tray.setImage(iconFor(j.shape, dark));
      tray.setPressedImage(pressedIconFor(j.shape));
      shownIcon = iconKey;
    }
    // 옆 글자 — 숫자 폭을 고정해 82% → 83% 처럼 바뀔 때 메뉴 막대 항목이 흔들리지 않게(Electron Tray.setTitle fontType, macOS).
    tray.setTitle(trayBesideText(j, { now, locale }), { fontType: 'monospacedDigit' });
    tray.setToolTip(trayTooltip(j.shape, locale));
    const u = ctx.getUpdate();
    const rows = trayMenuRows(j, {
      now, locale,
      limits: x.limits, today: x.today, attention: x.attention, masked: ctx.isMasked(),
      update: (u.state === 'available' || u.state === 'failed') && u.version ? { version: u.version, failed: u.state === 'failed' } : null,
    });
    const menu = Menu.buildFromTemplate(rows.map((r) => (r.type === 'separator'
      ? { type: 'separator' }
      : {
        // 제목·값·보조 정보 → label·sublabel(배지 없음 — tray-state.js menuItemText).
        ...menuItemText(r, { sublabel: SUBLABEL, locale }),
        enabled: r.enabled !== false,
        ...(r.accelerator ? { accelerator: r.accelerator } : {}),
        // MenuItem.toolTip 은 macOS 만 보인다(Electron MenuItemConstructorOptions "toolTip — macOS, Hover text").
        ...(r.tip ? { toolTip: r.tip } : {}),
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

  // 시스템 외관(밝게·어둡게)이 바뀌면 색 점 이미지 벌을 바꾼다. themeSource 를 고정해도 시스템 변경 때 updated 가 온다
  //   (Electron nativeTheme 'updated' — 기저 NSApp effectiveAppearance 변경). 못 받더라도 60초 틱마다 다시 그리며 맞춘다.
  nativeTheme.on('updated', () => render());
  powerMonitor.on('suspend', () => poller.pause());
  powerMonitor.on('resume', () => { poller.resume().catch(() => {}); });

  render();
  poller.start().catch(() => {});
  // 첫 응답이 끝내 없을 때 판정 전 → 끊김(30초)으로 넘어가도록 한 번 더 그린다(확인 결과가 오지 않아도).
  setTimeout(render, 31_000).unref?.();

  return {
    /** 앱이 켜져 있는 동안 이번에 띄운 서버가 끝났다 — 바로 끊김. */
    serverExited() { serverExited = true; restartFailed = false; render(); poller.checkNow().catch(() => {}); },
    /** 업데이트 진행 상태 등 바깥 상태가 바뀌었다. */
    refresh() { render(); },
    /** 서버를 새로 띄웠다(주소가 바뀌었을 수 있다) — 바로 다시 본다. */
    serverStarted() { serverExited = false; restartFailed = false; render(); poller.checkNow().catch(() => {}); },
  };
}
