/**
 * features/update/use-update-flow.ts — 업데이트 흐름 한 곳(update-flow-plan 4절). AppShell 이 한 번 부른다.
 *
 * 책임:
 *  - 서버 판정(version-store view.update)과 데스크톱 앱 다리를 합쳐 최종 UpdateInfo 를 스토어에 둔다(배지·창·설정이 읽음).
 *  - 처음 발견한 버전이면 안내를 한 번 자동으로 연다 — 기록은 서버(/api/update/prompt)라 탭·앱이 같은 버전을 두 번 묻지 않는다.
 *  - [지금 업데이트]: 설치 방식(action)에 맞게 서버 POST·앱 apply·명령 복사·다운로드 페이지.
 *  - 진행 중에는 2초 간격으로 /api/version 을 다시 받아, 실행 중 버전이 바뀌면 새로고침한다(다시 연결).
 *    90초 타임아웃은 서버가 판정한다(failure restart-timeout) — 화면은 자체 타이머 없이 서버 값을 따른다.
 *  - 끝난 뒤의 안내는 닫으면 서버에 본 버전을 기록해 다시 나오지 않는다.
 *
 * 의존성: update-model(판정), update-api(서버), lib/desktop-update(앱 다리), stores/version-store.
 * 호출 흐름: AppShell → useUpdateFlow({ refresh }) → update-notice.ts → 메뉴의 안내 카드.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UpdateFailReason, UpdateInfo } from '@spyglass/types';
import { useVersionStore } from '../../stores/version-store';
import type { VersionPayload } from '../dashboard/version-check-controller';
import { useDesktopUpdate, type UpdateFound } from '../../lib/desktop-update';
import { reloadPage } from '../../lib/reconnect';
import { fetchStatus, hasNoRecordsYet } from '../../lib/status-api';
import {
  doneToShow, mergeDesktop, primaryKind, resolveUpdateInfo, sameVersion, shouldAutoOpen, type PrimaryKind,
} from './update-model';
import { isSlowFirstOpen, fetchPrompt, savePrompt, startUpdate, type PromptRecord } from './update-api';

/** 진행 중 다시 받기 간격(plan 5-4: 2초). */
export const RECONNECT_POLL_MS = 2000;
/** 복사 완료 표시 유지 시간. */
const COPIED_MS = 1800;

export interface UseUpdateFlowOptions {
  /** 한 번 받기(useVersionCheck refresh). 받지 못하면 null. */
  refresh: () => Promise<VersionPayload | null>;
  /** 지금은 저절로 묻지 않는다. 풀리면 그때 묻는다. */
  hold?: boolean;
  /** 테스트 주입. */
  reload?: () => void;
  copy?: (text: string) => Promise<void>;
  openUrl?: (url: string) => void;
}

export interface UpdateFlow {
  /** 창이 보일 상태 — 서버·앱 값에 이 화면에서 막 누른 결과(시작 중·요청 실패)를 겹친 것. */
  info: UpdateInfo;
  inApp: boolean;
  primary: PrimaryKind;
  open: boolean;
  auto: boolean;
  /** 처음 열 때 기록을 정리하느라 오래 걸리는 버전인가. 모르면 false. */
  slowFirstOpen: boolean;
  copied: boolean;
  /** 이 버전의 명령을 한 번이라도 복사했나. */
  copiedOnce: boolean;
  /** 서버가 다시 시작하는 중. 끊긴 것이 정상이다. */
  restarting: boolean;
  /** 끝난 업데이트(없으면 null). 닫거나 링크를 누를 때까지 남는다. */
  done: UpdateInfo['done'];
  /** 메뉴의 「업데이트 확인…」을 누른 결과. 닫으면 null. */
  found: UpdateFound | null;
  onPrimary: () => void;
  onLater: () => void;
  onCopyCommand: () => void;
  onCloseDone: () => void;
  onCloseFound: () => void;
}

function defaultCopy(text: string): Promise<void> {
  const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  return clip ? clip.writeText(text) : Promise.reject(new Error('no clipboard'));
}
function defaultOpenUrl(url: string): void {
  try { (globalThis as { open?: (u: string, t?: string, f?: string) => unknown }).open?.(url, '_blank', 'noopener'); } catch { /* noop */ }
}

