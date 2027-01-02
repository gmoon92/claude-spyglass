/**
 * evaluate.test.ts — 상태 판정 함수(B7) 계약. 확정본: claude-hub .claude/.tmp/extensions/spyglass-ux/status-api-contract.md
 *
 * 단정:
 *   - 항목 6개(version·hooks·proxy·disk·config·graph)가 고정 순서, overall 은 가장 나쁜 level. 순서 계약은 이 파일 한 곳에서 고정한다.
 *   - B1: 훅은 settings.json 문자열이 아니라 마지막 이벤트 수신·실제 스크립트 존재로 판정한다.
 *   - B2: 훅 세션 중 프록시를 거치지 않은 세션이 있으면 주의.
 *   - B5: 디스크 critical = 문제, warn = 주의, 측정 실패는 막지 않는다.
 *   - 확인 실패면 "최신" 이라고 단정하지 않는다(A1).
 */

import { describe, expect, it } from 'bun:test';
import { evaluateStatus, type StatusInputs } from '../evaluate';

const NOW = 1_765_262_400_000;
const MIN = 60_000;

function healthy(): StatusInputs {
  return {
    now: NOW,
    recentMs: 30 * MIN,
    recordsUnread: false,
    version: {
      runningVersion: '4.14.0', latestTag: 'v4.14.0', checkStatus: 'ok', lastCheckedAt: NOW - 5 * MIN,
      restartRequired: false, updateChannel: 'brew', update: { state: 'none', version: null },
    },
    hooks: {
      settingsExists: true, settingsParsed: true, registered: 27, profileEventCount: 27,
      missingProfileEvents: [], retiredEvents: [], missingFiles: [], lastEventAt: NOW - 2 * MIN,
      registeredDir: '/opt/spyglass', serverDir: '/opt/spyglass',
    },
    proxy: { shell: 'zsh', installed: true, corrupted: false, lastRequestAt: NOW - 2 * MIN, bypassedSessions: 0, windowSeconds: 86400 },
    disk: { status: 'ok', freeBytes: 50e9, warnBytes: 1024 * 1024 * 1024, criticalBytes: 200 * 1024 * 1024 },
    config: { path: '/h/.spyglass/config/application.yml', exists: true, error: null, ignoredKeys: [] },
    graph: { client: 'ready', error: null, circuit: 'CLOSED' },
    limits: { state: 'ok', status: 'allowed', five_hour: null, seven_day: null, window_state: null, refilled_at: null, five_hour_full_at: null, observed_at: NOW - MIN, source: 'proxy', sources: null, count_429_1h: 0, last_429_at: null },
  };
}

type Patch = { [K in keyof StatusInputs]?: Partial<StatusInputs[K]> };
function withPatch(patch: Patch): StatusInputs {
  const base = healthy();
  const out = { ...base } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    out[k] = typeof v === 'object' && v !== null ? { ...(base as unknown as Record<string, object>)[k], ...v } : v;
  }
  return out as unknown as StatusInputs;
}

function pick(input: StatusInputs, id: string) {
  const it = evaluateStatus(input).items.find((i) => i.id === id);
  if (!it) throw new Error(`no item ${id}`);
  return { level: it.level, reason: it.reason, fix: it.fix };
}

describe('evaluateStatus — 전체', () => {
  it('모두 정상이면 overall ok, 항목 6개 고정 순서, 고칠 곳 없음', () => {
    const r = evaluateStatus(healthy());
    expect(r.overall).toBe('ok');
    expect(r.checkedAt).toBe(NOW);
    expect(r.items.map((i) => i.id)).toEqual(['version', 'hooks', 'proxy', 'disk', 'config', 'graph', 'limits']);
    expect(r.items.map((i) => i.reason)).toEqual(['up-to-date', 'receiving', 'receiving', 'enough', 'valid', 'ready', 'ok']);
    expect(r.items.every((i) => i.fix === null)).toBe(true);
  });

  it('overall 은 가장 나쁜 level', () => {
    expect(evaluateStatus(withPatch({ version: { update: { state: 'available', version: 'v4.15.0' } } })).overall).toBe('warn');
    expect(evaluateStatus(withPatch({ version: { update: { state: 'available', version: 'v4.15.0' } }, disk: { status: 'critical' } })).overall).toBe('error');
  });

  it('detail 에 화면이 쓰는 값이 들어간다', () => {
    const r = evaluateStatus(healthy());
    expect(r.items[0].detail).toMatchObject({ runningVersion: '4.14.0', latestTag: 'v4.14.0', checkStatus: 'ok', updateChannel: 'brew' });
    expect(r.items[1].detail).toMatchObject({ lastEventAt: NOW - 2 * MIN, registered: 27, missingFiles: [] });
    expect(r.items[2].detail).toMatchObject({ bypassedSessions: 0, windowSeconds: 86400, shell: 'zsh' });
  });
});

