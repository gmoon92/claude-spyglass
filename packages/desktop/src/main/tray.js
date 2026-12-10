/**
 * tray.js — 메뉴 막대 아이콘(Tray): 상주, 아이콘 4모양 + 옆 글자, 메뉴 ①상태 ②한도 ③오늘 ④손볼 세션 ⑤업데이트 ⑥열기 ⑦종료.
 *
 * 입력: 사용자가 컨펌한 시안(허브 `.claude/docs/design/spyglass-layout/menubar.html`)과 기획
 *   (허브 `.claude/docs/spyglass/ux-clarity/menubar-plan.md`). 네이티브 메뉴(팝오버 아님), 16px 흑백 템플릿 이미지,
 *   색·움직임 없음. 업데이트는 아이콘에 올리지 않는다(메뉴 ⑤ 만).
 *
 * 책임:
 *   - Tray 를 만들고, 판정(tray-state.js judgeTray)이 바뀌면 아이콘·툴팁·메뉴를 바꾼다.
 *   - 서버 확인 주기는 tray-poller.js(60초 틱 하나에 생존 확인 하나, /api/status 120초, 세부 확인 300초, 실패 백오프).
 *     절전 중 멈춤·깨어나면 한 번. 세부 확인(checkDetail)은 활성 세션·한도·오늘을 묻고, 활성 세션이 있을 때만
 *     컨텍스트·연속 실패를 묻는다. 서버 응답을 판정 입력으로 고르는 것은 tray-data.js.
 *   - 아이콘 옆 글자(한도 경고 82%·막힘 15:40)는 Tray.setTitle.
 *   - 메뉴가 열려 있는 동안은 다시 그리지 않는다(줄 순서 고정) — 닫힐 때 밀린 것을 반영한다.
 *   - 메뉴 줄의 할 일(open·restart-server·show-recovery·copy-diagnostics·update·quit)을 main.js 가 준 함수로 실행한다.
 *     quit 은 app.quit() — 기존 before-quit(활성 세션 확인, quit-guard.js)을 그대로 거친다.
 *
 * 의존성: electron(Tray·Menu·nativeImage·powerMonitor·app), tray-state.js, tray-data.js, tray-poller.js.
 * 호출 흐름: main.js app.whenReady → startTray(ctx) → poller.start
 *            server-process onManagedExit → tray.serverExited() · 업데이트·가리기 상태 변경 → tray.refresh()
 */

import { app, Menu, nativeImage, powerMonitor, Tray } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeTray, trayBesideText, trayMenuRows, trayTooltip } from './tray-state.js';
import { pickAttention, pickQuota, readLimits, readToday } from './tray-data.js';
import { createTrayPoller } from './tray-poller.js';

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
  let shownShape = null;

  const tray = new Tray(iconFor('pending'));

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
  const poller = createTrayPoller({
    // service 필드로 spyglass 인지 확인한다(서버 runtime/dispatch.ts /health — 훅도 같은 필드로 판별).
    checkHealth: async () => (await fetchJson('/health'))?.service === 'spyglass',
    checkStatus: async () => (await fetchJson('/api/status'))?.data ?? null,
    checkDetail,
    onUpdate: (s) => { snapshot = s; render(); },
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
      now, startedAt, updating: ctx.isUpdating(), managedMode: ctx.getManagedMode(),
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
    const now = Date.now();
    const x = inputs(now);
    const j = judge(now, x);
    const locale = app.getLocale();
    if (j.shape !== shownShape) {
      tray.setImage(iconFor(j.shape));
      shownShape = j.shape;
    }
    // 옆 글자 — 숫자 폭을 고정해 82% → 83% 처럼 바뀔 때 메뉴 막대 항목이 흔들리지 않게(Electron Tray.setTitle fontType, macOS).
    tray.setTitle(trayBesideText(j, { now, locale }), { fontType: 'monospacedDigit' });
    tray.setToolTip(trayTooltip(j.shape, locale));
    const u = ctx.getUpdate();
    const rows = trayMenuRows(j, {
      now, managedMode: ctx.getManagedMode(), locale,
      limits: x.limits, today: x.today, attention: x.attention, masked: ctx.isMasked(),
      update: u.state === 'available' && u.version ? { version: u.version } : null,
    });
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
