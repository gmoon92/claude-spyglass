/**
 * tray-state.test.js — 메뉴 막대 아이콘 모양 판정과 메뉴 줄(1단계: ①상태 ⑥열기 ⑦종료).
 *
 * 입력: 사용자가 컨펌한 시안 `.claude/docs/design/spyglass-layout/menubar.html`(상태 목록·기획 대응표) +
 *   기획 `.claude/docs/spyglass/ux-clarity/menubar-plan.md`("아이콘 판정 규칙"·"상태 변형"). 허브 문서다.
 *
 * 단정 — 판정 규칙(겹치면 앞이 보인다: 판정 전 → 끊김 → 주의 → 정상):
 *   - 판정 전: 앱을 켠 뒤 첫 응답 전, 업데이트 진행 중. 30초가 지나도 응답이 없으면 끊김.
 *   - 끊김: 서버가 연속 두 번 응답하지 않음, 앱이 띄운 서버의 종료를 관측함, 수집 항목(훅)이 오류.
 *     한 번 실패만으로는 끊김을 띄우지 않는다(직전 판정 유지).
 *   - 주의: 수집 일부 이상(수집 공백·디스크). 프록시 미설치·업데이트 있음(version warn)만으로는 띄우지 않는다.
 *     (한도·손볼 세션 주의는 2·3단계)
 *   - 정상: 위 조건 없음. 기록 0건이면 ① "아직 기록이 없습니다 — 시작하기…".
 * 단정 — 메뉴 줄: ① 문구·누르면 갈 곳, 끊김이면 "마지막 확인 ○분 전", 다시 시작 실패면 "진단 정보 복사",
 *   ⑥ "spyglass 열기 ⌘O", ⑦ 앱이 띄운 서버면 "spyglass 종료 — 기록이 멈춥니다", 외부 서버면 "아이콘만 닫습니다 — 기록은 계속됩니다".
 *   업데이트 중에는 ⑥⑦ 흐림. 툴팁은 앱 이름과 상태.
 */

import { describe, expect, it } from 'bun:test';
import { judgeTray, trayMenuRows, trayTooltip, trayBesideText, PENDING_TIMEOUT_MS } from '../main/tray-state.js';

const NOW = 1_800_000_000_000;
const MIN = 60_000;

/** /api/status data 모양(서버 status/evaluate.ts StatusReport + today·gap). */
function status({ hooks = 'ok', hooksReason = 'receiving', disk = 'ok', proxy = 'ok', proxyReason = 'receiving', version = 'ok', lastEventAt = NOW - 3 * MIN, gap = null } = {}) {
  return {
    overall: 'ok',
    checkedAt: NOW,
    items: [
      { id: 'version', level: version, reason: version === 'warn' ? 'update-available' : 'up-to-date', fix: null, detail: {} },
      { id: 'hooks', level: hooks, reason: hooksReason, fix: hooks === 'ok' ? null : 'settings#hooks', detail: { lastEventAt } },
      { id: 'proxy', level: proxy, reason: proxyReason, fix: null, detail: {} },
      { id: 'disk', level: disk, reason: disk === 'ok' ? 'enough' : 'low', fix: null, detail: {} },
      { id: 'config', level: 'ok', reason: 'valid', fix: null, detail: {} },
    ],
    today: { sessions: 3 },
    gap,
  };
}

/** 판정 입력 — 기본은 앱이 띄운 서버, 응답 정상. */
function input(over = {}) {
  return {
    now: NOW,
    startedAt: NOW - 10 * MIN,
    updating: false,
    managedMode: 'spawned',
    serverExited: false,
    restartFailed: false,
    health: { lastOkAt: NOW - 30_000, consecutiveFailures: 0 },
    status: status(),
    ...over,
  };
}

