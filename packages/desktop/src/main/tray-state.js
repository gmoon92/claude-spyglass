/**
 * tray-state.js — 메뉴 막대 아이콘 모양 판정과 메뉴 줄 모델(순수, electron 무관 — 테스트에서 바로 부른다).
 *
 * 입력: 사용자가 컨펌한 시안(허브 `.claude/docs/design/spyglass-layout/menubar.html`)과 기획
 *   (허브 `.claude/docs/spyglass/ux-clarity/menubar-plan.md` "아이콘 판정 규칙"·"상태 변형"). 1단계는 메뉴 ①⑥⑦.
 *
 * 책임:
 *   - judgeTray: 앱 메인 프로세스가 아는 것(서버 응답·서버 종료 관측·업데이트 진행)과 /api/status·한도·손볼 세션으로
 *     모양 4개 중 하나와 ① 줄 종류를 정한다. 겹치면 앞이 보인다: 판정 전 → 끊김 → 주의 → 정상. 색·움직임은 쓰지 않는다.
 *   - trayMenuRows: 판정 + ②③④⑤ 값 → 메뉴 줄(제목·값·부제목·누르면 할 일·단축키). menuItemText 가 Electron 의
 *     label·sublabel 로 옮기고(배지 없음 → 가장 가까운 표현), electron Menu 로 바꾸는 것은 tray.js.
 *   - trayIcon: 모양·막대 밝기 → 아이콘 파일(주의·끊김 색 점 두 벌, 나머지 템플릿).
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
 * @typedef {{ window: 'five' | 'week', status: string, pct: number, resetsAt: number, atLeast?: boolean }} Quota atLeast = 관측이 오래돼 pct 가 하한이다
 * @typedef {{ shape: TrayShape, line: TrayLine, lastEventAt: number | null, lastOkAt: number | null, quota: Quota | null }} TrayJudgement
 */

/**
 * @param {{
 *   now: number, startedAt: number, updating: boolean, serverOwner: 'app' | 'external' | 'none',
 *   serverExited: boolean, restartFailed: boolean,
 *   health: { lastOkAt: number | null, consecutiveFailures: number },
 *   status: { items?: Array<{ id: string, level: string, reason: string, detail?: Record<string, unknown> }>, gap?: unknown } | null,
 *   quota?: Quota | null, attention?: unknown[],
 * }} s quota·attention 은 tray-data.js pickQuota·pickAttention 결과(2·3단계, 없으면 1단계와 같다).
 *   serverOwner 는 server-process getServerOwner — 'external'(brew services·개발 서버)만 앱이 다시 띄우지 않는다.
 *   앱이 예전에 띄우고 남긴 앱 번들 서버에 붙었어도 'app' 이라 내려가면 "수집 다시 시작" 을 보인다.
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
  const external = s.serverOwner === 'external';
  if (s.serverExited) return out('offline', s.restartFailed ? 'restart-failed' : 'server-stopped');
  if (neverAnswered || s.health.consecutiveFailures >= OFFLINE_AFTER_FAILURES) {
    return out('offline', external ? 'external-down' : 'server-stopped');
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
export function resetLabel(resetsAt, now, locale) {
  const t = desktopText(locale).tray;
  if (new Date(resetsAt).toDateString() === new Date(now).toDateString()) return hhmm(resetsAt);
  let weekday;
  try { weekday = new Intl.DateTimeFormat(locale || 'en', { weekday: 'short' }).format(new Date(resetsAt)); }
  catch { weekday = new Intl.DateTimeFormat('en', { weekday: 'short' }).format(new Date(resetsAt)); }
  return t.resetOtherDay(weekday, hhmm(resetsAt));
}

/** 평소의 몇 배 — 유효 숫자 두 자리(1.3, 0.13, 13). 계산은 서버(/api/usage/today), 여기서는 보이는 자리만 정한다. */
function ratioValue(ratio) {
  return Number(ratio.toPrecision(2));
}

/**
 * 아이콘 옆 글자 — 평소에는 없고 한도가 경고 상태일 때만(기획 결정 1): 경고면 그 한도의 사용률 "82%", 막힘이면 다시 차는
 * 시각 "15:40" — 막힌 뒤에 할 수 있는 일은 "언제 다시 쓸 수 있나" 확인뿐이다. 모양이 주의가 아니면(끊김 등) 숨긴다.
 * @param {TrayJudgement} j
 * @param {{ now: number, locale?: string | null }} ctx
 */
export function trayBesideText(j, ctx) {
  if (j.shape !== 'warning' || !j.quota) return '';
  if (j.quota.status === 'rejected') return resetLabel(j.quota.resetsAt, ctx.now, ctx.locale);
  const t = desktopText(ctx.locale).tray;
  return (j.quota.atLeast ? t.percentAtLeast : t.percent)(Math.round(j.quota.pct));
}

