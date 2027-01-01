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
 * 단정 — 메뉴 줄(사용자 합격 수정 시안 2026-12-11, menubar.js rowsFor): 한 줄 = 한 정보. 이름은 제목(label),
 *   값(%·배·개·회·버전)은 배지(value), 보조 정보(다시 차는 시각·마지막 기록·마지막 확인)는 부제목(detail).
 *   줄표·가운데점 나열·제품명 없음 — ⑥ "열기 ⌘O", ⑦ "종료 ⌘Q"(외부 서버면 "아이콘 닫기"). 묶음 사이 구분선.
 *   끊김이면 ① 부제목이 "마지막 확인 ○분 전", 다시 시작 실패면 "진단 정보 복사". 업데이트 중에는 ⑥⑦ 흐림.
 * 단정 — Electron 으로 옮기기(menuItemText): MenuItem 에 배지가 없다(Electron 42 MenuItemConstructorOptions) →
 *   값은 제목 뒤에 붙이고, 부제목은 sublabel(macOS 14.4+). 14.4 미만은 시안의 한 줄 호환안(제목·값·보조 정보를 한 줄로).
 * 단정 — 아이콘(기획자 대장 결정): 주의·끊김만 색 점 이미지(밝은·어두운 막대 두 벌), 정상·판정 전은 흑백 템플릿.
 */

import { describe, expect, it } from 'bun:test';
import { judgeTray, trayMenuRows, trayTooltip, trayBesideText, menuItemText, supportsSublabel, trayIcon, PENDING_TIMEOUT_MS } from '../main/tray-state.js';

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