describe('version', () => {
  it('업데이트 판정이 none 이 아니면(새 버전·설치됨·마이그레이션 지연·진행·실패) 모두 update-available 하나 + 버전', () => {
    for (const state of ['available', 'installing', 'failed'] as const) {
      const input = withPatch({ version: { restartRequired: true, update: { state, version: 'v4.15.0' } } });
      expect(pick(input, 'version')).toEqual({ level: 'warn', reason: 'update-available', fix: 'settings#version' });
      expect(evaluateStatus(input).items[0].detail).toMatchObject({ updateVersion: 'v4.15.0' });
    }
  });
  it('설치할 수 없는 릴리스(update none)는 restartRequired 가 켜져 있어도 보이지 않는다 — 판정은 update 묶음만 본다', () => {
    expect(pick(withPatch({ version: { restartRequired: true, latestTag: 'v4.15.0' } }), 'version').reason).toBe('up-to-date');
  });
  it('확인 실패는 주의', () => {
    expect(pick(withPatch({ version: { checkStatus: 'failed' } }), 'version')).toEqual({ level: 'warn', reason: 'check-failed', fix: 'settings#version' });
  });
  it('아직 확인 전이면 정상(checking)', () => {
    expect(pick(withPatch({ version: { checkStatus: 'pending', latestTag: null } }), 'version')).toEqual({ level: 'ok', reason: 'checking', fix: null });
  });
});

describe('graph (P2) — 읽지 못함을 정상처럼 보이지 않는다', () => {
  it('클라이언트를 열지 못하면 주의 · unreadable · 설정 그래프 줄로 + 사유', () => {
    const input = withPatch({ graph: { client: 'failed', error: 'ENOTDIR: not a directory' } });
    expect(pick(input, 'graph')).toEqual({ level: 'warn', reason: 'unreadable', fix: 'settings#graph' });
    expect(evaluateStatus(input).items[5].detail).toMatchObject({ error: 'ENOTDIR: not a directory', circuit: 'CLOSED' });
    expect(evaluateStatus(input).overall).toBe('warn');
  });
  it('회로가 열려 있어도 읽지 못함', () => {
    expect(pick(withPatch({ graph: { circuit: 'OPEN' } }), 'graph').reason).toBe('unreadable');
  });
  it('아직 열기 전(idle)·반쯤 열림은 정상 — 기동 직후를 문제로 보이지 않는다', () => {
    expect(pick(withPatch({ graph: { client: 'idle' } }), 'graph')).toEqual({ level: 'ok', reason: 'ready', fix: null });
    expect(pick(withPatch({ graph: { circuit: 'HALF_OPEN' } }), 'graph').level).toBe('ok');
  });
  it('그래프를 쓰지 않는 서버는 항목이 없다 — 주의도 정상도 아니다', () => {
    const r = evaluateStatus(withPatch({ graph: { client: 'off' } }));
    expect(r.items.map((i) => i.id)).toEqual(['version', 'hooks', 'proxy', 'disk', 'config', 'limits']);
    expect(r.overall).toBe('ok');
  });
});

