/**
 * tray-state.js — 메뉴 막대 아이콘 모양 판정과 메뉴 줄 모델(순수, electron 무관 — 테스트에서 바로 부른다).
 *
 * 입력: 사용자가 컨펌한 시안(허브 `.claude/docs/design/spyglass-layout/menubar.html`)과 기획
 *   (허브 `.claude/docs/spyglass/ux-clarity/menubar-plan.md` "아이콘 판정 규칙"·"상태 변형"). 1단계는 메뉴 ①⑥⑦.
 *
 * 책임:
 *   - judgeTray: 앱 메인 프로세스가 아는 것(서버 응답·서버 종료 관측·업데이트 진행)과 /api/status 로 모양 4개 중 하나와
 *     ① 줄 종류를 정한다. 겹치면 앞이 보인다: 판정 전 → 끊김 → 주의 → 정상. 색·움직임은 쓰지 않는다(모양만).
 *   - trayMenuRows: 판정 → 메뉴 줄(문구·누르면 할 일·단축키·누를 수 있는지). electron Menu 로 바꾸는 것은 tray.js.
 *   - trayTooltip: "spyglass · 정상" — 툴팁·VoiceOver 가 읽는다.
 *   업데이트·한도·손볼 세션은 아이콘에 올리지 않거나(업데이트) 2·3단계다.
 *
 * 의존성: desktop-text.js(문구 4개 언어).
 * 호출 흐름: tray.js(poller 스냅샷·서버 이벤트·업데이트 상태 → judgeTray → trayMenuRows → Menu.buildFromTemplate)
 */

import { desktopText } from './desktop-text.js';

/** 판정 전에서 끊김으로 넘어가는 시간 — 기획의 추정값(자기 비평 4: 서버 시작 시간 실측으로 다시 정할 것). */
export const PENDING_TIMEOUT_MS = 30_000;
/** 끊김으로 보는 연속 실패 수 — 한 번 실패만으로는 띄우지 않는다(기획 확정 5). */
const OFFLINE_AFTER_FAILURES = 2;
/** 끊김으로 보는 수집 항목(훅) 오류 — 서버는 살아 있는데 기록이 들어오지 않는다. */
const HOOK_ERRORS = new Set(['settings-broken', 'not-registered', 'script-missing', 'not-receiving']);

/**
 * @typedef {'pending' | 'offline' | 'warning' | 'normal'} TrayShape
 * @typedef {'checking' | 'updating' | 'server-stopped' | 'restart-failed' | 'external-down' | 'hooks' | 'gap' | 'disk' | 'first-run' | 'normal'} TrayLine
 * @typedef {{ shape: TrayShape, line: TrayLine, lastEventAt: number | null, lastOkAt: number | null }} TrayJudgement
 */

/**
 * @param {{
 *   now: number, startedAt: number, updating: boolean, managedMode: string,
 *   serverExited: boolean, restartFailed: boolean,
 *   health: { lastOkAt: number | null, consecutiveFailures: number },
 *   status: { items?: Array<{ id: string, level: string, reason: string, detail?: Record<string, unknown> }>, gap?: unknown } | null,
 * }} s
 * @returns {TrayJudgement}
 */
export function judgeTray(s) {
  const items = s.status?.items ?? [];
  const find = (id) => items.find((it) => it.id === id);
  const hooks = find('hooks');
  const lastEventAt = typeof hooks?.detail?.lastEventAt === 'number' ? hooks.detail.lastEventAt : null;
  const lastOkAt = s.health.lastOkAt;
  const out = (shape, line) => ({ shape, line, lastEventAt, lastOkAt });

  // 1) 판정 전 — 업데이트·다시 시작 중(서버가 잠깐 내려가도 고장으로 보이지 않게), 첫 응답 전(30초까지).
  if (s.updating) return out('pending', 'updating');
  const neverAnswered = lastOkAt === null;
  if (neverAnswered && !s.serverExited && s.now - s.startedAt < PENDING_TIMEOUT_MS && s.health.consecutiveFailures < OFFLINE_AFTER_FAILURES) {
    return out('pending', 'checking');
  }

  // 2) 끊김 — 서버 종료 관측·연속 실패·첫 응답 없이 30초, 또는 수집(훅) 오류.
  const attached = s.managedMode === 'attached';
  if (s.serverExited) return out('offline', s.restartFailed ? 'restart-failed' : 'server-stopped');
  if (neverAnswered || s.health.consecutiveFailures >= OFFLINE_AFTER_FAILURES) {
    return out('offline', attached ? 'external-down' : 'server-stopped');
  }
  if (hooks?.level === 'error' && HOOK_ERRORS.has(hooks.reason)) return out('offline', 'hooks');

  // 3) 주의 — 수집 일부 이상. 프록시 미설치·업데이트 있음만으로는 띄우지 않는다(선택 기능·아이콘에 올리지 않음).
  if (s.status?.gap) return out('warning', 'gap');
  const disk = find('disk');
  if (disk && disk.level !== 'ok') return out('warning', 'disk');

  // 4) 정상 — 기록이 한 번도 없으면 첫 실행.
  return out('normal', lastEventAt === null ? 'first-run' : 'normal');
}

