// app/AppShell.tsx — 앱 chrome 조립 셸 (P4-09)
//
// 원본: index.html 정적 chrome — .app-rail(:130) / #errorBanner(:117) / .footer(:854) /
//   #updateModal(:866) / #dashboardShallowWarning(:950). P4-06 셸이 좌/우 패널만 조립해 생긴
//   chrome gap(.manual-verify-p4-07 §5)을 메운다. 콘텐츠(AppRoutes)를 chrome 으로 감싼다.
//
// 결선:
//   - 틀: SideMenu(옆 메뉴와 설정) | section.product-view(띠 + .main-layout).
//   - 화면은 주소(pageOf), 누르면 navigate(pagePath) — store→URL 고정 navigate 없음(ADR-417 ADR-001).
//   - 설정 위의 한 줄(sideNote): 연결 끊김 · 설정 잘못 · 업데이트. 평소에는 없다.
//     SSE 생명주기(onOpen/onError)는 본 셸이 보유한 connected 상태와 SSEBinding 으로 결선.
//   - 알림 · 가리기 · 도움말은 설정 안(SettingsTools).
//   - 업데이트: useVersionCheck 폴링 + useUpdateFlow(features/update) → 확인 창(UpdateDialog)·띠(UpdateBands).
//   - DashboardWarning: useVersionCheck.isShallow + localStorage dismiss(원본 SHALLOW_DISMISS_KEY).
//
// SSR 안전: 모든 fetch/EventSource 는 useEffect(useSSE/useVersionCheck) 안 → renderToStaticMarkup 미발화.
//
// 레이어(architecture.md §1.3): app 셸 → features(dashboard) + hooks(use-sse) + stores 정방향.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSSE } from '../hooks/use-sse';
import { TooltipLayer } from '../hooks/use-tooltip';
import { useAppStore } from '../stores/app-store';
import { buildAppSSECallbacks } from './app-sse';
import { pathToAppMode } from './app-mode-route';
import { useTranslation } from 'react-i18next';
import { PANE_PAGES, pageOf, pagePath, type Page } from './window/pages';
import { SideMenu } from './window/SideMenu';
import { sideNote, type SideNote } from './window/side-note';
import { useReturn } from './window/use-return';
import { SESSIONS_PATH } from './browse-route';
import { useBeforePaint } from '../hooks/use-before-paint';
import { useTopStatus } from '../features/topbar/TopStatus';
import { useNowFeed } from '../features/now/use-now-feed';
import { KeyboardHelpModal } from './KeyboardHelpModal';
import { useKeyboardShortcuts } from './use-keyboard-shortcuts';
import { DashboardWarning } from './DashboardWarning';
import { useVersionCheck } from '../features/dashboard';
import { useUpdateFlow } from '../features/update/use-update-flow';
import { UpdateDialog } from '../features/update/UpdateDialog';
import { UpdateBands } from '../features/update/UpdateBands';
import { WeeklyBand } from '../features/weekly/WeeklyBand';
import { useVersionStore } from '../stores/version-store';
import { useHelpStore } from '../stores/help-store';
import { copyToClipboard } from '../lib/clipboard';

/** shallow warning dismiss 영속 키 — version-check.js SHALLOW_DISMISS_KEY(:50) 1:1. */
const SHALLOW_DISMISS_KEY = 'spyglass:shallow-warning-dismissed';