describe('limits (F04, ADR-003 결정 1) — 한도 도달은 헤더 rejected 일 때만(CON-009)', () => {
  const W = { used_percentage: 99, resets_at: NOW + 3_600_000, status: 'allowed_warning' };
  it('헤더 rejected → 문제 · rejected', () => {
    expect(pick(withPatch({ limits: { status: 'rejected' } }), 'limits')).toEqual({ level: 'error', reason: 'rejected', fix: null });
  });
  it('최근 1시간 429 만 있고 rejected 가 아니면 주의 · throttled(요청 거절 n번) — 경고 헤더보다 먼저', () => {
    const input = withPatch({ limits: { status: 'allowed_warning', count_429_1h: 3, last_429_at: NOW - 5 * MIN } });
    expect(pick(input, 'limits')).toEqual({ level: 'warn', reason: 'throttled', fix: null });
    expect(evaluateStatus(input).items[6].detail).toMatchObject({ count_429_1h: 3, last_429_at: NOW - 5 * MIN });
  });
  it('429 와 rejected 가 같이 있으면 rejected', () => {
    expect(pick(withPatch({ limits: { status: 'rejected', count_429_1h: 2 } }), 'limits').reason).toBe('rejected');
  });
  it('헤더 allowed_warning → 주의 · warning, 창 값은 detail 로', () => {
    const input = withPatch({ limits: { status: 'allowed_warning', seven_day: W } });
    expect(pick(input, 'limits')).toEqual({ level: 'warn', reason: 'warning', fix: null });
    expect(evaluateStatus(input).items[6].detail).toMatchObject({ seven_day: W, five_hour: null });
  });
  it('구독 아님(헤더 없음 none)·관측 없음(unknown) → 정상 · no-data, 429 가 있으면 throttled', () => {
    expect(pick(withPatch({ limits: { state: 'none', status: null } }), 'limits')).toEqual({ level: 'ok', reason: 'no-data', fix: null });
    expect(pick(withPatch({ limits: { state: 'unknown', status: null, observed_at: null } }), 'limits').reason).toBe('no-data');
    expect(pick(withPatch({ limits: { state: 'none', status: null, count_429_1h: 1 } }), 'limits').reason).toBe('throttled');
  });
  it('리셋이 지나 status 가 비면(서버가 null) 정상 · ok — 지난 rejected 를 붙잡지 않는다(CON-010)', () => {
    expect(pick(withPatch({ limits: { state: 'ok', status: null } }), 'limits')).toEqual({ level: 'ok', reason: 'ok', fix: null });
  });
});

describe('hooks (B1)', () => {
  it('settings.json 이 깨졌으면 문제', () => {
    expect(pick(withPatch({ hooks: { settingsParsed: false } }), 'hooks')).toEqual({ level: 'error', reason: 'settings-broken', fix: 'settings#hooks' });
  });
  it('파일이 없거나 등록 0개면 미등록', () => {
    expect(pick(withPatch({ hooks: { settingsExists: false, settingsParsed: false, registered: 0 } }), 'hooks').reason).toBe('not-registered');
    expect(pick(withPatch({ hooks: { registered: 0 } }), 'hooks').reason).toBe('not-registered');
  });
  it('settings.json 이 가리키는 훅 스크립트가 없으면 문제 — 문자열은 맞아도', () => {
    expect(pick(withPatch({ hooks: { missingFiles: ['/old/hooks/spyglass-collect.sh'] } }), 'hooks'))
      .toEqual({ level: 'error', reason: 'script-missing', fix: 'settings#hooks' });
  });
  it('프록시 요청은 최근에 왔는데 훅 이벤트가 30분 넘게 없으면 수신 안 됨', () => {
    expect(pick(withPatch({ hooks: { lastEventAt: NOW - 31 * MIN } }), 'hooks'))
      .toEqual({ level: 'error', reason: 'not-receiving', fix: 'settings#hooks' });
    expect(pick(withPatch({ hooks: { lastEventAt: null } }), 'hooks').reason).toBe('not-receiving');
  });
  it('둘 다 조용하면 안 쓰는 중(idle) — 정상', () => {
    expect(pick(withPatch({ hooks: { lastEventAt: NOW - 3 * 60 * MIN }, proxy: { lastRequestAt: NOW - 3 * 60 * MIN } }), 'hooks'))
      .toEqual({ level: 'ok', reason: 'idle', fix: null });
  });
  it('settings.json 의 SPYGLASS_DIR 이 지금 서버 폴더와 다르면 주의 — 다른 설치본 스크립트로 수집 중', () => {
    expect(pick(withPatch({ hooks: { registeredDir: '/old/claude-spyglass' } }), 'hooks'))
      .toEqual({ level: 'warn', reason: 'dir-mismatch', fix: 'settings#hooks' });
  });
  it('SPYGLASS_DIR 을 모르면(등록 안 됨·값 없음) 폴더 비교를 하지 않는다', () => {
    expect(pick(withPatch({ hooks: { registeredDir: null } }), 'hooks').reason).toBe('receiving');
  });
  it('스크립트가 없거나 수신이 안 되는 문제가 폴더 불일치보다 먼저다', () => {
    expect(pick(withPatch({ hooks: { registeredDir: '/old', missingFiles: ['/old/hooks/spyglass-collect.sh'] } }), 'hooks').reason).toBe('script-missing');
    expect(pick(withPatch({ hooks: { registeredDir: '/old', lastEventAt: null } }), 'hooks').reason).toBe('not-receiving');
  });
  it('프로필 이벤트 일부 미등록은 주의', () => {
    expect(pick(withPatch({ hooks: { missingProfileEvents: ['PostCompact'] } }), 'hooks'))
      .toEqual({ level: 'warn', reason: 'profile-incomplete', fix: 'settings#hooks' });
  });

  it('은퇴한 Worktree 이벤트에 spyglass 훅이 남아 있으면 오류 — Claude Code 워크트리 만들기가 실패한다', () => {
    expect(pick(withPatch({ hooks: { retiredEvents: ['WorktreeCreate'] } }), 'hooks'))
      .toEqual({ level: 'error', reason: 'retired-hooks', fix: 'settings#hooks' });
    expect(pick(withPatch({ hooks: { retiredEvents: ['WorktreeCreate'], missingProfileEvents: ['PostCompact'] } }), 'hooks').reason).toBe('retired-hooks');
  });
});