export function useUpdateFlow(options: UseUpdateFlowOptions): UpdateFlow {
  const { refresh, hold = false, reload = reloadPage, copy = defaultCopy, openUrl = defaultOpenUrl } = options;
  const serverUpdate = useVersionStore((s) => s.view.update);
  const runningVersion = useVersionStore((s) => s.view.runningVersion ?? s.view.currentVersion);
  const open = useVersionStore((s) => s.modalOpen);
  const auto = useVersionStore((s) => s.dialogAuto);
  const openModal = useVersionStore((s) => s.openModal);
  const closeModal = useVersionStore((s) => s.closeModal);
  const setUpdate = useVersionStore((s) => s.setUpdate);

  const [found, setFound] = useState<UpdateFound | null>(null);
  const openFromApp = useCallback(() => { setFound(null); openModal(false); }, [openModal]);
  const desktop = useDesktopUpdate(openFromApp, setFound);
  const onCloseFound = useCallback(() => setFound(null), []);

  // 이 화면에서 막 누른 결과 — 서버가 installing/failed 를 말하기 전의 틈을 메운다.
  const [starting, setStarting] = useState(false);
  const [localFailure, setLocalFailure] = useState<UpdateFailReason | null>(null);
  const merged = useMemo(
    () => mergeDesktop(serverUpdate ?? resolveUpdateInfo(null), desktop.state),
    [serverUpdate, desktop.state],
  );
  const info = useMemo<UpdateInfo>(() => {
    if (merged.state === 'installing' || merged.state === 'failed') return merged;
    if (localFailure) return { ...merged, state: 'failed', failure: { reason: localFailure, log: [] } };
    if (starting && merged.state === 'available') {
      return { ...merged, state: 'installing', phase: merged.pending ? 'restart' : 'download' };
    }
    return merged;
  }, [merged, starting, localFailure]);

  useEffect(() => { setUpdate(info, desktop.inApp); }, [info, desktop.inApp, setUpdate]);
  // 서버가 결과를 말하면(실패·끝) 이 화면의 임시 표시는 내려놓는다.
  useEffect(() => {
    if (merged.state === 'failed' || merged.state === 'none') setStarting(false);
    if (merged.state === 'installing') setLocalFailure(null);
  }, [merged.state]);

  // 물어본 버전·본 버전 기록 — 읽기 전(undefined)에는 자동으로 열지 않고 완료 띠도 보이지 않는다.
  const [prompt, setPrompt] = useState<PromptRecord | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void fetchPrompt().then((r) => { if (alive && r) setPrompt(r); });
    return () => { alive = false; };
  }, []);

  // 이번 실행이 시작하기 상태(받은 기록 0건)로 시작했나 — 실행 첫 상태 읽기로 한 번 정하고 실행 내내 고정한다.
  //   시작하기 중에는 자동 창 대신 상단 배지만(기획 대장 결정 A, 5.0.1). 시작하기가 이 실행 안에서 끝나도
  //   그 순간 창이 뜨지 않게 다시 판정하지 않는다 — 다음 실행(새로 띄움)부터 '자동 창 한 번' 규칙이 돈다.
  //   읽기 전(undefined)에는 열지 않는다. 못 읽었으면 판정 근거가 없어 지금처럼(false).
  const [setupAtLaunch, setSetupAtLaunch] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void fetchStatus().then((s) => { if (alive) setSetupAtLaunch(hasNoRecordsYet(s)); });
    return () => { alive = false; };
  }, []);

  // 처음 발견한 버전 → 한 번 자동으로 연다(결정 1). 연 즉시 서버에 기록한다.
  //   시작하기로 시작한 실행이면 열지도 기록하지도 않는다 — 다음 실행에 같은 버전을 한 번 묻는다.
  useEffect(() => {
    if (hold || open || setupAtLaunch !== false || !shouldAutoOpen(info, prompt?.promptedVersion)) return;
    const version = info.version as string;
    setPrompt((p) => (p ? { ...p, promptedVersion: version } : p));
    void savePrompt({ promptedVersion: version });
    openModal(true);
  }, [info, prompt?.promptedVersion, open, openModal, setupAtLaunch, hold]);

  // 진행을 보던 화면에는 실패도 나온다. 맥의 대화상자에서 눌렀거나 도중에 새로고침했으면 안내를 연 적이 없다.
  const wasGoing = useRef(false);
  useEffect(() => {
    if (wasGoing.current && info.state === 'failed' && !open) openModal(false);
    wasGoing.current = info.state === 'installing';
  }, [info.state, open, openModal]);

  // 누른 뒤에 말한다. 누르고 나면 서버가 내려가므로 안내가 떴을 때 미리 읽는다.
  const [slowVersion, setSlowVersion] = useState<string | null>(null);
  useEffect(() => {
    const version = info.version;
    if (!open || !version) return undefined;
    let alive = true;
    void isSlowFirstOpen(version).then((slow) => { if (alive) setSlowVersion(slow ? version : null); });
    return () => { alive = false; };
  }, [open, info.version]);

  // 다시 연결 — 진행 중이면 2초 간격으로 받는다. 실행 중 버전이 시작 때와 달라지면 새로고침.
  const [serverDown, setServerDown] = useState(false);
  const runningAtStart = useRef<string | null>(null);
  const watching = info.state === 'installing' && info.action !== 'app' && info.action !== 'download';
  useEffect(() => {
    if (!watching) {
      runningAtStart.current = null;
      setServerDown(false);
      return undefined;
    }
    if (runningAtStart.current === null) runningAtStart.current = runningVersion ?? '';
    const timer = setInterval(() => {
      void refresh().then((p) => {
        if (!p) { setServerDown(true); return; }
        setServerDown(false);
        const now = p.runningVersion ?? p.currentVersion;
        if (runningAtStart.current && now && !sameVersion(now, runningAtStart.current)) reload();
      });
    }, RECONNECT_POLL_MS);
    return () => clearInterval(timer);
  }, [watching, refresh, reload, runningVersion]);

  const [copied, setCopied] = useState(false);
  const [copiedCommand, setCopiedCommand] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [copied]);
  const onCopyCommand = useCallback(() => {
    if (!info.command) return;
    const { command } = info;
    copy(command).then(() => { setCopied(true); setCopiedCommand(command); }, () => {});
  }, [info.command, copy]);

  const primary = primaryKind(info, desktop.inApp);
  const onPrimary = useCallback(() => {
    if (primary === 'app') { desktop.apply(); return; }
    if (primary === 'copy') { onCopyCommand(); return; }
    if (primary === 'download') { if (info.downloadUrl) openUrl(info.downloadUrl); return; }
    if (primary !== 'update' || starting) return;
    setLocalFailure(null);
    setStarting(true);
    runningAtStart.current = runningVersion ?? '';
    void startUpdate().then((r) => {
      if (r.kind === 'failed') {
        setStarting(false);
        setLocalFailure(r.reason);
      } else if (!r.accepted) {
        setStarting(false); // 서버가 거절하며 상태를 줬다 — 그 값(실패 등)을 그대로 보인다.
      }
      void refresh();
    });
  }, [primary, desktop, onCopyCommand, info.downloadUrl, openUrl, starting, runningVersion, refresh]);

  const onLater = useCallback(() => {
    // 실패를 닫으면 '업데이트 있음' 으로 돌아간다(plan 4-3). 진행 중에 닫아도 업데이트는 계속된다.
    setLocalFailure(null);
    closeModal();
  }, [closeModal]);

  // 완료 띠 — 서버 done(24시간) 중 아직 닫지 않은 버전.
  const done = doneToShow(merged, prompt?.doneSeenVersion);
  const onCloseDone = useCallback(() => {
    if (!done) return;
    setPrompt((p) => (p ? { ...p, doneSeenVersion: done.to } : p));
    void savePrompt({ doneSeenVersion: done.to });
  }, [done]);

  const restarting = info.state === 'installing' && (info.phase === 'restart' || serverDown);
  return {
    info, inApp: desktop.inApp, primary, open, auto, slowFirstOpen: info.version !== null && info.version === slowVersion, copied,
    copiedOnce: info.command !== null && info.command === copiedCommand, restarting, done, found, onPrimary, onLater, onCopyCommand, onCloseDone, onCloseFound,
  };
}