describe('judgeTray — 모양 4개, 겹치면 앞이 보인다', () => {
  it('정상 — 마지막 기록 시각을 ① 에 싣는다', () => {
    expect(judgeTray(input())).toEqual({ shape: 'normal', line: 'normal', lastEventAt: NOW - 3 * MIN, lastOkAt: NOW - 30_000, quota: null });
  });

  it('판정 전 — 앱을 켠 뒤 첫 응답 전', () => {
    const j = judgeTray(input({ startedAt: NOW - 5000, health: { lastOkAt: null, consecutiveFailures: 0 }, status: null }));
    expect(j).toMatchObject({ shape: 'pending', line: 'checking' });
  });

  it('판정 전에서 30초가 지나도 응답이 없으면 끊김', () => {
    const j = judgeTray(input({ startedAt: NOW - PENDING_TIMEOUT_MS - 1, health: { lastOkAt: null, consecutiveFailures: 1 }, status: null }));
    expect(j).toMatchObject({ shape: 'offline', line: 'server-stopped' });
    expect(PENDING_TIMEOUT_MS).toBe(30_000);
  });

  it('업데이트 진행 중은 판정 전 — 서버가 잠깐 내려가도 끊김으로 보이지 않는다', () => {
    const j = judgeTray(input({ updating: true, health: { lastOkAt: NOW - 5 * MIN, consecutiveFailures: 4 } }));
    expect(j).toMatchObject({ shape: 'pending', line: 'updating' });
  });

  it('한 번 실패만으로는 끊김을 띄우지 않는다(직전 판정 유지)', () => {
    expect(judgeTray(input({ health: { lastOkAt: NOW - 70_000, consecutiveFailures: 1 } })).shape).toBe('normal');
  });

  it('연속 두 번 실패 — 앱이 띄운 서버면 "기록이 멈췄습니다", 외부 서버면 "서버가 응답하지 않습니다"', () => {
    const down = { lastOkAt: NOW - 3 * MIN, consecutiveFailures: 2 };
    expect(judgeTray(input({ health: down }))).toMatchObject({ shape: 'offline', line: 'server-stopped', lastOkAt: NOW - 3 * MIN });
    expect(judgeTray(input({ health: down, managedMode: 'attached' }))).toMatchObject({ shape: 'offline', line: 'external-down' });
  });

  it('앱이 띄운 서버의 종료를 관측하면 바로 끊김, 다시 시작이 실패하면 그 줄', () => {
    expect(judgeTray(input({ serverExited: true }))).toMatchObject({ shape: 'offline', line: 'server-stopped' });
    expect(judgeTray(input({ serverExited: true, restartFailed: true }))).toMatchObject({ shape: 'offline', line: 'restart-failed' });
  });

  it('훅 미등록·수신 없음은 끊김 — 업데이트 있음이 겹쳐도 아이콘은 끊김 하나(업데이트는 아이콘에 올리지 않는다)', () => {
    for (const reason of ['not-registered', 'not-receiving', 'settings-broken', 'script-missing']) {
      const j = judgeTray(input({ status: status({ hooks: 'error', hooksReason: reason, version: 'warn' }) }));
      expect(j).toMatchObject({ shape: 'offline', line: 'hooks' });
    }
  });

  it('수집 공백·디스크 부족은 주의', () => {
    expect(judgeTray(input({ status: status({ gap: { from: NOW - 60 * MIN, to: NOW - 30 * MIN } }) }))).toMatchObject({ shape: 'warning', line: 'gap' });
    expect(judgeTray(input({ status: status({ disk: 'warn' }) }))).toMatchObject({ shape: 'warning', line: 'disk' });
    expect(judgeTray(input({ status: status({ disk: 'error' }) }))).toMatchObject({ shape: 'warning', line: 'disk' });
  });

  it('프록시만 미설치·업데이트 있음만으로는 주의를 띄우지 않는다', () => {
    expect(judgeTray(input({ status: status({ proxy: 'warn', proxyReason: 'not-installed' }) })).shape).toBe('normal');
    expect(judgeTray(input({ status: status({ version: 'warn' }) })).shape).toBe('normal');
  });

  it('첫 실행(기록 0건) — 정상 모양, ① 시작하기', () => {
    expect(judgeTray(input({ status: status({ hooks: 'ok', hooksReason: 'idle', lastEventAt: null }) }))).toMatchObject({ shape: 'normal', line: 'first-run' });
  });
});