/**
 * 창에서 열 주소 — 웹 app/browse-route.ts 와 같은 모양(ADR-417 ADR-001: URL 이 화면 상태의 출처).
 *   세션 목록 /sessions, 세션 상세 /sessions/:id(id 는 인코딩), 사용량의 한도 칸 /usage#limits(칸이 그려지면 웹이 스크롤한다).
 */
export const SESSIONS_PATH = '/sessions';
export const sessionPath = (id) => `${SESSIONS_PATH}/${encodeURIComponent(id)}`;
export const LIMITS_PATH = '/usage#limits';

/** ④ 에 보이는 손볼 세션 수 — 넘치면 "세션 더 보기 n개" 한 줄(기획 상태 변형). */
const ATTENTION_ROWS = 3;

/**
 * @typedef {{ type: 'open', path: string } | { type: 'restart-server' } | { type: 'show-recovery' } | { type: 'copy-diagnostics' } | { type: 'update' } | { type: 'quit' }} TrayAction
 * @typedef {{ type?: 'separator', label?: string, value?: string, detail?: string, enabled?: boolean, action?: TrayAction, accelerator?: string, tip?: string }} TrayRow
 *   label = 이름(메뉴 제목), value = 값(시안의 시스템 배지 — %·배·개·회·버전), detail = 보조 정보(시안의 부제목).
 */

/**
 * 메뉴 줄 — 사용자가 합격시킨 수정 시안(허브 `.claude/docs/design/spyglass-layout/menubar.js` rowsFor)대로 한 줄 = 한 정보.
 * 묶음 ① 상태(+ 다시 시작 실패면 진단 정보 복사) / ② 한도(주간·5시간 각 한 줄) / ③ 오늘 / ④ 손볼 세션 / ⑤ 업데이트 /
 * ⑥ 열기 ⑦ 종료. 비지 않은 묶음 사이에 구분선. 조건이 맞지 않는 줄은 아예 나오지 않는다:
 *   - ②③④ 는 연결돼 있고(끊김·판정 전 아님) 첫 실행이 아닐 때만 — 끊긴 동안 오래된 숫자를 숨긴다(기획 확정 5).
 *     끊긴 동안 ① 부제목은 "마지막 확인 ○분 전".
 *   - ⑤ 는 업데이트 중·첫 실행이 아니면 끊긴 동안에도 남는다(훅 미등록 + 업데이트 시안).
 * 메뉴가 열려 있는 동안 줄 순서를 바꾸지 않는다 — 여기서 늘 같은 순서로 만들고, tray.js 는 열려 있는 동안 다시 그리지 않는다.
 * @param {TrayJudgement} j
 * @param {{
 *   now: number, locale?: string | null,
 *   limits?: import('./tray-data.js').Limits | null, today?: { ratio: number | null, sessions: number, quiet?: boolean } | null,
 *   attention?: import('./tray-data.js').AttentionItem[], masked?: boolean, update?: { version: string, failed?: boolean } | null,
 * }} ctx 2·3단계 값이 없으면 ①⑥⑦ 만
 * @returns {TrayRow[]}
 */