/** localStorage 안전 읽기 — dismiss 됨? (SSR/예외 안전). */
function readShallowDismissed(): boolean {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    return ls?.getItem(SHALLOW_DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * 앱 chrome 셸 — rail + 콘텐츠(children) + footer + error-banner + 업데이트 띠·확인 창 + dashboard-warning.
 * 라우터 컨텍스트 안에서 마운트해야 한다(useLocation/AppModeSync 의존).
 */
export function AppShell({ children }: { children: ReactNode }): ReactElement {
  // i18n — react-i18next 단일 경로. chrome 컴포넌트(AppRail/ErrorBanner/Footer/UpdateBadge/UpdateDialog/
  //   DashboardWarning/KeyboardHelpModal)는 각자 useTranslation 으로 직접 구독한다(무전역). 본 셸은
  //   자기 JSX(사이드바 토글 버튼 aria/title)에서만 t 를 직접 쓴다.
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();

  // 레거시 모드(body[data-app-mode] CSS 게이트용) — 현재 경로에서 도출(SSR 결정적, store hydrate 무관).
  const activeMode = pathToAppMode(location.pathname);
  // 지금 화면 — 주소가 출처(ADR-417 ADR-001). 누르면 그 화면 주소로 바로 간다(store→URL 고정 navigate 없음).
  const page = pageOf(location.pathname);
  // 「대화」는 마지막으로 연 대화로(없으면 목록 /sessions).
  const selectedSession = useAppStore((s) => s.selectedSession);
  const [lastSession, setLastSession] = useState<string | null>(null);
  useEffect(() => { if (selectedSession) setLastSession(selectedSession); }, [selectedSession]);
  const onSelect = useCallback((to: Page) => navigate(pagePath(to, lastSession)), [navigate, lastSession]);

  // body[data-app-mode] 동기화 — 레거시 main.js#applyAppMode(:73-123) 의 선언적 대체.
  //   레거시 CSS(left-panel/settings-view/meta-docs)는 body[data-app-mode="browse|metadocs|settings"]
  //   셀렉터로 모드별 show/hide 를 제어한다. React 라우팅은 이 속성을 세팅하지 않아 모드-게이트 CSS 가
  //   전부 무력화됐다(설정뷰 display:none, 메타 모드 세션섹션 미숨김 등). 외부 DOM 속성 동기화는
  //   effect 가 정석(렌더 중 부수효과 금지). SSR(renderToStaticMarkup)에서는 미발화.
  //   그리기 전에 바꾼다 — 늦으면 새 화면이 앞 화면 모드의 display:none 에 걸려 한 번 비어 보인다.
  useBeforePaint(() => {
    const body = (globalThis as { document?: Document }).document?.body;
    if (!body) return;
    body.dataset.appMode = activeMode;
  }, [activeMode]);

  // SSE 연결 상태 — onOpen=연결, onError=끊김. 초기 true(연결 시도 중엔 배너 숨김 — 원본 onError 전까지 숨김).
  const [connected, setConnected] = useState(true);
  const lifecycle = useMemo(
    () => ({
      onOpen: () => setConnected(true),
      onError: () => setConnected(false),
      // 놓기 전의 끊김 표시를 지운다 — 다시 볼 때 서버가 정말 꺼져 있으면 onError 가 바로 다시 띄운다.
      onRest: () => setConnected(true),
    }),
    [],
  );
  useSSE(useMemo(() => buildAppSSECallbacks(lifecycle), [lifecycle]));

  // 설정이 잘못됐나 — 설정 위의 한 줄이 쓴다.
  const { view: topStatus, status, pending: statusPending } = useTopStatus(connected);
  const now = useNowFeed(status, statusPending);
  const nowBlank = page === 'now' ? now.blank : null;

  // 버전 폴링 — 단일 폴러(앱 전체에서 AppShell 1곳만). SSR 에서는 effect 미발화 → 초기 loading/null/false.
  //   결과를 version-store 에 기록해, 위치가 분리된 사이드바 배지(트리거)와 셸 모달/경고(오버레이)가
  //   동일 SSoT 를 구독하게 한다(버그 #6 — 배지 이중 렌더 + 폴러 중복 제거).
  const { view, cache, isShallow, recheckNow, refresh } = useVersionCheck();
  const setVersion = useVersionStore((s) => s.setVersion);
  useEffect(() => {
    setVersion({ view, cache, isShallow });
  }, [view, cache, isShallow, setVersion]);
  // 설정 화면 [다시 확인] 이 같은 폴러로 지금 재확인하게 — 배지와 설정 줄이 같은 값을 보인다.
  const setRecheckNow = useVersionStore((s) => s.setRecheckNow);
  useEffect(() => setRecheckNow(recheckNow), [recheckNow, setRecheckNow]);

  // 업데이트 흐름(update-flow-plan) — 서버·앱 상태 합치기, 처음 발견한 버전 한 번 자동으로 묻기, [지금 업데이트],
  //   다시 연결, 띠. 확인 창 열림은 version-store 가 소유(사이드바 배지가 연다).
  const updateFlow = useUpdateFlow({ refresh, lang: i18n.language });

  // 옆 메뉴 접기(⌘B).
  const [sideHidden, setSideHidden] = useState(false);
  const onToggleSide = useCallback(() => setSideHidden((v) => !v), []);

  // 좌측 패널 접기(#btnPanelCollapse) — 원본 main.js#toggleLeftPanel(:911).
  //   .main-layout 에 left-panel-hidden 클래스를 토글(원본 클래스 1:1).
  const [leftPanelHidden, setLeftPanelHidden] = useState(false);
  // 칸 너비는 접기를 누른 그 화면에서만 움직인다 — 늘 걸어 두면 설정에서 나올 때 왼쪽 칸이 0 에서 벌어지는 것이 보인다.
  const [toggledAt, setToggledAt] = useState<string | null>(null);
  const toggleLeftPanel = useCallback(() => {
    setLeftPanelHidden((v) => !v);
    setToggledAt(location.key);
  }, [location.key]);
  const panelMoves = toggledAt === location.key ? ' panel-moves' : '';
  // 「지금」과 사용량에는 왼쪽 패널이 없다 — .main-layout 을 한 칸으로 쓰고, 접기 단추를 그리지 않는다.
  //   설정 화면은 body[data-app-mode] CSS 로 같은 일을 하지만, 그 속성은 마운트 뒤 붙어 새로고침 때 칸이 밀린다(5.0.1 ST7) —
  //   여기는 렌더에서 바로 클래스를 붙인다.
  const panes = PANE_PAGES.includes(page);
  const single = panes || page === 'usage';
  // 세션 화면만의 배치(left-panel.css) — 숨겨 둔 세션 목록이 다른 화면의 배치를 바꾸지 않게 클래스로 고른다.
  const screenClass = panes ? ' main-layout--panes' : page === 'usage' ? ' main-layout--single' : page === 'sessions' ? ' main-layout--sessions' : '';

  // shallow dismiss 로컬 상태 — 초기값은 localStorage 영속분 반영(원본 applyShallowWarning dismiss 판정).
  const [shallowDismissed, setShallowDismissed] = useState<boolean>(() => readShallowDismissed());

  // 도움말 창 — 설정의 단추와 `?` 키가 연다. 전역 keydown 은 use-keyboard-shortcuts 훅이 단일 소유.
  const helpOpen = useHelpStore((s) => s.open);
  const onHelp = useHelpStore((s) => s.toggle);
  const onCloseHelp = useHelpStore((s) => s.close);
  // 찾는 칸은 대화 목록 위에 있다. 그 화면이 그려진 뒤에 신호를 보낸다 — SearchBox 는 숨은 동안의 신호를 버린다.
  const finding = useRef(false);
  const onFind = useCallback(() => {
    finding.current = true;
    navigate(SESSIONS_PATH, { replace: location.pathname === SESSIONS_PATH });
  }, [navigate, location.pathname]);
  useEffect(() => {
    if (!finding.current) return undefined;
    finding.current = false;
    const timer = window.setTimeout(() => useAppStore.getState().requestSearchFocus(), 0);
    return () => window.clearTimeout(timer);
  }, [location.key]);
  // 다른 화면의 「대화 보기」로 넘어왔으면 Esc 는 그 화면으로 — 숨겨 둔 화면이라 보던 줄과 스크롤이 그대로다.
  const cameFrom = useReturn();
  const onReturn = useCallback(() => {
    cameFrom?.back();
    return cameFrom !== null;
  }, [cameFrom]);
  // 「모든 세션」 표(검색·종류 필터)는 세션 화면에만 있다 — 홈에서 Esc·/·1-7 은 아무 일도 하지 않는다.
  useKeyboardShortcuts({ helpOpen, onToggleHelp: onHelp, onCloseHelp, feedSearch: page === 'sessions', docsSearch: page === 'docs', onToggleSide, onFind, onReturn });

  const onRetry = useCallback(() => {
    // 원본 retryBtn → 재연결. SSE 컨트롤러는 자체 5초 backoff 재연결하므로, 즉시 재시도는 reload 동치.
    try { (globalThis as { location?: Location }).location?.reload(); } catch { /* noop */ }
  }, []);

  const updateState = useVersionStore((s) => s.update.state);
  const openUpdate = useVersionStore((s) => s.openModal);
  // 첫 화면이 이미 크게 말한 것을 한 줄로 또 말하지 않는다.
  const note = nowBlank ? null : sideNote({ connected, restarting: updateFlow.restarting, conditions: topStatus.all, update: updateState });
  // 처음 깐 날에는 볼 기록이 없어 연결하는 단추 하나만 둔다.
  const noSide = nowBlank === 'first';
  const onNote = useCallback((n: SideNote) => {
    if (n.kind === 'offline') onRetry();
    else if (n.kind === 'settings') navigate(n.path);
    else openUpdate(false);
  }, [onRetry, navigate, openUpdate]);

  const onDismissShallow = useCallback(() => {
    try {
      (globalThis as { localStorage?: Storage }).localStorage?.setItem(SHALLOW_DISMISS_KEY, '1');
    } catch { /* noop */ }
    setShallowDismissed(true);
  }, []);

  const onCopyShallow = useCallback((command: string) => {
    void copyToClipboard(command, () => { /* 토스트 마운트는 후속 — 복사만 */ });
  }, []);

  return (
    <>
      {/* 옆 메뉴 | 화면. 창은 스크롤되지 않고 칸만 스크롤된다. 「지금」은 제 칸(목록 | 상세)을 그리고,
          다른 화면은 기존 레이아웃 그리드(.main-layout — 왼쪽 패널 + 내용)에 들어간다. */}
      <div className={`app-shell win${sideHidden || noSide ? ' win--side-hidden' : ''}`} data-testid="app-shell">
      <SideMenu page={page} todo={now.todo} note={note} hidden={sideHidden || noSide} onSelect={onSelect} onNote={onNote} />
      <section className="product-view">
      <UpdateBands
        restarting={updateFlow.restarting}
        done={updateFlow.done}
        doneUrl={updateFlow.doneUrl}
        onCloseDone={updateFlow.onCloseDone}
      />
      {page === 'usage' ? <WeeklyBand wait={!connected || updateFlow.restarting || !!updateFlow.done} /> : null}

      <div className={`main-layout${screenClass}${!single && leftPanelHidden ? ' left-panel-hidden' : ''}${panelMoves}`}>
        {/* 좌측 패널 접기 토글(원본 sidebar-edge-toggle) — 왼쪽 패널이 있는 화면에만. */}
        {single ? null : <button
          className="sidebar-edge-toggle"
          id="btnPanelCollapse"
          type="button"
          data-tip={t('ui:html.sidebar-toggle.title')}
          aria-label={t('ui:html.sidebar-toggle.aria')}
          onClick={toggleLeftPanel}
        >
          <svg className="ds-chevron" data-dir={leftPanelHidden ? 'right' : 'left'} aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M7.5 2L3.5 6L7.5 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>}
        {/* 콘텐츠 슬롯 — AppRoutes(좌/우 패널 레이아웃). */}
        {children}
      </div>
      </section>
      </div>

      <UpdateDialog
        open={updateFlow.open}
        info={updateFlow.info}
        primary={updateFlow.primary}
        inApp={updateFlow.inApp}
        auto={updateFlow.auto}
        notes={updateFlow.notes}
        copied={updateFlow.copied}
        onPrimary={updateFlow.onPrimary}
        onLater={updateFlow.onLater}
        onCopyCommand={updateFlow.onCopyCommand}
      />

      <DashboardWarning
        visible={isShallow && !shallowDismissed}
        onDismiss={onDismissShallow}
        onCopy={onCopyShallow}
      />

      {/* 키보드 단축키 도움말 모달(레거시 #kbdHelpBackdrop) — footer `?` 버튼·`?` 키 토글, ESC/백드롭/× 닫기. */}
      <KeyboardHelpModal open={helpOpen} onClose={onCloseHelp} />

      {/* 전역 호버 툴팁(B-1 — React Portal). document 위임으로 [data-*-tooltip]/.cache-cell 감지 +
          tooltip-store point-hover 구독 → createPortal(body) 로 .stat-tooltip/.cache-tooltip 표시.
          per-component JSX 수정 없음(레거시 stat/obs/cache-panel/cache 툴팁 통합 포팅). */}
      <TooltipLayer closeKey={location.key} />
    </>
  );
}