describe('trayMenuRows — ①⑥⑦', () => {
  const rows = (j, over = {}) => trayMenuRows(j, { now: NOW, managedMode: 'spawned', locale: 'ko', ...over });
  const labels = (rs) => rs.filter((r) => r.type !== 'separator').map((r) => r.label);

  it('정상 — ① 은 홈으로, ⑥ 열기 ⌘O, ⑦ 종료(앱이 띄운 서버)', () => {
    const rs = rows(judgeTray(input()));
    expect(labels(rs)).toEqual(['정상 · 마지막 기록 3분 전', 'spyglass 열기', 'spyglass 종료 — 기록이 멈춥니다']);
    expect(rs[0]).toMatchObject({ action: { type: 'open', path: '/' }, enabled: true });
    expect(rs.find((r) => r.label === 'spyglass 열기')).toMatchObject({ accelerator: 'CommandOrControl+O', action: { type: 'open', path: '/' } });
    expect(rs.at(-1)).toMatchObject({ accelerator: 'CommandOrControl+Q', action: { type: 'quit' } });
    expect(rs.some((r) => r.type === 'separator')).toBe(true);
  });

  it('외부 서버에 붙어 있으면 ⑦ 은 "아이콘만 닫습니다 — 기록은 계속됩니다"', () => {
    expect(labels(rows(judgeTray(input({ managedMode: 'attached' })), { managedMode: 'attached' })).at(-1)).toBe('아이콘만 닫습니다 — 기록은 계속됩니다');
  });

  it('훅 — ① 고치기는 설정의 훅 구역, 그 아래 마지막 확인 시각(누를 수 없음)', () => {
    const rs = rows(judgeTray(input({ status: status({ hooks: 'error', hooksReason: 'not-registered' }) })));
    expect(rs[0]).toMatchObject({ label: 'Claude Code 기록이 들어오지 않습니다 — 고치기…', action: { type: 'open', path: '/settings#hooks' } });
    expect(rs[1]).toMatchObject({ label: '마지막 확인 방금', enabled: false });
  });

  it('앱 서버 중단 — ① 다시 시작, 실패하면 "다시 시작하지 못했습니다" + 진단 정보 복사', () => {
    const stopped = rows(judgeTray(input({ serverExited: true, health: { lastOkAt: NOW - 3 * MIN, consecutiveFailures: 2 } })));
    expect(stopped[0]).toMatchObject({ label: '기록이 멈췄습니다 — 다시 시작', action: { type: 'restart-server' } });
    expect(stopped[1]).toMatchObject({ label: '마지막 확인 3분 전', enabled: false });
    const failed = rows(judgeTray(input({ serverExited: true, restartFailed: true })));
    expect(labels(failed).slice(0, 3)).toEqual(['다시 시작하지 못했습니다', '마지막 확인 방금', '진단 정보 복사']);
    expect(failed[0].action).toEqual({ type: 'show-recovery' });
    expect(failed[2].action).toEqual({ type: 'copy-diagnostics' });
  });

  it('외부 서버 응답 없음 — ① 확인 방법 보기(복구 안내)', () => {
    const j = judgeTray(input({ managedMode: 'attached', health: { lastOkAt: NOW - 3 * MIN, consecutiveFailures: 2 } }));
    expect(rows(j, { managedMode: 'attached' })[0]).toMatchObject({ label: '서버가 응답하지 않습니다 — 확인 방법 보기', action: { type: 'show-recovery' } });
  });

  it('수집 공백은 홈, 디스크는 설정 · 첫 실행은 홈의 시작하기', () => {
    expect(rows(judgeTray(input({ status: status({ gap: { from: 1, to: 2 } }) })))[0]).toMatchObject({ label: '수집 공백이 있습니다 — 확인하기…', action: { type: 'open', path: '/' } });
    expect(rows(judgeTray(input({ status: status({ disk: 'warn' }) })))[0]).toMatchObject({ label: '저장 공간이 부족합니다 — 확인하기…', action: { type: 'open', path: '/settings' } });
    expect(rows(judgeTray(input({ status: status({ lastEventAt: null, hooksReason: 'idle' }) })))[0]).toMatchObject({ label: '아직 기록이 없습니다 — 시작하기…', action: { type: 'open', path: '/' } });
  });

  it('업데이트 중 — ① 안내(누를 수 없음), ⑥⑦ 흐림', () => {
    const rs = rows(judgeTray(input({ updating: true })));
    expect(rs[0]).toMatchObject({ label: '업데이트하는 중 — 잠시 후 다시 시작합니다', enabled: false });
    expect(rs.filter((r) => r.action).every((r) => r.enabled === false)).toBe(true);
  });

  it('판정 전 — ① "수집 상태 확인 중"(누를 수 없음), ⑥⑦ 는 쓸 수 있다', () => {
    const rs = rows(judgeTray(input({ startedAt: NOW - 1000, health: { lastOkAt: null, consecutiveFailures: 0 }, status: null })));
    expect(rs[0]).toMatchObject({ label: '수집 상태 확인 중', enabled: false });
    expect(rs.at(-1).enabled).toBe(true);
  });

  it('지난 시각은 분·시간·일로', () => {
    const at = (ms) => labels(rows(judgeTray(input({ status: status({ lastEventAt: NOW - ms }) }))))[0];
    expect(at(10_000)).toBe('정상 · 마지막 기록 방금');
    expect(at(2 * 60 * MIN)).toBe('정상 · 마지막 기록 2시간 전');
    expect(at(3 * 24 * 60 * MIN)).toBe('정상 · 마지막 기록 3일 전');
  });

  it('다른 언어로도 같은 줄 — 영어에 한글이 없다', () => {
    const en = labels(rows(judgeTray(input({ status: status({ hooks: 'error', hooksReason: 'not-registered' }) })), { locale: 'en' }));
    expect(en.join('')).not.toMatch(/[가-힣]/);
    expect(en).toHaveLength(4);
  });
});