export function trayMenuRows(j, ctx) {
  const t = desktopText(ctx.locale).tray;
  const reset = (at) => t.resetAt(resetLabel(at, ctx.now, ctx.locale));
  const lastCheck = t.lastCheck(ago(t, ctx.now, j.lastOkAt ?? ctx.now));
  /** 줄 하나 — action 이 없으면 누를 수 없는 안내 줄. 빈 값·빈 부제목은 싣지 않는다. */
  const row = (label, { value, detail, tip, action } = {}) => ({
    label,
    ...(value ? { value } : {}),
    ...(detail ? { detail } : {}),
    ...(tip ? { tip } : {}),
    enabled: Boolean(action),
    ...(action ? { action } : {}),
  });
  const open = (path) => ({ type: 'open', path });

  // ① 상태
  const status = [];
  switch (j.line) {
    case 'updating': status.push(row(t.updating, { detail: t.updatingDetail })); break;
    case 'checking': status.push(row(t.checking)); break;
    case 'first-run': status.push(row(t.firstRun, { detail: t.firstRunDetail, action: open('/') })); break;
    case 'server-stopped': status.push(row(t.serverStopped, { detail: lastCheck, action: { type: 'restart-server' } })); break;
    case 'restart-failed':
      status.push(row(t.restartFailed, { detail: lastCheck, action: { type: 'show-recovery' } }));
      status.push(row(t.copyDiagnostics, { action: { type: 'copy-diagnostics' } }));
      break;
    case 'external-down': status.push(row(t.externalDown, { detail: lastCheck, action: { type: 'show-recovery' } })); break;
    case 'hooks': status.push(row(t.hooks, { detail: lastCheck, action: open('/settings#hooks') })); break;
    case 'quota-rejected':
      status.push(row(j.quota.window === 'five' ? t.quotaRejectedFive : t.quotaRejectedWeek, { detail: reset(j.quota.resetsAt), action: open(LIMITS_PATH) }));
      break;
    case 'gap': status.push(row(t.gap, { action: open('/settings#hooks') })); break;
    // 디스크는 설정의 "서버와 저장 공간" 줄(웹 sheet-logic 의 config 줄, id=config)에 있다 — 그 구역으로.
    case 'disk': status.push(row(t.disk, { action: open('/settings#config') })); break;
    default: status.push(row(t.normal, { detail: t.lastRecord(ago(t, ctx.now, j.lastEventAt ?? ctx.now)), action: open('/') }));
  }

  const connected = j.shape !== 'offline' && j.shape !== 'pending';
  const showDetail = connected && j.line !== 'first-run';

  // ② 한도 — 주간·5시간 각각 한 줄(시안 순서: 주간 먼저). 값이 없으면 묶음째 없다.
  const quota = [];
  if (showDetail && ctx.limits) {
    // 오래된 관측이면 언제 값인지 붙인다 — 웹 상단 칸의 "○분 전" 과 같은 뜻.
    const { staleAt } = ctx.limits;
    // 창 안에서 사용률은 줄지 않으므로 오래된 값은 하한이다.
    const percent = staleAt ? t.percentAtLeast : t.percent;
    const resets = (at) => (staleAt ? t.resetAtObserved(reset(at), ago(t, ctx.now, staleAt)) : reset(at));
    for (const [key, name] of [['week', t.quotaWeek], ['five', t.quotaFive]]) {
      const w = ctx.limits[key];
      if (w) quota.push(row(name, { value: percent(Math.round(w.pct)), detail: resets(w.resetsAt), action: open(LIMITS_PATH) }));
      // #7 리셋이 지나 값을 뺀 창은 "다시 참"(새 값은 다음 응답 때). 이 한도가 없는 창은 refilled 가 false 라 줄이 없다.
      //   값 "다시 참", 부제목 "15:40에 다시 찼습니다."(시각 모르면 "다시 찼습니다."), 툴팁 "새 사용량은 다음 요청 때 들어옵니다." — 웹 팝오버와 같은 문구.
      else if (ctx.limits.refilled?.[key]) {
        const at = ctx.limits.refilledAt?.[key] ?? null;
        quota.push(row(name, { value: t.quotaRefilled, detail: at !== null ? t.quotaRefilledAt(hhmm(at)) : t.quotaRefilledDone, tip: t.quotaRefilledNext, action: open(LIMITS_PATH) }));
      }
    }
  }

  // ③ 오늘 — 평소 대비(서버 ratio)가 있으면 사용량, 없으면(기록 부족·옛 서버) 세션 수, 오늘 기록 0 이면 줄 없음.
  const today = [];
  if (showDetail && ctx.today) {
    if (ctx.today.ratio !== null) today.push(row(t.todayUsage, { value: t.ratio(ratioValue(ctx.today.ratio)), detail: t.todayUsageDetail, action: open('/usage') }));
    // 평소 이 시각 값이 0(기록은 충분) — 배수 배지 없이 "오늘 사용량 / 평소 이 시각엔 거의 안 씀"(기획 대장 결정).
    else if (ctx.today.quiet) today.push(row(t.todayUsage, { detail: t.todayQuiet, action: open('/usage') }));
    else if (ctx.today.sessions > 0) today.push(row(t.todaySessions, { value: t.count(ctx.today.sessions), action: open('/usage') }));
  }

  // ④ 손볼 세션 — 가리기가 켜져 있으면 이름 대신 번호(화면 공유 중 메뉴를 열어도 세션 이름이 드러나지 않게, 기획 결정 2).
  //   번호는 서버 고정 번호(alias_no — 웹·공유 요약과 같은 "세션 n"). 옛 서버라 없으면 목록 위치 번호.
  const attention = showDetail ? ctx.attention ?? [] : [];
  const sessions = attention.slice(0, ATTENTION_ROWS).map((a, i) => row(ctx.masked ? t.maskedSession(a.aliasNo ?? i + 1) : a.name, a.reason.kind === 'failures'
    ? { value: t.times(a.reason.streak), detail: t.attentionFailures(a.reason.tool), action: open(sessionPath(a.id)) }
    : { value: t.percent(a.reason.pct), detail: t.attentionContext, action: open(sessionPath(a.id)) }));
  if (attention.length > ATTENTION_ROWS) sessions.push(row(t.attentionMore, { value: t.count(attention.length - ATTENTION_ROWS), action: open(SESSIONS_PATH) }));

  // ⑤ 업데이트 — 버전은 배지, 누르면 기존 확인 창.
  const update = ctx.update && j.line !== 'updating' && j.line !== 'first-run'
    // 실패해도 줄을 남긴다(사라지면 다시 시도할 곳이 없다 — 웹 상단 줄 "업데이트 실패" 와 같은 뜻). 누르면 같은 확인 창.
    ? [row(ctx.update.failed ? t.updateFailed : t.update, { value: ctx.update.version, action: { type: 'update' } })]
    : [];

  // ⑥⑦ — 업데이트로 다시 시작하는 몇 초 동안은 흐리게. 앱은 보기 전용이라 어떤 서버든 앱을 꺼도 기록은 계속된다 —
  //   종료는 하나("종료")이고 확인 창도 없다(server-process.js).
  const usable = j.line !== 'updating';
  const app = [
    { label: t.open, enabled: usable, accelerator: 'CommandOrControl+O', action: open('/') },
    // 5.0.2 에서 확인 창이 없어져 "기록은 계속된다" 를 말해 줄 곳이 없다 — 툴팁 한 줄(C4, 확인 창은 되살리지 않음).
    { label: t.quit, tip: t.quitTip, enabled: usable, accelerator: 'CommandOrControl+Q', action: { type: 'quit' } },
  ];

  const rows = [];
  for (const group of [status, quota, today, sessions, update, app]) {
    if (group.length === 0) continue;
    if (rows.length > 0) rows.push({ type: 'separator' });
    rows.push(...group);
  }
  return rows;
}

