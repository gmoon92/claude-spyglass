/**
 * tray-data.js — 메뉴 막대 ②③④ 가 쓰는 서버 응답을 판정 입력으로 고른다(순수, electron 무관).
 *
 * 원칙(허브 `.claude/docs/spyglass/ux-clarity/adr-417.md` ADR-002·CON-005): 사용량·평소 대비·한도·컨텍스트 판정 계산은
 *   서버 한 곳에만 둔다. 여기서는 받은 값을 고르고 정렬만 한다 — 문턱 상수를 두지 않는다.
 *
 * 책임:
 *   - readLimits: GET /api/usage/limits data → 신선한 창(5시간·주간)만. 서버가 리셋 지난 창을 이미 빼지만(storage
 *     queries/usage-limits.ts), 앱은 값을 몇 분 들고 있으므로 그동안 리셋 시각이 지난 창도 뺀다(오래된 값 노출 0).
 *   - pickQuota: 헤더 status 가 난 쪽 한도(막힘 > 경고, 같으면 지금 묶이는 창) — 아이콘 옆 글자·① 막힘 줄·주의 판정.
 *   - readToday: GET /api/usage/today 의 ratio(평소의 몇 배) — 없으면 /api/status 오늘 세션 수.
 *   - pickAttention: 활성 세션 × 컨텍스트 stage critical(서버 metrics detectContextSaturation, 85% 이상) ×
 *     같은 도구 연속 실패(서버 storage queries/friction.ts repeated_failures) → 손볼 세션 목록.
 *
 * 의존성: 없음. 호출 흐름: tray.js checkDetail(응답 모음) → 이 함수들 → tray-state.js judgeTray·trayMenuRows
 */

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 서버 창 값 → { pct, resetsAt, status } — 모양이 틀리거나 리셋 시각이 지났으면 null. */
function readWindow(w, now) {
  if (!isObj(w)) return null;
  const pct = num(w.used_percentage);
  const resetsAt = num(w.resets_at);
  if (pct === null || resetsAt === null || resetsAt <= now) return null;
  return { pct, resetsAt, status: typeof w.status === 'string' ? w.status : null };
}

/** 들고 있던 창의 리셋 시각(값이 있던 창이 앱이 들고 있는 동안 리셋된 경우). */
function heldReset(w) {
  return isObj(w) ? num(w.resets_at) : null;
}

/**
 * @typedef {{ pct: number, resetsAt: number, status: string | null }} LimitWindow
 * @typedef {{ claim: 'five' | 'week' | null, five: LimitWindow | null, week: LimitWindow | null, refilled: { five: boolean, week: boolean }, refilledAt: { five: number | null, week: number | null }, staleAt: number | null }} Limits
 *   refilled — 값이 없는 창 중 리셋이 지나 다시 찬 창(서버 window_state reset, 또는 앱이 들고 있는 동안 리셋 시각이 지남).
 *   이 한도가 없는 창(absent)·옛 서버는 false — 줄을 그리지 않는다(5.0.0 검증 #7).
 *   refilledAt — 다시 찬 시각(ms): 들고 있던 창이면 그 resets_at, 아니면 서버 refilled_at. 모르면 null.
 *   staleAt — 서버가 오래된 관측(stale)이라 할 때 그 관측 시각(ms). 문턱은 서버에만 둔다. 아니면(옛 서버 포함) null.
 */

/**
 * @param {unknown} data GET /api/usage/limits 의 data
 * @param {number} now
 * @returns {Limits | null} 보일 줄이 하나도 없으면 null(구독 아님·관측 없음·없는 한도뿐) — ② 와 옆 글자를 숨긴다
 */
export function readLimits(data, now) {
  if (!isObj(data) || data.state !== 'ok') return null;
  const five = readWindow(data.five_hour, now);
  const week = readWindow(data.seven_day, now);
  const claim = data.representative_claim === 'five_hour' ? 'five' : data.representative_claim === 'seven_day' ? 'week' : null;
  const ws = isObj(data.window_state) ? data.window_state : {};
  const refilled = {
    five: !five && (ws.five_hour === 'reset' || isObj(data.five_hour)),
    week: !week && (ws.seven_day === 'reset' || isObj(data.seven_day)),
  };
  // 두 창이 다 리셋 지나도 묶음을 남긴다 — 둘 다 "다시 참"(웹 상단 칸과 같은 판정, C6 대조 Q1). 보일 것이 없을 때만 null.
  if (!five && !week && !refilled.five && !refilled.week) return null;
  const ra = isObj(data.refilled_at) ? data.refilled_at : {};
  const refilledAt = {
    five: refilled.five ? heldReset(data.five_hour) ?? num(ra.five_hour) : null,
    week: refilled.week ? heldReset(data.seven_day) ?? num(ra.seven_day) : null,
  };
  return { claim, five, week, refilled, refilledAt, staleAt: data.stale === true ? num(data.observed_at) : null };
}

/** 헤더 status 단계 — 높을수록 먼저 보인다. allowed·null 은 0(보이지 않음). */
const STATUS_RANK = { allowed_warning: 1, rejected: 2 };