describe('trayTooltip — 앱 이름과 상태(VoiceOver 가 읽는다)', () => {
  it('모양 이름을 붙인다', () => {
    expect(trayTooltip('normal', 'ko')).toBe('spyglass · 정상');
    expect(trayTooltip('offline', 'ko')).toBe('spyglass · 끊김');
    expect(trayTooltip('pending', 'en')).not.toMatch(/[가-힣]/);
  });
});

// ── 2·3단계: ②한도 ③오늘 ④손볼 세션 ⑤업데이트 + 아이콘 옆 글자 ─────────────────────────────

/** 오늘 15:24 기준 — 시안 시계와 같은 날. 다시 차는 시각은 지역 시각으로 만든다. */
const T0 = new Date(2026, 11, 10, 15, 24).getTime();
const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
const LIMITS = {
  claim: 'five',
  five: { pct: 62, resetsAt: at(10, 15, 40), status: 'allowed' },
  week: { pct: 41, resetsAt: at(14, 9, 0), status: 'allowed' }, // 월요일
};
const ATTN = [
  { id: 's2', name: '계측 도구', reason: { kind: 'failures', tool: 'Bash', streak: 4 } },
  { id: 's1', name: '릴리스 검증', reason: { kind: 'context', pct: 87 } },
  { id: 's3', name: '웹 클라이언트', reason: { kind: 'context', pct: 85 } },
  { id: 's5', name: '넷째', reason: { kind: 'context', pct: 86 } },
  { id: 's6', name: '다섯째', reason: { kind: 'context', pct: 90 } },
];

describe('judgeTray — 한도·손볼 세션 주의(2·3단계)', () => {
  const j2 = (over) => judgeTray(input({ now: T0, startedAt: T0 - 10 * MIN, health: { lastOkAt: T0 - 30_000, consecutiveFailures: 0 }, status: status({ lastEventAt: T0 - 3 * MIN }), ...over }));
  it('한도 경고는 주의, ① 은 그대로 정상 줄', () => {
    const j = j2({ quota: { window: 'week', status: 'allowed_warning', pct: 99, resetsAt: at(14, 9, 0) } });
    expect(j).toMatchObject({ shape: 'warning', line: 'normal' });
  });
  it('한도 막힘은 주의 + ① "한도에 닿았습니다"', () => {
    expect(j2({ quota: { window: 'five', status: 'rejected', pct: 100, resetsAt: at(10, 15, 40) } })).toMatchObject({ shape: 'warning', line: 'quota-rejected' });
  });
  it('손볼 세션이 있으면 주의', () => {
    expect(j2({ attention: ATTN.slice(0, 1) })).toMatchObject({ shape: 'warning', line: 'normal' });
  });
  it('끊김·판정 전이 먼저 — 한도 막힘이 겹쳐도 훅 오류면 끊김', () => {
    const q = { window: 'five', status: 'rejected', pct: 100, resetsAt: at(10, 15, 40) };
    expect(j2({ quota: q, status: status({ hooks: 'error', hooksReason: 'not-registered' }) })).toMatchObject({ shape: 'offline', line: 'hooks' });
    expect(j2({ quota: q, updating: true }).shape).toBe('pending');
  });
  it('① 순서: 훅 → 한도 막힘 → 수집 공백 → 디스크 (시안 rowsFor)', () => {
    const q = { window: 'five', status: 'rejected', pct: 100, resetsAt: at(10, 15, 40) };
    expect(j2({ quota: q, status: status({ gap: { from: 1, to: 2 }, lastEventAt: T0 }) }).line).toBe('quota-rejected');
  });
});