/** 지난 시간 문구 — 1분 미만 "방금", 그다음 분·시간·일. */
function ago(t, now, from) {
  const ms = Math.max(0, now - from);
  const min = Math.floor(ms / 60_000);
  if (min < 1) return t.justNow;
  if (min < 60) return t.minutesAgo(min);
  const hr = Math.floor(min / 60);
  if (hr < 24) return t.hoursAgo(hr);
  return t.daysAgo(Math.floor(hr / 24));
}

/**
 * @typedef {{ type: 'open', path: string } | { type: 'restart-server' } | { type: 'show-recovery' } | { type: 'copy-diagnostics' } | { type: 'quit' }} TrayAction
 * @typedef {{ type?: 'separator', label?: string, enabled?: boolean, action?: TrayAction, accelerator?: string }} TrayRow
 */

/**
 * 메뉴 줄 — ① 상태(+ 끊김이면 마지막 확인, 다시 시작 실패면 진단 정보 복사), 구분선, ⑥ 열기, ⑦ 종료.
 * 메뉴가 열려 있는 동안 줄 순서를 바꾸지 않는다 — 여기서 늘 같은 순서로 만들고, tray.js 는 열려 있는 동안 다시 그리지 않는다.
 * @param {TrayJudgement} j
 * @param {{ now: number, managedMode: string, locale?: string | null }} ctx
 * @returns {TrayRow[]}
 */
export function trayMenuRows(j, ctx) {
  const t = desktopText(ctx.locale).tray;
  const rows = [];
  const status = (label, action) => rows.push(action ? { label, enabled: true, action } : { label, enabled: false });
  switch (j.line) {
    case 'updating': status(t.updating); break;
    case 'checking': status(t.checking); break;
    case 'first-run': status(t.firstRun, { type: 'open', path: '/' }); break;
    case 'server-stopped': status(t.serverStopped, { type: 'restart-server' }); break;
    case 'restart-failed': status(t.restartFailed, { type: 'show-recovery' }); break;
    case 'external-down': status(t.externalDown, { type: 'show-recovery' }); break;
    case 'hooks': status(t.hooks, { type: 'open', path: '/settings#hooks' }); break;
    case 'gap': status(t.gap, { type: 'open', path: '/' }); break;
    // 설정 화면에 저장 공간 구역(앵커)이 아직 없다 — 설정 첫 화면으로(SettingsSheet SETTINGS_SECTION_IDS).
    case 'disk': status(t.disk, { type: 'open', path: '/settings' }); break;
    default: status(t.normal(ago(t, ctx.now, j.lastEventAt ?? ctx.now)), { type: 'open', path: '/' });
  }
  // 끊긴 동안에는 오래된 숫자 대신 "마지막 확인 ○분 전" 만 남긴다(기획 확정 5).
  if (j.shape === 'offline') rows.push({ label: t.lastCheck(ago(t, ctx.now, j.lastOkAt ?? ctx.now)), enabled: false });
  if (j.line === 'restart-failed') rows.push({ label: t.copyDiagnostics, enabled: true, action: { type: 'copy-diagnostics' } });

  // 업데이트로 다시 시작하는 몇 초 동안은 ⑥⑦ 을 흐리게(시안 "업데이트 중").
  const usable = j.line !== 'updating';
  rows.push({ type: 'separator' });
  rows.push({ label: t.open, enabled: usable, accelerator: 'CommandOrControl+O', action: { type: 'open', path: '/' } });
  rows.push({
    // 외부 서버(brew services 등)에 붙어 있으면 앱을 꺼도 서버는 계속 돈다.
    label: ctx.managedMode === 'attached' ? t.quitExternal : t.quit,
    enabled: usable, accelerator: 'CommandOrControl+Q', action: { type: 'quit' },
  });
  return rows;
}

/**
 * 툴팁 — 앱 이름과 상태. VoiceOver 가 메뉴 막대 항목을 이 이름으로 읽는다.
 * @param {TrayShape} shape
 * @param {string | null} [locale]
 */
export function trayTooltip(shape, locale) {
  return `spyglass · ${desktopText(locale).tray.shapes[shape]}`;
}