/**
 * 경고·막힘이 난 쪽 한도. 모두 allowed 면 null — 사용률이 높아도 우리 문턱으로 경고하지 않는다(기획 확정 4).
 * @param {Limits | null} limits
 * @returns {{ window: 'five' | 'week', status: string, pct: number, resetsAt: number, atLeast?: boolean } | null}
 */
export function pickQuota(limits) {
  if (!limits) return null;
  let best = null;
  for (const key of ['five', 'week']) {
    const w = limits[key];
    const rank = STATUS_RANK[w?.status] ?? 0;
    if (!w || rank === 0) continue;
    const bestRank = best ? STATUS_RANK[best.status] : 0;
    if (rank > bestRank || (rank === bestRank && limits.claim === key)) {
      best = { window: key, status: w.status, pct: w.pct, resetsAt: w.resetsAt, ...(limits.staleAt !== null ? { atLeast: true } : {}) };
    }
  }
  return best;
}

/**
 * @param {unknown} usageToday GET /api/usage/today data({ ratio|null, ... }) — 옛 서버면 null
 * @param {unknown} statusToday GET /api/status data.today({ sessions })
 * @returns {{ ratio: number | null, sessions: number, quiet: boolean }} quiet = 기록 7일 이상인데 평소 이 시각 값이 0
 */
export function readToday(usageToday, statusToday) {
  const ratio = isObj(usageToday) ? num(usageToday.ratio) : null;
  const sessions = isObj(statusToday) ? num(statusToday.sessions) ?? 0 : 0;
  const okRatio = ratio !== null && ratio > 0 ? ratio : null;
  // 기록은 7일 이상 쌓였는데 평소 이 시각까지 쓴 양이 0 이면 배수를 낼 수 없다(0 으로 나눔) — 기록 부족과 다른 말을 한다
  //   (기획 대장 결정: "평소 이 시각엔 거의 안 씀"). 기준 일수는 서버 ADR-002(7일).
  const days = isObj(usageToday) ? num(usageToday.days_of_history) : null;
  const typical = isObj(usageToday) ? num(usageToday.typical_weight) : null;
  // 오늘도 0(또는 값 없음)이면 줄을 숨긴다 — ③ 은 오늘 기록이 있을 때만(기획, 시안 "0건 생략").
  const weight = isObj(usageToday) ? num(usageToday.weight) : null;
  const quiet = okRatio === null && typical === 0 && days !== null && days >= 7 && weight !== null && weight > 0;
  return { ratio: okRatio, sessions, quiet };
}

/**
 * @typedef {{ kind: 'failures', tool: string, streak: number } | { kind: 'context', pct: number }} AttentionReason
 * @typedef {{ id: string, name: string, aliasNo: number | null, reason: AttentionReason }} AttentionItem
 *   aliasNo = 가리기 고정 번호(서버 sessions.alias_no — 처음 기록될 때 받고 정리돼도 당겨지지 않는다). 옛 서버면 null.
 */

/**
 * 손볼 세션 — 지금 활성인 세션만. 연속 실패가 먼저(막혀 있다), 그다음 컨텍스트 높은 순. 한 세션은 한 줄.
 * @param {unknown} active GET /api/sessions/active data(세션 배열 — id·project_name)
 * @param {unknown} context GET /api/sessions/context data({ [id]: { latest_pct(0~1), stage } })
 * @param {unknown} friction GET /api/friction data({ repeated_failures: [{ session_id, tool_name, streak }] })
 * @returns {AttentionItem[]}
 */
export function pickAttention(active, context, friction) {
  if (!Array.isArray(active)) return [];
  const names = new Map();
  const aliasNos = new Map();
  for (const s of active) {
    if (!isObj(s) || typeof s.id !== 'string') continue;
    names.set(s.id, typeof s.project_name === 'string' && s.project_name ? s.project_name : s.id.slice(0, 8));
    const no = num(s.alias_no);
    aliasNos.set(s.id, no !== null && no > 0 ? no : null);
  }

  const failures = new Map();
  for (const r of isObj(friction) && Array.isArray(friction.repeated_failures) ? friction.repeated_failures : []) {
    if (!isObj(r) || !names.has(r.session_id) || typeof r.tool_name !== 'string') continue;
    const streak = num(r.streak) ?? 0;
    if (streak > (failures.get(r.session_id)?.streak ?? 0)) failures.set(r.session_id, { kind: 'failures', tool: r.tool_name, streak });
  }

  const contexts = [];
  for (const [id, c] of Object.entries(isObj(context) ? context : {})) {
    // stage 는 서버 판정(critical = 85% 이상, 압축 직후 측정 대기면 null) — 여기서 문턱을 다시 정하지 않는다.
    if (!names.has(id) || failures.has(id) || !isObj(c) || c.stage !== 'critical') continue;
    const pct = num(c.latest_pct);
    if (pct !== null) contexts.push({ id, name: names.get(id), aliasNo: aliasNos.get(id), reason: { kind: 'context', pct: Math.round(pct * 100) } });
  }

  const stuck = [...failures.entries()]
    .map(([id, reason]) => ({ id, name: names.get(id), aliasNo: aliasNos.get(id), reason }))
    .sort((a, b) => b.reason.streak - a.reason.streak);
  contexts.sort((a, b) => b.reason.pct - a.reason.pct);
  return [...stuck, ...contexts];
}