describe('trayBesideText — 아이콘 옆 글자는 한도 경고일 때만', () => {
  const j2 = (over) => judgeTray(input({ now: T0, startedAt: T0 - 10 * MIN, health: { lastOkAt: T0, consecutiveFailures: 0 }, status: status({ lastEventAt: T0 }), ...over }));
  it('경고면 그 한도의 사용률, 막힘이면 다시 차는 시각', () => {
    expect(trayBesideText(j2({ quota: { window: 'five', status: 'allowed_warning', pct: 82, resetsAt: at(10, 15, 40) } }), { now: T0, locale: 'ko' })).toBe('82%');
    expect(trayBesideText(j2({ quota: { window: 'week', status: 'allowed_warning', pct: 99.4, resetsAt: at(14, 9, 0) } }), { now: T0, locale: 'ko' })).toBe('99%');
    expect(trayBesideText(j2({ quota: { window: 'five', status: 'rejected', pct: 100, resetsAt: at(10, 15, 40) } }), { now: T0, locale: 'ko' })).toBe('15:40');
  });
  it('평소·손볼 세션만의 주의·끊김에는 글자가 없다', () => {
    expect(trayBesideText(j2({}), { now: T0, locale: 'ko' })).toBe('');
    expect(trayBesideText(j2({ attention: ATTN }), { now: T0, locale: 'ko' })).toBe('');
    const q = { window: 'five', status: 'allowed_warning', pct: 82, resetsAt: at(10, 15, 40) };
    expect(trayBesideText(j2({ quota: q, serverExited: true }), { now: T0, locale: 'ko' })).toBe('');
  });
});