describe('proxy (B2)', () => {
  it('마커 손상은 문제', () => {
    expect(pick(withPatch({ proxy: { installed: false, corrupted: true } }), 'proxy')).toEqual({ level: 'error', reason: 'corrupted', fix: 'settings#proxy' });
  });
  it('미설치 + 최근 요청 없음은 주의(not-installed)', () => {
    expect(pick(withPatch({ proxy: { installed: false, lastRequestAt: null } }), 'proxy')).toEqual({ level: 'warn', reason: 'not-installed', fix: 'settings#proxy' });
  });
  it('미설치여도 요청이 들어오면 설치 안내를 하지 않는다', () => {
    expect(pick(withPatch({ proxy: { installed: false } }), 'proxy').reason).toBe('receiving');
  });
  it('프록시 미경유 세션이 있으면 주의', () => {
    expect(pick(withPatch({ proxy: { bypassedSessions: 3 } }), 'proxy')).toEqual({ level: 'warn', reason: 'bypassed', fix: 'settings#proxy' });
  });
  it('최근 요청이 없으면 idle', () => {
    expect(pick(withPatch({ proxy: { lastRequestAt: NOW - 31 * MIN } }), 'proxy')).toEqual({ level: 'ok', reason: 'idle', fix: null });
  });
});

describe('disk (B5)', () => {
  it('critical = 문제, warn = 주의, unknown = 정상', () => {
    expect(pick(withPatch({ disk: { status: 'critical' } }), 'disk')).toEqual({ level: 'error', reason: 'critical', fix: null });
    expect(pick(withPatch({ disk: { status: 'warn' } }), 'disk')).toEqual({ level: 'warn', reason: 'low', fix: null });
    expect(pick(withPatch({ disk: { status: 'unknown', freeBytes: null } }), 'disk')).toEqual({ level: 'ok', reason: 'unknown', fix: null });
  });
});

describe('config', () => {
  it('yml 오류는 주의(기본값으로 동작 중)', () => {
    expect(pick(withPatch({ config: { error: 'bad indentation' } }), 'config')).toEqual({ level: 'warn', reason: 'parse-error', fix: 'settings#config' });
  });
  it('파일이 없으면 기본값 — 정상(absent)', () => {
    expect(pick(withPatch({ config: { exists: false } }), 'config')).toEqual({ level: 'ok', reason: 'absent', fix: null });
  });
  it('쓰이지 않는 키는 detail.ignoredKeys 로만 알린다 — 판정(level·reason)은 그대로', () => {
    const r = evaluateStatus(withPatch({ config: { ignoredKeys: ['spyglass.graph.install-timeout-seconds'] } }));
    const c = r.items.find((i) => i.id === 'config')!;
    expect(c).toMatchObject({ level: 'ok', reason: 'valid' });
    expect(c.detail.ignoredKeys).toEqual(['spyglass.graph.install-timeout-seconds']);
    expect(r.overall).toBe('ok');
  });
});
