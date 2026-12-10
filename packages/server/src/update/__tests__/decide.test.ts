/**
 * decide.test.ts — 업데이트 판정 계약(update-flow-plan 3절 M1~M7, 4-3 상태도).
 *
 * 규칙: "업데이트 있음" = 지금 누르면 끝까지 갈 수 있는 새 버전이 있다. 이미 설치가 끝난 경우도 같은 'available' 이고
 *   [지금 업데이트] 는 남은 단계(다시 시작)만 한다. 설치할 수 없는 릴리스(tap 미반영)는 보이지 않는다.
 */
import { describe, it, expect } from 'bun:test';
import { decideUpdate, type DecideInputs, RESTART_TIMEOUT_MS, DONE_VISIBLE_MS } from '../decide';
import type { UpdateRunRecord } from '../run-state';

const NOW = 1_000_000_000;
function input(over: Partial<DecideInputs> = {}): DecideInputs {
  return {
    channel: 'git',
    running: '4.16.1',
    installed: '4.16.1',
    latestTag: 'v4.16.1',
    tapVersion: null,
    migrationLag: false,
    run: null,
    activeSessions: 0,
    now: NOW,
    ...over,
  };
}
function run(over: Partial<UpdateRunRecord>): UpdateRunRecord {
  return { target: '4.16.2', from: '4.16.1', channel: 'git', phase: 'download', startedAt: NOW - 5_000, updatedAt: NOW - 1_000, ...over };
}

describe('최신·새 버전', () => {
  it('최신이면 none — 아무것도 보이지 않는다', () => {
    const u = decideUpdate(input());
    expect(u).toMatchObject({ state: 'none', version: null, action: null, current: 'v4.16.1', pending: null, blocked: null });
  });

  it('git: 새 릴리스가 있으면 available · install-restart · 릴리스 링크', () => {
    const u = decideUpdate(input({ latestTag: 'v4.16.2', activeSessions: 3 }));
    expect(u).toMatchObject({
      state: 'available', version: 'v4.16.2', current: 'v4.16.1', action: 'install-restart', pending: null,
      activeSessions: 3, releaseUrl: 'https://github.com/gmoon92/claude-spyglass/releases/tag/v4.16.2',
    });
  });

  it('brew: tap 이 그 버전을 알면 install-restart + 한 줄 명령', () => {
    const u = decideUpdate(input({ channel: 'brew', latestTag: 'v4.16.2', tapVersion: '4.16.2' }));
    expect(u).toMatchObject({ state: 'available', action: 'install-restart', command: 'brew upgrade spyglass && brew services restart spyglass' });
  });

  it('packaged: 앱이 한다 — action app, 브라우저용 명령', () => {
    const u = decideUpdate(input({ channel: 'packaged', latestTag: 'v4.16.2', tapVersion: '4.16.2' }));
    expect(u).toMatchObject({ state: 'available', action: 'app', command: 'brew upgrade --cask spyglass-app' });
  });

  it('M7: tap 이 아직 모르면 none(보이지 않음) + blocked tap-not-ready', () => {
    for (const channel of ['brew', 'packaged'] as const) {
      const u = decideUpdate(input({ channel, latestTag: 'v4.16.2', tapVersion: '4.16.1' }));
      expect(u).toMatchObject({ state: 'none', version: null, action: null, blocked: 'tap-not-ready' });
    }
  });

  it('tap 버전을 모르면(조회 실패) 막지 않는다 — 릴리스는 tap 갱신 뒤에 공개된다(release.yml 공개 순서)', () => {
    const u = decideUpdate(input({ channel: 'brew', latestTag: 'v4.16.2', tapVersion: null }));
    expect(u).toMatchObject({ state: 'available', action: 'install-restart', blocked: null });
  });

  it('git 은 tap 을 보지 않는다', () => {
    const u = decideUpdate(input({ latestTag: 'v4.16.2', tapVersion: '4.0.0' }));
    expect(u.state).toBe('available');
  });
});