describe('trayMenuRows — ②③④⑤ (2·3단계)', () => {
  const j2 = (over = {}) => judgeTray(input({ now: T0, startedAt: T0 - 10 * MIN, health: { lastOkAt: T0, consecutiveFailures: 0 }, status: status({ lastEventAt: T0 - 3 * MIN }), ...over }));
  const rows = (j, over = {}) => trayMenuRows(j, { now: T0, managedMode: 'spawned', locale: 'ko', limits: LIMITS, today: { ratio: 1.3, sessions: 7 }, attention: [], masked: false, update: null, ...over });
  const labels = (rs) => rs.filter((r) => r.type !== 'separator').map((r) => r.label);

  it('정상 — ① ② 5시간·주간 ③ 오늘, 다시 차는 시각은 오늘이면 시각만·다른 날이면 요일과 시각', () => {
    expect(labels(rows(j2()))).toEqual([
      '정상 · 마지막 기록 3분 전',
      '5시간 62% · 15:40 다시 참',
      '주간 41% · 월 09:00 다시 참',
      '오늘 평소의 1.3배',
      'spyglass 열기',
      'spyglass 종료 — 기록이 멈춥니다',
    ]);
    expect(rows(j2())[1].action).toEqual({ type: 'open', path: '/' });
  });

  it('② 는 한도 값이 없으면(API 키·수집 전·오래된 값) 나오지 않는다, 창 하나만 있으면 그 줄만', () => {
    expect(labels(rows(j2(), { limits: null }))).not.toContain('5시간 62% · 15:40 다시 참');
    expect(labels(rows(j2(), { limits: { ...LIMITS, five: null } })).filter((l) => l.includes('다시 참'))).toEqual(['주간 41% · 월 09:00 다시 참']);
  });

  it('① 한도 막힘 — "5시간 한도에 닿았습니다 · 15:40 다시 참" → 홈', () => {
    const j = j2({ quota: { window: 'five', status: 'rejected', pct: 100, resetsAt: at(10, 15, 40) } });
    expect(rows(j)[0]).toMatchObject({ label: '5시간 한도에 닿았습니다 · 15:40 다시 참', action: { type: 'open', path: '/' } });
    const w = j2({ quota: { window: 'week', status: 'rejected', pct: 100, resetsAt: at(14, 9, 0) } });
    expect(rows(w)[0].label).toBe('주간 한도에 닿았습니다 · 월 09:00 다시 참');
  });

  it('③ 평소 대비가 없으면 세션 수, 오늘 기록이 없으면 줄 없음', () => {
    expect(labels(rows(j2(), { today: { ratio: null, sessions: 7 } }))).toContain('오늘 세션 7개');
    expect(labels(rows(j2(), { today: { ratio: null, sessions: 0 } })).some((l) => l.startsWith('오늘'))).toBe(false);
    expect(labels(rows(j2(), { today: { ratio: 0.134, sessions: 3 } }))).toContain('오늘 평소의 0.13배');
    expect(labels(rows(j2(), { today: { ratio: 12.6, sessions: 3 } }))).toContain('오늘 평소의 13배');
  });

  it('④ 손볼 세션 최대 3줄 + "손볼 세션 n개 더…", 누르면 그 세션', () => {
    const rs = rows(j2({ attention: ATTN }), { attention: ATTN });
    const ls = labels(rs);
    expect(ls).toContain('계측 도구 — Bash 4번 연속 실패');
    expect(ls).toContain('릴리스 검증 — 컨텍스트 87%');
    expect(ls).toContain('웹 클라이언트 — 컨텍스트 85%');
    expect(ls).not.toContain('넷째 — 컨텍스트 86%');
    expect(ls).toContain('손볼 세션 2개 더…');
    expect(rs.find((r) => r.label === '계측 도구 — Bash 4번 연속 실패').action).toEqual({ type: 'open', path: '/?session=s2' });
    expect(rs.find((r) => r.label === '손볼 세션 2개 더…').action).toEqual({ type: 'open', path: '/' });
  });

  it('④ 가리기가 켜져 있으면 이름 대신 번호', () => {
    const ls = labels(rows(j2({ attention: ATTN }), { attention: ATTN, masked: true }));
    expect(ls).toContain('세션 1 — Bash 4번 연속 실패');
    expect(ls).toContain('세션 3 — 컨텍스트 85%');
    expect(ls.join('')).not.toMatch(/계측 도구|릴리스 검증|웹 클라이언트/);
  });

  it('⑤ 업데이트 있음 — 기존 확인 창으로, 줄 순서는 ①②③④⑤ 구분선 ⑥⑦', () => {
    const rs = rows(j2({ attention: ATTN.slice(0, 1) }), { attention: ATTN.slice(0, 1), update: { version: 'v4.18.0' } });
    expect(labels(rs)).toEqual([
      '정상 · 마지막 기록 3분 전', '5시간 62% · 15:40 다시 참', '주간 41% · 월 09:00 다시 참', '오늘 평소의 1.3배',
      '계측 도구 — Bash 4번 연속 실패', '업데이트 있음 · v4.18.0…', 'spyglass 열기', 'spyglass 종료 — 기록이 멈춥니다',
    ]);
    expect(rs.find((r) => r.label?.startsWith('업데이트 있음')).action).toEqual({ type: 'update' });
  });

  it('끊긴 동안 ②③④ 는 숨기고 ⑤ 는 남긴다(훅 미등록 + 업데이트 — 시안)', () => {
    const j = j2({ status: status({ hooks: 'error', hooksReason: 'not-registered' }), attention: ATTN });
    const ls = labels(rows(j, { attention: ATTN, update: { version: 'v4.18.0' } }));
    expect(ls).toEqual(['Claude Code 기록이 들어오지 않습니다 — 고치기…', '마지막 확인 방금', '업데이트 있음 · v4.18.0…', 'spyglass 열기', 'spyglass 종료 — 기록이 멈춥니다']);
  });

  it('첫 실행에서는 ②~⑤ 가 나오지 않는다, 업데이트 중에는 ⑤ 도 없다', () => {
    const first = j2({ status: status({ lastEventAt: null, hooksReason: 'idle' }) });
    expect(labels(rows(first, { update: { version: 'v4.18.0' } }))).toEqual(['아직 기록이 없습니다 — 시작하기…', 'spyglass 열기', 'spyglass 종료 — 기록이 멈춥니다']);
    expect(labels(rows(j2({ updating: true }), { update: { version: 'v4.18.0' } }))).toEqual(['업데이트하는 중 — 잠시 후 다시 시작합니다', 'spyglass 열기', 'spyglass 종료 — 기록이 멈춥니다']);
  });

  it('영어 — 요일·시각도 그 언어로, 한글 없음(세션 이름은 데이터라 가리기로 뺀다)', () => {
    const ls = labels(rows(j2({ attention: ATTN }), { attention: ATTN, masked: true, locale: 'en', update: { version: 'v4.18.0' } }));
    expect(ls.join('\n')).not.toMatch(/[가-힣]/);
    expect(ls).toContain('5 hr 62% · resets 15:40');
    expect(ls).toContain('Weekly 41% · resets Mon 09:00');
    expect(ls).toContain('Session 1 — Bash failed 4 times in a row');
  });
});
