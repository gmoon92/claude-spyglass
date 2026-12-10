/**
 * features/settings/fix-actions.ts — 고치기 버튼 실행과 결과 한 줄 (C4)
 *
 * 책임: 고치기 버튼이 실제로 하는 일(훅·프록시·그래프 엔진 설치, 관계 그래프 다시 시작)을 실행하고, 결과를 한 줄 문구로 돌려준다.
 *   예전에는 130ms 간격으로 영문 로그를 한 줄씩 그려 진행처럼 보였지만 실제 단계와 무관한 연출이었다.
 *   이제 응답을 기다린 뒤 결과만 한 줄로 보이고, 성공 여부는 응답을 다시 확인해서 판정한다.
 *
 * 의존성: 서버 호출은 deps 로 받는다(테스트에서 가짜로 바꾼다). 기본값은 hooks-api·graph-api.
 *
 * @module features/settings/fix-actions
 */
import { ApiError, fetchDiag, hookApply, hookRestore } from './hooks-api';
import { graphRestart, ladybugInstallStream, proxyInstall } from './graph-api';
import { hookInstallCheck, isInstallSuccess } from './logic';
import type { StatusLevel } from '../../lib/status-api';

export type InstallKind = 'install-hooks' | 'install-proxy' | 'install-graph' | 'restart-graph' | 'reinstall';

export interface FixResult {
  tone: StatusLevel;
  key: string;
  vars?: Record<string, unknown>;
}

export interface FixDeps {
  hookApply: typeof hookApply;
  fetchDiag: typeof fetchDiag;
  proxyInstall: typeof proxyInstall;
  ladybugInstall: (strategy: string) => ReturnType<typeof ladybugInstallStream>;
  graphRestart: typeof graphRestart;
}

export const defaultFixDeps: FixDeps = {
  hookApply,
  fetchDiag,
  proxyInstall,
  ladybugInstall: (strategy) => ladybugInstallStream(strategy, () => {}),
  graphRestart,
};

const K = 'ui:settings-view.sheet.result';

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** 미리보기에서 받은 지문 — 적용 직전 파일이 그대로인지 서버가 본다(훅: settings.json, 프록시: 셸 프로필). */
export interface FixOptions {
  fingerprint?: string;
  proxyFingerprint?: string;
}

async function installHooks(deps: FixDeps, opts: FixOptions): Promise<FixResult> {
  const applied = opts.fingerprint === undefined ? await deps.hookApply('full') : await deps.hookApply('full', opts.fingerprint);
  if (applied.verify === 'failed') return { tone: 'error', key: `${K}.hooks-verify-failed` };
  // 적용 응답만 믿지 않고 settings.json 을 다시 읽어 실제로 다 붙었는지 본다.
  const check = hookInstallCheck((await deps.fetchDiag()).hooks);
  if (!check.ok) return { tone: 'error', key: `${K}.hooks-partial`, vars: { n: check.n, total: check.total } };
  return { tone: 'ok', key: `${K}.hooks-ok` };
}

async function installProxy(deps: FixDeps, opts: FixOptions): Promise<FixResult> {
  const p = opts.proxyFingerprint === undefined ? await deps.proxyInstall('auto') : await deps.proxyInstall('auto', opts.proxyFingerprint);
  if (p.verify === 'failed') return { tone: 'error', key: `${K}.proxy-verify-failed`, vars: { path: p.installedTo } };
  if (p.legacyUnmarked) return { tone: 'warn', key: `${K}.proxy-legacy`, vars: { path: p.installedTo } };
  return { tone: 'ok', key: `${K}.proxy-ok` };
}

async function installGraph(deps: FixDeps): Promise<FixResult> {
  const r = await deps.ladybugInstall('auto');
  if (!r || !isInstallSuccess(r.status)) {
    return { tone: 'error', key: `${K}.failed`, vars: { error: r?.error ?? 'no result' } };
  }
  return { tone: 'ok', key: r.restartRequired ? `${K}.graph-ok-restart` : `${K}.graph-ok` };
}

/** 관계 그래프 다시 시작 — 응답의 상태로 판정한다(다시 돌고 회로가 닫혔는지). */
async function restartGraph(deps: FixDeps): Promise<FixResult> {
  const r = await deps.graphRestart();
  return r.running && r.circuitState === 'CLOSED'
    ? { tone: 'ok', key: `${K}.graph-restarted` }
    : { tone: 'error', key: `${K}.graph-restart-stuck` };
}

/** 고치기 실행. 예외는 결과 한 줄(실패 + 원인)로 바꾼다. */
export async function runFix(kind: InstallKind, deps: FixDeps = defaultFixDeps, opts: FixOptions = {}): Promise<FixResult> {
  try {
    if (kind === 'install-hooks') return await installHooks(deps, opts);
    if (kind === 'install-proxy') return await installProxy(deps, opts);
    if (kind === 'install-graph') return await installGraph(deps);
    if (kind === 'restart-graph') return await restartGraph(deps);
    // 다시 설치 — 훅이 실패하면 프록시는 건드리지 않는다.
    const hooks = await installHooks(deps, opts);
    if (hooks.tone === 'error') return hooks;
    const proxy = await installProxy(deps, opts);
    return proxy.tone === 'ok' ? { tone: 'ok', key: `${K}.reinstall-ok` } : proxy;
  } catch (err) {
    // 미리보기 뒤 다른 곳에서 settings.json 을 고쳤다 — 쓰지 않았으니 다시 눌러 새 미리보기를 보면 된다.
    if (err instanceof ApiError && err.reason === 'settings-changed') return { tone: 'warn', key: `${K}.hooks-changed` };
    // settings.json 이 깨져 있다 — 서버가 쓰지 않았다. 사용자가 직접 고쳐야 한다.
    if (err instanceof ApiError && err.reason === 'settings-unreadable') return { tone: 'warn', key: `${K}.hooks-unreadable` };
    return { tone: 'error', key: `${K}.failed`, vars: { error: message(err) } };
  }
}

/**
 * 설치 되돌리기 — 설치 전 백업으로. 지금 파일은 서버가 따로 백업한다.
 * okKey: 훅은 `undo-ok`(Claude Code 다시 시작), 프록시는 `proxy-undo-ok`(새 터미널).
 */
export async function runHookUndo(
  backupPath: string,
  restore: (backupPath: string) => Promise<unknown> = hookRestore,
  okKey: 'undo-ok' | 'proxy-undo-ok' = 'undo-ok',
): Promise<FixResult> {
  try {
    await restore(backupPath);
    // 키는 통째로 적는다 — 언어리소스 미사용 검사가 정확한 키로 읽는다.
    return { tone: 'ok', key: okKey === 'proxy-undo-ok' ? `${K}.proxy-undo-ok` : `${K}.undo-ok` };
  } catch (err) {
    return { tone: 'error', key: `${K}.undo-failed`, vars: { error: message(err) } };
  }
}
