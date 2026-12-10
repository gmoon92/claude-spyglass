/**
 * tray-state.js — 메뉴 막대 아이콘 모양 판정과 메뉴 줄 모델(순수, electron 무관 — 테스트에서 바로 부른다).
 *
 * 입력: 사용자가 컨펌한 시안(허브 `.claude/docs/design/spyglass-layout/menubar.html`)과 기획
 *   (허브 `.claude/docs/spyglass/ux-clarity/menubar-plan.md` "아이콘 판정 규칙"·"상태 변형"). 1단계는 메뉴 ①⑥⑦.
 *
 * 책임:
 *   - judgeTray: 앱 메인 프로세스가 아는 것(서버 응답·서버 종료 관측·업데이트 진행)과 /api/status·한도·손볼 세션으로
 *     모양 4개 중 하나와 ① 줄 종류를 정한다. 겹치면 앞이 보인다: 판정 전 → 끊김 → 주의 → 정상. 색·움직임은 쓰지 않는다.
 *   - trayMenuRows: 판정 + ②③④⑤ 값 → 메뉴 줄(문구·누르면 할 일·단축키·누를 수 있는지). electron Menu 로 바꾸는 것은 tray.js.
 *   - trayBesideText: 아이콘 옆 글자 — 한도 경고 "82%"·막힘 "15:40", 그 밖에는 없음.
 *   - trayTooltip: "spyglass · 정상" — 툴팁·VoiceOver 가 읽는다.
 *   업데이트는 아이콘에 올리지 않는다(메뉴 ⑤ 만).
 *
 * 문구: 화면에 보이는 글자(구분 기호 — · 포함)는 모두 desktop-text.js tray 묶음에만 둔다. 여기서는 숫자·시각 값만 만들어
 *   넘긴다 — 시안 문구가 바뀌면 desktop-text.js 만 고친다(줄 순서·숨김 규칙이 바뀔 때만 이 파일).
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
 * @typedef {'checking' | 'updating' | 'server-stopped' | 'restart-failed' | 'external-down' | 'hooks' | 'quota-rejected' | 'gap' | 'disk' | 'first-run' | 'normal'} TrayLine
 * @typedef {{ window: 'five' | 'week', status: string, pct: number, resetsAt: number }} Quota
 * @typedef {{ shape: TrayShape, line: TrayLine, lastEventAt: number | null, lastOkAt: number | null, quota: Quota | null }} TrayJudgement
 */

/**
 * @param {{
 *   now: number, startedAt: number, updating: boolean, managedMode: string,
 *   serverExited: boolean, restartFailed: boolean,
 *   health: { lastOkAt: number | null, consecutiveFailures: number },
 *   status: { items?: Array<{ id: string, level: string, reason: string, detail?: Record<string, unknown> }>, gap?: unknown } | null,
 *   quota?: Quota | null, attention?: unknown[],
 * }} s quota·attention 은 tray-data.js pickQuota·pickAttention 결과(2·3단계, 없으면 1단계와 같다)
 * @returns {TrayJudgement}
 */
