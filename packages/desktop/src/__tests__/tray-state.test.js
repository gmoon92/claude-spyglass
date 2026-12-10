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
import { judgeTray, trayMenuRows, trayTooltip, PENDING_TIMEOUT_MS } from '../main/tray-state.js';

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
    expect(judgeTray(input())).toEqual({ shape: 'normal', line: 'normal', lastEventAt: NOW - 3 * MIN, lastOkAt: NOW - 30_000 });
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