/** 판정 입력 — 기본은 앱이 다시 띄울 수 있는 서버(serverOwner 'app'), 응답 정상. */
function input(over = {}) {
  return {
    now: NOW,
    startedAt: NOW - 10 * MIN,
    updating: false,
    serverOwner: 'app',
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

  it('연속 두 번 실패 — 앱이 다시 띄울 수 있는 서버면 "수집 다시 시작", 외부 서버(brew·개발)면 "서버 연결 확인"', () => {
    const down = { lastOkAt: NOW - 3 * MIN, consecutiveFailures: 2 };
    expect(judgeTray(input({ health: down }))).toMatchObject({ shape: 'offline', line: 'server-stopped', lastOkAt: NOW - 3 * MIN });
    expect(judgeTray(input({ health: down, serverOwner: 'external' }))).toMatchObject({ shape: 'offline', line: 'external-down' });
  });

  it('앱이 예전에 띄우고 남긴 앱 번들 서버에 붙었다가 내려가도(앱이 띄운 서버가 아니어도) "수집 다시 시작" — 서버가 없어도 같다', () => {
    const down = { lastOkAt: NOW - 3 * MIN, consecutiveFailures: 2 };
    // 앱 번들 서버에 붙음 = getServerOwner 'app'(server-process.js), 서버 없음 = 'none'
    for (const serverOwner of ['app', 'none']) {
      expect(judgeTray(input({ health: down, serverOwner }))).toMatchObject({ shape: 'offline', line: 'server-stopped' });
    }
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


/** 줄 → [제목, 값, 부제목] — 구분선은 '—' 로 적는다(배열 비교용). */
const flat = (rs) => rs.map((r) => (r.type === 'separator' ? '—' : [r.label, r.value ?? '', r.detail ?? '']));

describe('trayMenuRows — ①⑥⑦ (1단계 줄, 수정 시안 문구)', () => {
  const rows = (j, over = {}) => trayMenuRows(j, { now: NOW, locale: 'ko', ...over });

  it('정상 — ① 제목 "정상" + 부제목 "마지막 기록 3분 전" → 홈, 구분선, ⑥ 열기 ⌘O, ⑦ 종료 ⌘Q', () => {
    const rs = rows(judgeTray(input()));
    expect(flat(rs)).toEqual([['정상', '', '마지막 기록 3분 전'], '—', ['열기', '', ''], ['종료', '', '']]);
    expect(rs[0]).toMatchObject({ action: { type: 'open', path: '/' }, enabled: true });
    expect(rs[2]).toMatchObject({ accelerator: 'CommandOrControl+O', action: { type: 'open', path: '/' } });
    expect(rs[3]).toMatchObject({ accelerator: 'CommandOrControl+Q', action: { type: 'quit' } });
  });

  it('⑦ 은 서버가 누구 것이든 "종료" 하나 — 앱은 보기 전용이라 앱을 꺼도 기록은 계속된다', () => {
    for (const serverOwner of ['app', 'external', 'none']) {
      expect(rows(judgeTray(input({ serverOwner }))).at(-1)).toMatchObject({ label: '종료', action: { type: 'quit' } });
    }
  });

  it('C4 ⑦ 종료에 툴팁 한 줄 — 앱만 닫고 기록은 계속된다(확인 창은 되살리지 않음), 4개 언어', () => {
    expect(rows(judgeTray(input())).at(-1)).toMatchObject({ label: '종료', tip: '앱만 닫습니다. 기록은 계속됩니다.' });
    for (const locale of ['en', 'ja', 'zh']) {
      const tip = trayMenuRows(judgeTray(input()), { now: NOW, locale }).at(-1).tip;
      expect(typeof tip).toBe('string');
      expect(tip.length).toBeGreaterThan(0);
      expect(tip).not.toBe('앱만 닫습니다. 기록은 계속됩니다.');
    }
  });

  it('훅 — "이벤트 수집 고치기" + 부제목 마지막 확인 → 설정의 훅 구역', () => {
    const rs = rows(judgeTray(input({ status: status({ hooks: 'error', hooksReason: 'not-registered' }) })));
    expect(flat(rs)[0]).toEqual(['이벤트 수집 고치기', '', '마지막 확인 방금']);
    expect(rs[0].action).toEqual({ type: 'open', path: '/settings#hooks' });
  });

  it('앱 서버 중단 — "수집 다시 시작", 실패하면 "재시작 실패" + 진단 정보 복사', () => {
    const stopped = rows(judgeTray(input({ serverExited: true, health: { lastOkAt: NOW - 3 * MIN, consecutiveFailures: 2 } })));
    expect(flat(stopped)[0]).toEqual(['수집 다시 시작', '', '마지막 확인 3분 전']);
    expect(stopped[0].action).toEqual({ type: 'restart-server' });
    const failed = rows(judgeTray(input({ serverExited: true, restartFailed: true })));
    expect(flat(failed).slice(0, 2)).toEqual([['재시작 실패', '', '마지막 확인 방금'], ['진단 정보 복사', '', '']]);
    expect(failed[0].action).toEqual({ type: 'show-recovery' });
    expect(failed[1].action).toEqual({ type: 'copy-diagnostics' });
  });

  it('외부 서버 응답 없음 — "서버 연결 확인" → 복구 안내', () => {
    const j = judgeTray(input({ serverOwner: 'external', health: { lastOkAt: NOW - 3 * MIN, consecutiveFailures: 2 } }));
    expect(rows(j)[0]).toMatchObject({ label: '서버 연결 확인', detail: '마지막 확인 3분 전', action: { type: 'show-recovery' } });
  });

  it('수집 공백은 홈, 디스크는 설정, 첫 실행은 "시작하기" + "첫 기록 대기"', () => {
    expect(rows(judgeTray(input({ status: status({ gap: { from: 1, to: 2 } }) })))[0]).toMatchObject({ label: '수집 공백', action: { type: 'open', path: '/settings#hooks' } });
    expect(rows(judgeTray(input({ status: status({ disk: 'warn' }) })))[0]).toMatchObject({ label: '저장 공간 부족', action: { type: 'open', path: '/settings#config' } });
    expect(rows(judgeTray(input({ status: status({ lastEventAt: null, hooksReason: 'idle' }) })))[0]).toMatchObject({ label: '시작하기', detail: '첫 기록 대기', action: { type: 'open', path: '/' } });
  });

  it('업데이트 중 — "업데이트 중" + "잠시 후 다시 시작"(누를 수 없음), ⑥⑦ 흐림', () => {
    const rs = rows(judgeTray(input({ updating: true })));
    expect(rs[0]).toMatchObject({ label: '업데이트 중', detail: '잠시 후 다시 시작', enabled: false });
    expect(rs.filter((r) => r.action).every((r) => r.enabled === false)).toBe(true);
  });

  it('판정 전 — "수집 상태 확인 중"(누를 수 없음), ⑥⑦ 는 쓸 수 있다', () => {
    const rs = rows(judgeTray(input({ startedAt: NOW - 1000, health: { lastOkAt: null, consecutiveFailures: 0 }, status: null })));
    expect(rs[0]).toMatchObject({ label: '수집 상태 확인 중', enabled: false });
    expect(rs.at(-1).enabled).toBe(true);
  });

  it('지난 시각은 분·시간·일로', () => {
    const at2 = (ms) => rows(judgeTray(input({ status: status({ lastEventAt: NOW - ms }) })))[0].detail;
    expect(at2(10_000)).toBe('마지막 기록 방금');
    expect(at2(2 * 60 * MIN)).toBe('마지막 기록 2시간 전');
    expect(at2(3 * 24 * 60 * MIN)).toBe('마지막 기록 3일 전');
  });
});

describe('trayTooltip — 앱 이름과 상태(VoiceOver 가 읽는다), 가운데점 없음', () => {
  it('모양 이름을 붙인다', () => {
    expect(trayTooltip('normal', 'ko')).toBe('spyglass 정상');
    expect(trayTooltip('offline', 'ko')).toBe('spyglass 끊김');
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
  refilled: { five: false, week: false },
  refilledAt: { five: null, week: null },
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
    expect(trayBesideText(j2({ quota: { window: 'five', status: 'allowed_warning', pct: 82, resetsAt: at(10, 15, 40), atLeast: true } }), { now: T0, locale: 'en' })).toBe('at least 82%');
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


describe('trayMenuRows — ②③④⑤ (수정 시안: 한 줄 = 한 정보)', () => {
  const j2 = (over = {}) => judgeTray(input({ now: T0, startedAt: T0 - 10 * MIN, health: { lastOkAt: T0, consecutiveFailures: 0 }, status: status({ lastEventAt: T0 - 3 * MIN }), ...over }));
  const rows = (j, over = {}) => trayMenuRows(j, { now: T0, locale: 'ko', limits: LIMITS, today: { ratio: 1.3, sessions: 7 }, attention: [], masked: false, update: null, ...over });

  it('정상 — 묶음마다 구분선: ① / ② 주간·5시간(값 배지, 부제목 다시 차는 시각) / ③ 오늘 / ⑥⑦', () => {
    expect(flat(rows(j2()))).toEqual([
      ['정상', '', '마지막 기록 3분 전'],
      '—',
      ['주간', '41%', '월 09:00 다시 참'],
      ['5시간', '62%', '15:40 다시 참'],
      '—',
      ['오늘 사용량', '1.3배', '평소 대비'],
      '—',
      ['열기', '', ''], ['종료', '', ''],
    ]);
    expect(rows(j2())[2].action).toEqual({ type: 'open', path: '/usage#limits' });
  });

  it('② 는 한도 값이 없으면(API 키·수집 전·오래된 값) 묶음째 없다, 창 하나만 있으면 그 줄만', () => {
    expect(flat(rows(j2(), { limits: null })).filter((r) => r[0] === '주간' || r[0] === '5시간')).toEqual([]);
    expect(flat(rows(j2(), { limits: { ...LIMITS, five: null } })).filter((r) => r[0] === '주간' || r[0] === '5시간')).toEqual([['주간', '41%', '월 09:00 다시 참']]);
  });

  it('② 오래된 관측이면 부제목에 언제 값인지 붙인다 — 지난 값을 지금 값으로 읽지 않게', () => {
    const old = { ...LIMITS, staleAt: T0 - 8 * 60 * MIN };
    expect(flat(rows(j2(), { limits: old })).filter((r) => r[0] === '주간' || r[0] === '5시간')).toEqual([
      ['주간', '적어도 41%', '월 09:00 다시 참 · 8시간 전'], ['5시간', '적어도 62%', '15:40 다시 참 · 8시간 전'],
    ]);
  });

  it('#7 리셋이 지난 창은 "5시간 · 다시 참"(값·시각 없음) — 이 한도가 없는 창은 줄 없음', () => {
    const refilled = { ...LIMITS, five: null, refilled: { five: true, week: false }, refilledAt: { five: at(10, 9, 30), week: null } };
    const rs = rows(j2(), { limits: refilled });
    expect(flat(rs).filter((r) => r[0] === '주간' || r[0] === '5시간')).toEqual([['주간', '41%', '월 09:00 다시 참'], ['5시간', '다시 참', '09:30에 다시 찼습니다.']]);
    expect(rs.find((r) => r.label === '5시간').tip).toBe('새 사용량은 다음 요청 때 들어옵니다.');
    const noTime = { ...refilled, refilledAt: { five: null, week: null } };
    expect(flat(rows(j2(), { limits: noTime })).find((r) => r[0] === '5시간')).toEqual(['5시간', '다시 참', '다시 찼습니다.']);
  });

  it('① 한도 막힘 — "5시간 한도 도달" + 부제목 "15:40 다시 참" → 홈 한도 칸(/usage#limits)', () => {
    const j = j2({ quota: { window: 'five', status: 'rejected', pct: 100, resetsAt: at(10, 15, 40) } });
    expect(rows(j)[0]).toMatchObject({ label: '5시간 한도 도달', detail: '15:40 다시 참', action: { type: 'open', path: '/usage#limits' } });
    const w = j2({ quota: { window: 'week', status: 'rejected', pct: 100, resetsAt: at(14, 9, 0) } });
    expect(flat(rows(w))[0]).toEqual(['주간 한도 도달', '', '월 09:00 다시 참']);
  });

  it('③ 평소 대비가 없으면 "오늘 세션" + 개수, 오늘 기록이 없으면 줄 없음', () => {
    expect(flat(rows(j2(), { today: { ratio: null, sessions: 7 } }))).toContainEqual(['오늘 세션', '7개', '']);
    expect(flat(rows(j2(), { today: { ratio: null, sessions: 0 } })).some((r) => String(r[0]).startsWith('오늘'))).toBe(false);
    expect(flat(rows(j2(), { today: { ratio: 0.134, sessions: 3 } }))).toContainEqual(['오늘 사용량', '0.13배', '평소 대비']);
    expect(flat(rows(j2(), { today: { ratio: 12.6, sessions: 3 } }))).toContainEqual(['오늘 사용량', '13배', '평소 대비']);
  });

  it('④ 손볼 세션 최대 3줄(이름 · 이유 부제목 · 값 배지) + "세션 더 보기 2개", 누르면 그 세션', () => {
    const rs = rows(j2({ attention: ATTN }), { attention: ATTN });
    const f = flat(rs);
    expect(f).toContainEqual(['계측 도구', '4회', 'Bash 연속 실패']);
    expect(f).toContainEqual(['릴리스 검증', '87%', '컨텍스트']);
    expect(f).toContainEqual(['웹 클라이언트', '85%', '컨텍스트']);
    expect(f.some((r) => r[0] === '넷째')).toBe(false);
    expect(f).toContainEqual(['세션 더 보기', '2개', '']);
    expect(rs.find((r) => r.label === '계측 도구').action).toEqual({ type: 'open', path: '/sessions/s2' });
    expect(rs.find((r) => r.label === '세션 더 보기').action).toEqual({ type: 'open', path: '/sessions' });
    // 세션 id 는 주소 안전하게 — 웹 app/browse-route.ts sessionPath 와 같은 모양
    const odd = [{ id: 'a/b c', name: 'x', reason: { kind: 'context', pct: 90 } }];
    expect(rows(j2({ attention: odd }), { attention: odd }).find((r) => r.label === 'x').action).toEqual({ type: 'open', path: '/sessions/a%2Fb%20c' });
  });

  it('④ 가리기 번호는 서버 고정 번호(alias_no) — 없으면 목록 위치 번호(옛 서버)', () => {
    const withNo = [{ ...ATTN[0], aliasNo: 12 }, { ...ATTN[1], aliasNo: null }];
    const f = flat(rows(j2({ attention: withNo }), { attention: withNo, masked: true }));
    expect(f).toContainEqual(['세션 12', '4회', 'Bash 연속 실패']);
    expect(f).toContainEqual(['세션 2', '87%', '컨텍스트']);
  });

  it('④ 가리기가 켜져 있으면 이름 대신 번호', () => {
    const f = flat(rows(j2({ attention: ATTN }), { attention: ATTN, masked: true }));
    expect(f).toContainEqual(['세션 1', '4회', 'Bash 연속 실패']);
    expect(f).toContainEqual(['세션 3', '85%', '컨텍스트']);
    expect(JSON.stringify(f)).not.toMatch(/계측 도구|릴리스 검증|웹 클라이언트/);
  });

  it('⑤ 업데이트 — "업데이트" + 버전 배지 → 기존 확인 창, 묶음 순서 ①②③④⑤⑥⑦', () => {
    const rs = rows(j2({ attention: ATTN.slice(0, 1) }), { attention: ATTN.slice(0, 1), update: { version: 'v4.18.0' } });
    expect(flat(rs)).toEqual([
      ['정상', '', '마지막 기록 3분 전'], '—',
      ['주간', '41%', '월 09:00 다시 참'], ['5시간', '62%', '15:40 다시 참'], '—',
      ['오늘 사용량', '1.3배', '평소 대비'], '—',
      ['계측 도구', '4회', 'Bash 연속 실패'], '—',
      ['업데이트', 'v4.18.0', ''], '—',
      ['열기', '', ''], ['종료', '', ''],
    ]);
    expect(rs.find((r) => r.label === '업데이트').action).toEqual({ type: 'update' });
  });

  it('끊긴 동안 ②③④ 는 숨기고 ⑤ 는 남긴다(훅 미등록 + 업데이트)', () => {
    const j = j2({ status: status({ hooks: 'error', hooksReason: 'not-registered' }), attention: ATTN });
    expect(flat(rows(j, { attention: ATTN, update: { version: 'v4.18.0' } }))).toEqual([
      ['이벤트 수집 고치기', '', '마지막 확인 방금'], '—', ['업데이트', 'v4.18.0', ''], '—', ['열기', '', ''], ['종료', '', ''],
    ]);
  });

  it('첫 실행에서는 ②~⑤ 가 나오지 않는다, 업데이트 중에는 ⑤ 도 없다', () => {
    const first = j2({ status: status({ lastEventAt: null, hooksReason: 'idle' }) });
    expect(flat(rows(first, { update: { version: 'v4.18.0' } }))).toEqual([['시작하기', '', '첫 기록 대기'], '—', ['열기', '', ''], ['종료', '', '']]);
    expect(flat(rows(j2({ updating: true }), { update: { version: 'v4.18.0' } }))).toEqual([['업데이트 중', '', '잠시 후 다시 시작'], '—', ['열기', '', ''], ['종료', '', '']]);
  });

  it('줄표·가운데점·제품명이 화면 글자에 없다(4개 언어)', () => {
    for (const locale of ['ko', 'en', 'ja', 'zh']) {
      const text = JSON.stringify(flat(rows(j2({ attention: ATTN }), { attention: ATTN, masked: true, locale, update: { version: 'v4.18.0' } })).filter((r) => r !== '—'));
      expect(text).not.toMatch(/[—·]/);
      expect(text).not.toMatch(/spyglass/i);
    }
  });

  it('영어 — 요일·시각도 그 언어로, 한글 없음', () => {
    const f = flat(rows(j2({ attention: ATTN }), { attention: ATTN, masked: true, locale: 'en' }));
    expect(JSON.stringify(f)).not.toMatch(/[가-힣]/);
    expect(f).toContainEqual(['Weekly', '41%', 'Resets Mon 09:00']);
    expect(f).toContainEqual(['Session 1', '4×', 'Bash failing repeatedly']);
  });
});

describe('menuItemText — 배지 없는 Electron MenuItem 으로 옮기기', () => {
  const row = { label: '주간', value: '58%', detail: '월 09:00 다시 참' };
  it('macOS 14.4+ — 값은 제목 뒤(전각 공백), 보조 정보는 sublabel', () => {
    expect(menuItemText(row, { sublabel: true, locale: 'ko' })).toEqual({ label: '주간　58%', sublabel: '월 09:00 다시 참' });
    expect(menuItemText({ label: '열기' }, { sublabel: true, locale: 'ko' })).toEqual({ label: '열기' });
  });
  it('14.4 미만 — 시안의 한 줄 호환안(제목·값·보조 정보를 한 줄로)', () => {
    expect(menuItemText(row, { sublabel: false, locale: 'ko' })).toEqual({ label: '주간　58%　월 09:00 다시 참' });
    expect(menuItemText({ label: '정상', detail: '마지막 기록 방금' }, { sublabel: false, locale: 'en' }).label).toBe('정상   마지막 기록 방금');
  });
  it('sublabel 지원은 macOS 14.4 이상', () => {
    expect(supportsSublabel('darwin', '14.4.0')).toBe(true);
    expect(supportsSublabel('darwin', '15.1')).toBe(true);
    expect(supportsSublabel('darwin', '14.3.1')).toBe(false);
    expect(supportsSublabel('darwin', '13.6.0')).toBe(false);
    expect(supportsSublabel('linux', '20.0')).toBe(false);
  });
});

describe('trayIcon — 주의·끊김만 색 점(밝은·어두운 막대 두 벌), 나머지는 흑백 템플릿', () => {
  it('정상·판정 전은 템플릿', () => {
    expect(trayIcon('normal', false)).toEqual({ file: 'tray-normalTemplate.png', template: true });
    expect(trayIcon('pending', true)).toEqual({ file: 'tray-pendingTemplate.png', template: true });
  });
  it('주의·끊김은 막대 밝기에 맞는 색 점 이미지', () => {
    expect(trayIcon('warning', false)).toEqual({ file: 'tray-warning-light.png', template: false });
    expect(trayIcon('warning', true)).toEqual({ file: 'tray-warning-dark.png', template: false });
    expect(trayIcon('offline', true)).toEqual({ file: 'tray-offline-dark.png', template: false });
  });
});

describe('⑤ 업데이트 실패(검증 4) — 사라지지 않고 "업데이트 실패" 로 남는다(웹 상단 줄 U-3 과 같은 뜻)', () => {
  it('실패면 "업데이트 실패" + 버전, 누르면 같은 확인 창(다시 시도)', () => {
    const j = judgeTray(input());
    const rs = trayMenuRows(j, { now: NOW, locale: 'ko', update: { version: 'v4.18.0', failed: true } });
    const row = rs.find((r) => r.label === '업데이트 실패');
    expect(row).toMatchObject({ value: 'v4.18.0', action: { type: 'update' } });
  });
});

describe('③ 평소 이 시각엔 거의 안 씀(기획 대장 결정 msg_40eaff73a547)', () => {
  it('quiet 면 배수 배지 없이 "오늘 사용량" + 부제목 "평소 이 시각엔 거의 안 씀"', () => {
    const rs = trayMenuRows(judgeTray(input()), { now: NOW, locale: 'ko', today: { ratio: null, sessions: 2, quiet: true } });
    const row = rs.find((r) => r.label === '오늘 사용량');
    expect(row).toMatchObject({ detail: '평소 이 시각엔 거의 안 씀', action: { type: 'open', path: '/usage' } });
    expect(row.value).toBeUndefined();
    expect(rs.some((r) => r.label === '오늘 세션')).toBe(false);
  });
});