/**
 * 메뉴 줄 → Electron MenuItem 의 label·sublabel. MenuItem 에는 시안의 "시스템 배지" 가 없다(Electron 42
 * MenuItemConstructorOptions — label·sublabel·toolTip·accelerator 뿐, 글꼴·탭 정렬 없음). 그래서 가장 가까운 표현으로:
 *   - macOS 14.4+: 값은 제목 뒤(언어별 간격), 보조 정보는 sublabel(제목 아래 작은 둘째 줄).
 *   - 그보다 낮으면 sublabel 이 보이지 않는다 → 시안의 "한 줄 호환안": 제목·값·보조 정보를 한 줄로.
 * @param {TrayRow} r
 * @param {{ sublabel: boolean, locale?: string | null }} o
 * @returns {{ label: string, sublabel?: string }}
 */
export function menuItemText(r, o) {
  const gap = desktopText(o.locale).tray.oneLineGap;
  if (!o.sublabel) return { label: [r.label, r.value, r.detail].filter(Boolean).join(gap) };
  const label = r.value ? [r.label, r.value].join(gap) : r.label;
  return r.detail ? { label, sublabel: r.detail } : { label };
}

/**
 * MenuItem.sublabel 이 보이는가 — macOS 14.4 이상(Electron 42 electron.d.ts "Available in macOS >= 14.4").
 * @param {string} platform process.platform
 * @param {string} version process.getSystemVersion() — 예 '14.4.1'
 */
export function supportsSublabel(platform, version) {
  if (platform !== 'darwin') return false;
  const [major, minor] = String(version).split('.').map((n) => Number(n) || 0);
  return major > 14 || (major === 14 && minor >= 4);
}

/**
 * 아이콘 파일 — 기획자 대장 결정(2026-12-11): 주의·끊김에만 작은 색 점(모양은 그대로 — 색을 못 봐도 구분), 정상·판정 전은
 * 흑백 템플릿. 색 점 이미지는 템플릿이 아니라 macOS 가 색을 바꿔 주지 않으므로 밝은·어두운 막대용 두 벌을 고른다.
 * @param {TrayShape} shape
 * @param {boolean} dark 메뉴 막대가 어두운가
 * @returns {{ file: string, template: boolean }}
 */
export function trayIcon(shape, dark) {
  if (shape === 'warning' || shape === 'offline') return { file: `tray-${shape}-${dark ? 'dark' : 'light'}.png`, template: false };
  return { file: `tray-${shape}Template.png`, template: true };
}

/** 모양 → 툴팁 이름 키(평평한 문구 키). */
const SHAPE_KEYS = { pending: 'shapePending', offline: 'shapeOffline', warning: 'shapeWarning', normal: 'shapeNormal' };

/**
 * 툴팁 — 앱 이름과 상태. VoiceOver 가 메뉴 막대 항목을 이 이름으로 읽는다.
 * @param {TrayShape} shape
 * @param {string | null} [locale]
 */
export function trayTooltip(shape, locale) {
  const t = desktopText(locale).tray;
  return t.tooltip(t[SHAPE_KEYS[shape]]);
}
