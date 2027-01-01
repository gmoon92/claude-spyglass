/**
 * features/settings/use-install.ts — 연결을 고치고 되돌리기
 *
 * 사용자의 파일을 고치는 설치는 미리보기 창(InstallPreviewPanel)을 먼저 열고, 그때 받은 지문을 함께 보낸다.
 * 그사이 바뀐 파일은 서버가 덮지 않는다. 되돌리기와 그래프 다시 시작은 한 번 더 묻는다(asking).
 *
 * 호출 흐름: SettingsScreen → useInstall(다시 읽기) → fix-actions → 서버.
 */
import { useRef, useState } from 'react';
import { useWhenHidden } from '../../lib/screen-visible';
import { viewKey } from '../../stores/view-store';
import { runFix, runHookUndo, type FixOptions, type FixResult, type InstallKind } from './fix-actions';
import { isRetiredOnly } from './InstallPreviewPanel';
import { defaultPreviewDeps as server, readRetiredBackup, saveRetiredBackup, touches } from './install-sources';
import type { HookPreviewData, HookUndoPoint, ProxyPreviewData } from './types';
import { useAsyncResource } from './use-settings-diag';

export type Asking = 'undo-hooks' | 'undo-proxy' | 'restart-graph';

/** 열린 미리보기. null 은 읽는 중, undefined 는 고치지 않는 파일. */
export interface InstallPreview {
  kind: InstallKind;
  hook?: HookPreviewData | null;
  proxy?: ProxyPreviewData | null;
}

export interface Install {
  busy: boolean;
  /** 마지막으로 한 일의 결과. 다음 일을 시작하면 지운다. */
  result: FixResult | null;
  preview: InstallPreview | null;
  /** 적용이 안 된 까닭. 창 안에 보인다. */
  refused: FixResult | null;
  asking: Asking | null;
  undo: { hooks: HookUndoPoint | null; proxy: HookUndoPoint | null };
  /** 되돌릴 곳이 옛 워크트리 훅을 지우기 전이다. */
  retired: boolean;
  start: (kind: InstallKind) => void;
  apply: () => void;
  ask: (what: Asking) => void;
  confirm: () => void;
  close: () => void;
}

export function useInstall(reload: () => void): Install {
  const hookUndo = useAsyncResource(server.fetchHookUndo, viewKey('settings-undo', 'hooks'));
  const proxyUndo = useAsyncResource(server.fetchProxyUndo, viewKey('settings-undo', 'proxy'));
  const undo = { hooks: hookUndo.data, proxy: proxyUndo.data };
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FixResult | null>(null);
  const [preview, setPreview] = useState<InstallPreview | null>(null);
  const [refused, setRefused] = useState<FixResult | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [retiredBackup, setRetiredBackup] = useState(readRetiredBackup);
  /** 닫았다가 다시 연 창에 앞의 답이 들어가지 않게 한다. */
  const opened = useRef(0);

  const close = (): void => {
    opened.current += 1;
    setPreview(null);
    setRefused(null);
    setAsking(null);
  };
  useWhenHidden(close);

  const work = async (run: () => Promise<FixResult>): Promise<FixResult> => {
    setBusy(true);
    const done = await run();
    setBusy(false);
    reload();
    hookUndo.refetch();
    proxyUndo.refetch();
    return done;
  };
  const fix = (kind: InstallKind, options?: FixOptions): Promise<FixResult> => work(() => runFix(kind, undefined, options));

  const open = async (kind: InstallKind): Promise<void> => {
    const what = touches(kind);
    const mine = opened.current;
    setPreview({ kind, hook: what.hooks ? null : undefined, proxy: what.proxy ? null : undefined });
    try {
      const [hook, proxy] = await Promise.all([
        what.hooks ? server.hookPreview('full') : undefined,
        what.proxy ? server.proxyPreview('auto') : undefined,
      ]);
      if (opened.current === mine) setPreview({ kind, hook, proxy });
    } catch (err) {
      if (opened.current !== mine) return;
      setPreview(null);
      setResult({ tone: 'error', key: 'ui:settings-view.sheet.result.failed', vars: { error: err instanceof Error ? err.message : String(err) } });
    }
  };

  const apply = async (): Promise<void> => {
    if (!preview || preview.hook === null || preview.proxy === null) return;
    setRefused(null);
    const done = await fix(preview.kind, {
      fingerprint: preview.hook?.fingerprint,
      proxyFingerprint: preview.proxy?.fingerprint,
      retiredOnly: preview.proxy === undefined && isRetiredOnly(preview.hook),
    });
    if (done.tone !== 'ok') { setRefused(done); return; }
    if (done.retiredBackup) { setRetiredBackup(done.retiredBackup); saveRetiredBackup(done.retiredBackup); }
    close();
    setResult(done);
  };

  const confirm = async (): Promise<void> => {
    const point = asking === 'undo-hooks' ? undo.hooks : asking === 'undo-proxy' ? undo.proxy : null;
    if (asking === 'restart-graph') setResult(await fix('restart-graph'));
    else if (point) {
      const proxy = asking === 'undo-proxy';
      setResult(await work(() => runHookUndo(point.backupPath, proxy ? server.proxyRestore : server.hookRestore, proxy ? 'proxy-undo-ok' : 'undo-ok')));
    }
    setAsking(null);
  };

  return {
    busy, result, preview, refused, asking, undo,
    retired: undo.hooks !== null && undo.hooks.backupPath === retiredBackup,
    start: (kind) => {
      setResult(null);
      const { hooks, proxy } = touches(kind);
      if (hooks || proxy) void open(kind);
      else void fix(kind).then(setResult);
    },
    apply: () => void apply(),
    ask: (what) => { setResult(null); setAsking(what); },
    confirm: () => void confirm(),
    close,
  };
}
