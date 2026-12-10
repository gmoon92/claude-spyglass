/**
 * fix-actions.test.ts — 고치기 결과 한 줄 (C4)
 *
 * 예전 연동 설치는 130ms 간격 영문 로그를 연출했다. 이제 응답을 기다려 결과 한 줄만 돌려주고,
 * 훅은 적용 응답이 아니라 다시 읽은 settings.json 으로 성공을 판정해야 한다.
 */
import { describe, it, expect, vi } from 'vitest';
import { runFix, type FixDeps } from '../fix-actions';
import type { DiagData, HookData, InstallResult, ProxyInstallResult } from '../types';

const K = 'ui:settings-view.sheet.result';

const hooks = (patch: Partial<HookData> = {}): HookData => ({
  path: '/p', exists: true, parsed: true, spyglassDir: '/s', events: [], registeredCount: 10, expectedCount: 10, fileSize: 1,
  totalRegistered: 27, profileEventCount: 27, missingProfileEvents: [], ...patch,
});
const proxyOk: ProxyInstallResult = { installedTo: '/h/.zshrc', shell: 'zsh', backupPath: null, action: 'replaced', nextAction: 'x', verify: 'ok' };

function deps(over: Partial<FixDeps> = {}): FixDeps {
  return {
    hookApply: vi.fn(async () => ({ diff: { applied: [], modified: [], preserved: [], spyglassDir: '', spyglassDirAfter: '' }, backupPath: null, verify: 'ok' as const })),
    fetchDiag: vi.fn(async () => ({ hooks: hooks() }) as DiagData),
    proxyInstall: vi.fn(async () => proxyOk),
    ladybugInstall: vi.fn(async () => ({ status: 'installed', method: 'brew', version: '1', log: '', restartRequired: false }) as InstallResult),
    graphRestart: vi.fn(async () => ({ running: true, circuitState: 'CLOSED' })),
    ...over,
  };
}

describe('runFix', () => {
  it('훅 설치 후 다시 읽어 다 붙었으면 성공 한 줄', async () => {
    const d = deps();
    expect(await runFix('install-hooks', d)).toEqual({ tone: 'ok', key: `${K}.hooks-ok` });
    expect(d.fetchDiag).toHaveBeenCalled();
  });

  it('적용 응답은 성공이어도 다시 읽었을 때 빠진 이벤트가 있으면 실패와 실제 개수', async () => {
    const d = deps({ fetchDiag: vi.fn(async () => ({ hooks: hooks({ registeredCount: 8, totalRegistered: 25, missingProfileEvents: ['Stop'] }) }) as DiagData) });
    expect(await runFix('install-hooks', d)).toEqual({ tone: 'error', key: `${K}.hooks-partial`, vars: { n: 25, total: 27 } });
  });

  it('프록시: 셸 검사 실패는 실패, 예전 claude() 가 남았으면 주의', async () => {
    expect((await runFix('install-proxy', deps({ proxyInstall: vi.fn(async () => ({ ...proxyOk, verify: 'failed' as const })) }))).tone).toBe('error');
    expect(await runFix('install-proxy', deps({ proxyInstall: vi.fn(async () => ({ ...proxyOk, legacyUnmarked: true })) })))
      .toEqual({ tone: 'warn', key: `${K}.proxy-legacy`, vars: { path: '/h/.zshrc' } });
    expect((await runFix('install-proxy', deps())).key).toBe(`${K}.proxy-ok`);
  });

  it('그래프 엔진: 재시작이 필요하면 그 문구, 실패면 원인', async () => {
    const restart = deps({ ladybugInstall: vi.fn(async () => ({ status: 'installed', method: 'brew', version: '1', log: '', restartRequired: true }) as InstallResult) });
    expect((await runFix('install-graph', restart)).key).toBe(`${K}.graph-ok-restart`);
    const failed = deps({ ladybugInstall: vi.fn(async () => ({ status: 'failed', method: 'brew', version: null, log: '', restartRequired: false, error: 'brew exit 1' }) as InstallResult) });
    expect(await runFix('install-graph', failed)).toEqual({ tone: 'error', key: `${K}.failed`, vars: { error: 'brew exit 1' } });
  });

  it('다시 설치: 훅이 실패하면 프록시는 건드리지 않는다', async () => {
    const d = deps({ hookApply: vi.fn(async () => { throw new Error('EACCES'); }) });
    expect(await runFix('reinstall', d)).toEqual({ tone: 'error', key: `${K}.failed`, vars: { error: 'EACCES' } });
    expect(d.proxyInstall).not.toHaveBeenCalled();
    expect((await runFix('reinstall', deps())).key).toBe(`${K}.reinstall-ok`);
  });

  it('관계 그래프 다시 시작: 다시 돌고 회로가 닫혔으면 성공, 아직 멈춰 있으면 실패 한 줄, 요청 오류는 원인', async () => {
    expect(await runFix('restart-graph', deps())).toEqual({ tone: 'ok', key: `${K}.graph-restarted` });
    const stuck = deps({ graphRestart: vi.fn(async () => ({ running: true, circuitState: 'OPEN' })) });
    expect(await runFix('restart-graph', stuck)).toEqual({ tone: 'error', key: `${K}.graph-restart-stuck` });
    const boom = deps({ graphRestart: vi.fn(async () => { throw new Error('HTTP 403'); }) });
    expect(await runFix('restart-graph', boom)).toEqual({ tone: 'error', key: `${K}.failed`, vars: { error: 'HTTP 403' } });
  });
});