describe('이미 설치됨 — 다시 시작만(M1·M2·M3)', () => {
  it('git M1·M2: 디스크가 앞서면 available · restart · pending installed — "설치됨" 상태를 따로 두지 않는다', () => {
    const u = decideUpdate(input({ running: '4.15.0', installed: '4.16.1', latestTag: 'v4.16.1' }));
    expect(u).toMatchObject({ state: 'available', version: 'v4.16.1', current: 'v4.15.0', action: 'restart', pending: 'installed' });
  });

  it('brew M3: opt 링크의 keg 가 앞서면 다시 시작만', () => {
    const u = decideUpdate(input({ channel: 'brew', running: '4.16.1', installed: '4.16.2', latestTag: 'v4.16.2', tapVersion: '4.16.2' }));
    expect(u).toMatchObject({ state: 'available', version: 'v4.16.2', action: 'restart', pending: 'installed', command: 'brew services restart spyglass' });
  });

  it('설치된 것보다 더 새 릴리스가 있으면 끝까지(install-restart) — 다시 시작만으로는 최신이 안 된다', () => {
    const u = decideUpdate(input({ running: '4.15.0', installed: '4.16.1', latestTag: 'v4.16.2' }));
    expect(u).toMatchObject({ state: 'available', version: 'v4.16.2', action: 'install-restart', pending: null });
  });

  it('더 새 릴리스가 tap 미반영이면 설치된 버전으로 다시 시작만 제안(blocked 는 진단용으로 남김)', () => {
    const u = decideUpdate(input({ channel: 'brew', running: '4.16.0', installed: '4.16.1', latestTag: 'v4.16.2', tapVersion: '4.16.1' }));
    expect(u).toMatchObject({ state: 'available', version: 'v4.16.1', action: 'restart', pending: 'installed', blocked: 'tap-not-ready' });
  });

  it('M6: 마이그레이션이 밀렸으면 지금 버전으로 다시 시작만 · pending migration', () => {
    const u = decideUpdate(input({ migrationLag: true }));
    expect(u).toMatchObject({ state: 'available', version: 'v4.16.1', action: 'restart', pending: 'migration', releaseUrl: null });
  });

  it('packaged 가 디스크에서 앞서도(앱 번들 교체) 앱이 한다', () => {
    const u = decideUpdate(input({ channel: 'packaged', running: '4.16.1', installed: '4.16.2', latestTag: 'v4.16.2', tapVersion: '4.16.2' }));
    expect(u).toMatchObject({ state: 'available', action: 'app', pending: 'installed' });
  });
});

describe('진행·실패·완료', () => {
  it('진행 중이면 installing + 단계(다른 탭·앱이 시작했어도 같다)', () => {
    const u = decideUpdate(input({ latestTag: 'v4.16.2', run: run({ phase: 'install' }) }));
    expect(u).toMatchObject({ state: 'installing', version: 'v4.16.2', phase: 'install', failure: null });
  });

  it('다시 시작을 시작한 뒤 90초가 지나도 옛 버전이면 failed · restart-timeout', () => {
    const r = run({ phase: 'restart', updatedAt: NOW - RESTART_TIMEOUT_MS - 1 });
    const u = decideUpdate(input({ latestTag: 'v4.16.2', run: r }));
    expect(u).toMatchObject({ state: 'failed', version: 'v4.16.2', failure: { reason: 'restart-timeout' } });
    expect(u.action).toBe('install-restart'); // 다시 시도할 수 있게
  });

  it('90초 안이면 아직 installing(restart)', () => {
    const u = decideUpdate(input({ latestTag: 'v4.16.2', run: run({ phase: 'restart', updatedAt: NOW - 10_000 }) }));
    expect(u).toMatchObject({ state: 'installing', phase: 'restart' });
  });

  it('실패 기록이 있으면 failed + 이유·출력 끝', () => {
    const r = run({ phase: 'failed', failure: { reason: 'brew-failed', log: ['Error: permission denied'] } });
    const u = decideUpdate(input({ channel: 'brew', latestTag: 'v4.16.2', tapVersion: '4.16.2', run: r }));
    expect(u).toMatchObject({ state: 'failed', failure: { reason: 'brew-failed', log: ['Error: permission denied'] }, action: 'install-restart' });
  });

  it('새 버전으로 떠 있으면 진행 기록은 끝난 것 — none + done(from·to)', () => {
    const r = run({ phase: 'restart', updatedAt: NOW - 20_000 });
    const u = decideUpdate(input({ running: '4.16.2', installed: '4.16.2', latestTag: 'v4.16.2', run: r }));
    expect(u).toMatchObject({ state: 'none', done: { from: 'v4.16.1', to: 'v4.16.2' } });
  });

  it('같은 버전으로 다시 시작만 했으면 완료 띠를 보이지 않는다', () => {
    const r = run({ target: '4.16.1', from: '4.16.1', phase: 'restart' });
    expect(decideUpdate(input({ run: r })).done).toBeNull();
  });

  it('완료 기록은 24시간 뒤 사라진다', () => {
    const r = run({ phase: 'done', updatedAt: NOW - DONE_VISIBLE_MS - 1 });
    expect(decideUpdate(input({ running: '4.16.2', installed: '4.16.2', latestTag: 'v4.16.2', run: r })).done).toBeNull();
  });

  it('지난 실패는 이미 그 버전 이상으로 떠 있으면 무시한다(터미널에서 고친 경우)', () => {
    const r = run({ phase: 'failed', failure: { reason: 'brew-failed', log: [] } });
    const u = decideUpdate(input({ running: '4.16.2', installed: '4.16.2', latestTag: 'v4.16.2', run: r }));
    expect(u.state).toBe('none');
  });
});