export function judgeTray(s) {
  const items = s.status?.items ?? [];
  const find = (id) => items.find((it) => it.id === id);
  const hooks = find('hooks');
  const lastEventAt = typeof hooks?.detail?.lastEventAt === 'number' ? hooks.detail.lastEventAt : null;
  const lastOkAt = s.health.lastOkAt;
  const quota = s.quota ?? null;
  const out = (shape, line) => ({ shape, line, lastEventAt, lastOkAt, quota });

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

  // 3) 주의 — 한도 막힘·수집 일부 이상이 ① 을 차지한다(시안 rowsFor 순서: 훅 → 한도 막힘 → 수집 공백 → 디스크).
  //    한도 경고·손볼 세션은 ① 을 바꾸지 않고 모양만 주의(② 와 ④ 줄이 따로 있다).
  //    프록시 미설치·업데이트 있음만으로는 띄우지 않는다(선택 기능·아이콘에 올리지 않음).
  if (quota?.status === 'rejected') return out('warning', 'quota-rejected');
  if (s.status?.gap) return out('warning', 'gap');
  const disk = find('disk');
  if (disk && disk.level !== 'ok') return out('warning', 'disk');
  const firstRun = lastEventAt === null;
  if (!firstRun && (quota || (s.attention?.length ?? 0) > 0)) return out('warning', 'normal');

  // 4) 정상 — 기록이 한 번도 없으면 첫 실행.
  return out('normal', firstRun ? 'first-run' : 'normal');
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

/** 시·분(24시간) — 한도 다시 차는 시각. 지역 시각을 쓴다(메뉴 막대 시계와 같은 기준). */
function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 다시 차는 시각 — 오늘이면 "15:40", 다른 날이면 "월 09:00"(요일은 그 언어의 짧은 이름). */
function resetLabel(resetsAt, now, locale) {
  const t = desktopText(locale).tray;
  if (new Date(resetsAt).toDateString() === new Date(now).toDateString()) return hhmm(resetsAt);
  let weekday;
  try { weekday = new Intl.DateTimeFormat(locale || 'en', { weekday: 'short' }).format(new Date(resetsAt)); }
  catch { weekday = new Intl.DateTimeFormat('en', { weekday: 'short' }).format(new Date(resetsAt)); }
  return t.resetOtherDay(weekday, hhmm(resetsAt));
}

/** 평소의 몇 배 — 유효 숫자 두 자리(1.3, 0.13, 13). 계산은 서버(/api/usage/today), 여기서는 보이는 자리만 정한다. */
function ratioLabel(ratio) {
  return String(Number(ratio.toPrecision(2)));
}

/**
 * 아이콘 옆 글자 — 평소에는 없고 한도가 경고 상태일 때만(기획 결정 1): 경고면 그 한도의 사용률 "82%", 막힘이면 다시 차는
 * 시각 "15:40" — 막힌 뒤에 할 수 있는 일은 "언제 다시 쓸 수 있나" 확인뿐이다. 모양이 주의가 아니면(끊김 등) 숨긴다.
 * @param {TrayJudgement} j
 * @param {{ now: number, locale?: string | null }} ctx
 */
export function trayBesideText(j, ctx) {
  if (j.shape !== 'warning' || !j.quota) return '';
  return j.quota.status === 'rejected'
    ? resetLabel(j.quota.resetsAt, ctx.now, ctx.locale)
    : desktopText(ctx.locale).tray.besidePercent(Math.round(j.quota.pct));
}

/** ④ 에 보이는 손볼 세션 수 — 넘치면 "손볼 세션 n개 더…" 한 줄(기획 상태 변형). */
const ATTENTION_ROWS = 3;

/**
 * @typedef {{ type: 'open', path: string } | { type: 'restart-server' } | { type: 'show-recovery' } | { type: 'copy-diagnostics' } | { type: 'update' } | { type: 'quit' }} TrayAction
 * @typedef {{ type?: 'separator', label?: string, enabled?: boolean, action?: TrayAction, accelerator?: string }} TrayRow
 */

/**
 * 메뉴 줄 — ① 상태(+ 끊김이면 마지막 확인, 다시 시작 실패면 진단 정보 복사), ② 한도, ③ 오늘, ④ 손볼 세션, ⑤ 업데이트,
 * 구분선, ⑥ 열기, ⑦ 종료. 조건이 맞지 않는 줄은 아예 나오지 않는다:
 *   - ②③④ 는 연결돼 있고(끊김·판정 전 아님) 첫 실행이 아닐 때만 — 끊긴 동안 오래된 숫자를 숨긴다(기획 확정 5).
 *   - ⑤ 는 업데이트 중·첫 실행이 아니면 끊긴 동안에도 남는다(훅 미등록 + 업데이트 시안).
 * 메뉴가 열려 있는 동안 줄 순서를 바꾸지 않는다 — 여기서 늘 같은 순서로 만들고, tray.js 는 열려 있는 동안 다시 그리지 않는다.
 * @param {TrayJudgement} j
 * @param {{
 *   now: number, managedMode: string, locale?: string | null,
 *   limits?: import('./tray-data.js').Limits | null, today?: { ratio: number | null, sessions: number } | null,
 *   attention?: import('./tray-data.js').AttentionItem[], masked?: boolean, update?: { version: string } | null,
 * }} ctx 2·3단계 값이 없으면 ①⑥⑦ 만(1단계)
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
    // 홈에 한도 칸 앵커가 아직 없다 — 홈으로(시안 목적지 "홈 → 구독 한도").
    case 'quota-rejected': status((j.quota.window === 'five' ? t.quotaRejectedFive : t.quotaRejectedWeek)(resetLabel(j.quota.resetsAt, ctx.now, ctx.locale)), { type: 'open', path: '/' }); break;
    case 'gap': status(t.gap, { type: 'open', path: '/' }); break;
    // 설정 화면에 저장 공간 구역(앵커)이 아직 없다 — 설정 첫 화면으로(SettingsSheet SETTINGS_SECTION_IDS).
    case 'disk': status(t.disk, { type: 'open', path: '/settings' }); break;
    default: status(t.normal(ago(t, ctx.now, j.lastEventAt ?? ctx.now)), { type: 'open', path: '/' });
  }
  // 끊긴 동안에는 오래된 숫자 대신 "마지막 확인 ○분 전" 만 남긴다(기획 확정 5).
  if (j.shape === 'offline') rows.push({ label: t.lastCheck(ago(t, ctx.now, j.lastOkAt ?? ctx.now)), enabled: false });
  if (j.line === 'restart-failed') rows.push({ label: t.copyDiagnostics, enabled: true, action: { type: 'copy-diagnostics' } });

  const connected = j.shape !== 'offline' && j.shape !== 'pending';
  const showDetail = connected && j.line !== 'first-run';
  const open = (label, path) => rows.push({ label, enabled: true, action: { type: 'open', path } });
  if (showDetail && ctx.limits) {
    // ② 한도 — 네이티브 메뉴는 줄 하나에 두 줄 글자·굵은 글씨를 못 쓴다(Electron MenuItem 에 글꼴 굵기 없음): 창마다 한 줄.
    if (ctx.limits.five) open(t.quotaFive(Math.round(ctx.limits.five.pct), resetLabel(ctx.limits.five.resetsAt, ctx.now, ctx.locale)), '/');
    if (ctx.limits.week) open(t.quotaWeek(Math.round(ctx.limits.week.pct), resetLabel(ctx.limits.week.resetsAt, ctx.now, ctx.locale)), '/');
  }
  if (showDetail && ctx.today) {
    // ③ 오늘 — 평소 대비(서버 ratio)가 있으면 그것, 없으면(기록 부족·옛 서버) 세션 수, 오늘 기록 0 이면 줄 없음.
    if (ctx.today.ratio !== null) open(t.todayRatio(ratioLabel(ctx.today.ratio)), '/');
    else if (ctx.today.sessions > 0) open(t.todaySessions(ctx.today.sessions), '/');
  }
  const attention = showDetail ? ctx.attention ?? [] : [];
  attention.slice(0, ATTENTION_ROWS).forEach((a, i) => {
    // ④ 가리기가 켜져 있으면 이름 대신 번호 — 화면 공유 중 메뉴를 열어도 세션 이름이 드러나지 않게(기획 결정 2).
    const name = ctx.masked ? t.maskedSession(i + 1) : a.name;
    const reason = a.reason.kind === 'failures' ? t.attentionFailures(a.reason.tool, a.reason.streak) : t.attentionContext(a.reason.pct);
    // 세션 상세는 아직 주소로 열 수 없다(웹이 ?session= 을 읽으면 그 세션) — 지금은 홈이 열린다.
    open(t.attentionRow(name, reason), `/?session=${encodeURIComponent(a.id)}`);
  });
  if (attention.length > ATTENTION_ROWS) open(t.attentionMore(attention.length - ATTENTION_ROWS), '/');
  if (ctx.update && j.line !== 'updating' && j.line !== 'first-run') {
    rows.push({ label: t.update(ctx.update.version), enabled: true, action: { type: 'update' } });
  }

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
  const t = desktopText(locale).tray;
  return t.tooltip(t.shapes[shape]);
}
