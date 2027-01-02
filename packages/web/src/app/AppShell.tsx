// app/AppShell.tsx — 앱 chrome 조립 셸 (P4-09)
//
// 원본: index.html 정적 chrome — .app-rail(:130) / #errorBanner(:117) / .footer(:854) /
//   #updateModal(:866) / #dashboardShallowWarning(:950). P4-06 셸이 좌/우 패널만 조립해 생긴
//   chrome gap(.manual-verify-p4-07 §5)을 메운다. 콘텐츠(AppRoutes)를 chrome 으로 감싼다.
//
// 결선:
//   - 틀: SideMenu(안내 카드) | WindowHead / section.product-view(.main-layout) | Panels. 자리는 window/frame.css.
//   - 화면은 주소(pageOf), 누르면 navigate(pagePath) — store→URL 고정 navigate 없음(ADR-417 ADR-001).
//   - 설정 위의 한 줄(sideNote): 연결 끊김 · 설정 잘못 · 업데이트. 평소에는 없다.
//     SSE 생명주기(onOpen/onError)는 본 셸이 보유한 connected 상태와 SSEBinding 으로 결선.
//   - 알림 · 가리기 · 도움말은 설정 안(SettingsTools).
//   - 업데이트: useVersionCheck 폴링 + useUpdateFlow(features/update) → updateNotice → 메뉴의 안내 카드.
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
import { todayPlace } from './today-route';
import { useTranslation } from 'react-i18next';
import { pageOf, pagePath, type Page } from './window/pages';
import { sceneOf } from './window/scene-of';
import { SideMenu } from './window/SideMenu';
import { WindowHead } from './window/WindowHead';
import './window/frame.css';
import { sideNote, type SideNote } from './window/side-note';
import { underFile, useReturn } from './window/use-return';
import { toggleNav, useFrameStore } from '../components/frame/frame-store';
import { useDay } from '../components/frame/use-day';
import { PLACE, useSlim } from '../components/frame/use-frame';
import { useMenuSlide } from '../lib/opening';
import { useReconnect } from '../lib/reconnect';
import { useTheme } from '../themes/theme-store';
import { later } from '../components/panels/later';
import { Panels } from '../components/panels/Panels';
import type { PanelPlace } from '../components/panels/types';
import { SESSIONS_PATH, sessionIdFromPath } from './browse-route';
import { historyPath, historyPlace } from '../features/talk-history/paths';
import { useBeforePaint } from '../hooks/use-before-paint';
import { useTopStatus } from '../features/topbar/TopStatus';
import { useNowFeed } from '../features/now/use-now-feed';
import { useNowStore } from '../features/now/now-store';
import { KeyboardHelpModal } from './KeyboardHelpModal';
import { useKeyboardShortcuts } from './use-keyboard-shortcuts';
import { DashboardWarning } from './DashboardWarning';
import { useVersionCheck } from '../features/dashboard';
import { useUpdateFlow } from '../features/update/use-update-flow';
import { isCalled, updateNotice } from '../features/update/update-notice';
import { isBadTime, starNotice } from '../features/star/star-notice';
import { useStar } from '../features/star/use-star';
import { usePrivacyMask } from '../lib/privacy-mask';
import { useVersionStore } from '../stores/version-store';
import { useHelpStore } from '../stores/help-store';
import { copyToClipboard } from '../lib/clipboard';

// 누른 도구의 오류 줄을 펴기 전에는 쓰지 않는다.
const ToolErrorsList = later(() => import('../features/docs/panels/ToolErrorsList').then((m) => m.ToolErrorsList));

/** shallow warning dismiss 영속 키 — version-check.js SHALLOW_DISMISS_KEY(:50) 1:1. */
const SHALLOW_DISMISS_KEY = 'spyglass:shallow-warning-dismissed';

/** 마지막으로 연 대화. 못 받은 코드 때문에 창을 새로 읽어도(lib/late-code) 「대화」가 그 대화로 간다. 창을 닫으면 잊는다. */
const LAST_TALK_KEY = 'spyglass:last-talk';
function keptTalk(): string | null {
  try { return sessionStorage.getItem(LAST_TALK_KEY); } catch { return null; }
}
function keepTalk(id: string): void {
  try { sessionStorage.setItem(LAST_TALK_KEY, id); } catch { /* 못 남기면 목록으로 간다 */ }
}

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
 * 앱 chrome 셸 — rail + 콘텐츠(children) + footer + error-banner + dashboard-warning.
 * 라우터 컨텍스트 안에서 마운트해야 한다(useLocation/AppModeSync 의존).
 */
export function AppShell({ children }: { children: ReactNode }): ReactElement {
  // i18n — react-i18next 단일 경로. chrome 컴포넌트(AppRail/ErrorBanner/Footer/UpdateBadge/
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
  const under = underFile(location);
  const history = historyPlace(under ?? '');
  const openTalk = history?.sessionId ?? sessionIdFromPath(under ?? '');
  const openTurn = history?.turn ?? null;
  const [lastSession, setLastSession] = useState(keptTalk);
  useEffect(() => { if (openTalk) { setLastSession(openTalk); keepTalk(openTalk); } }, [openTalk]);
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
  const { view: topStatus, status, limits, pending: statusPending } = useTopStatus(connected);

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
  //   다시 연결. 안내가 열렸는지는 version-store 가 안다(메뉴의 한 줄과 설정이 연다).
  // 첫 화면이 무엇을 말할지 모르는 동안(undefined)에도 저절로 묻지 않는다. 물은 것으로 적히면 다시 묻지 않는다.
  const busy = useNowStore((s) => s.blank !== null) && page === 'today';
  const updateFlow = useUpdateFlow({ refresh, hold: !connected || busy });
  const now = useNowFeed(status, statusPending, !connected && !updateFlow.restarting);
  const nowBlank = page === 'today' ? now.blank : null;

  // 옆 메뉴 접기(⌘B).
  const sideHidden = useFrameStore((s) => s.navHidden);

  // 뼈대 — 「오늘」의 값은 여기서 한 번 읽어 메뉴, 그림, 큰 값이 함께 본다.
  const scene = sceneOf(page, location);
  const { attributes } = useTheme();
  const slim = useSlim();
  // 「오늘」의 그림은 창 전체에 깔린다. 상세를 열면 그림이 띠가 되어 본문 안으로 들어온다.
  const spread = scene === 'trim' || (scene === 'today' && todayPlace(location.pathname, location.search).kind === 'picture');
  const project = useFrameStore((s) => s.project);
  const shownTalk = useFrameStore((s) => s.talk);
  useDay(scene === 'today', location.pathname);
  const place = useMemo<PanelPlace>(() => {
    // 온 대화를 모르는 파일의 이력에서는 전에 보던 대화도 넘기지 않는다.
    const talkId = scene === 'talk' ? openTalk ?? (under === null ? null : shownTalk) : undefined;
    return { talkId, turnId: openTurn, turnPath: (turn) => historyPath(talkId ?? '', turn), toolErrors: (tool, onCount) => <ToolErrorsList tool={tool} onCount={onCount} />, project: project ?? undefined };
  }, [scene, openTalk, openTurn, under, shownTalk, project]);

  // shallow dismiss 로컬 상태 — 초기값은 localStorage 영속분 반영(원본 applyShallowWarning dismiss 판정).
  const [shallowDismissed, setShallowDismissed] = useState<boolean>(() => readShallowDismissed());

  // 도움말 창 — 설정의 단추와 `?` 키가 연다. 전역 keydown 은 use-keyboard-shortcuts 훅이 단일 소유.
  const helpOpen = useHelpStore((s) => s.open);
  const onHelp = useHelpStore((s) => s.toggle);
  const onCloseHelp = useHelpStore((s) => s.close);
  // 찾는 칸은 대화 목록 위에 있다. 그 화면이 그려진 뒤에 신호를 보낸다 — SearchBox 는 숨은 동안의 신호를 버린다.
  const finding = useRef(false);
  const onFind = useCallback(() => {
    // 대화 화면에서는 보던 대화를 그대로 두고 칸으로만 간다.
    if (page === 'sessions') { useAppStore.getState().requestSearchFocus(); return; }
    finding.current = true;
    navigate(SESSIONS_PATH);
  }, [navigate, page]);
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
  useKeyboardShortcuts({ helpOpen, onToggleHelp: onHelp, onCloseHelp, feedSearch: page === 'sessions', onToggleSide: toggleNav, onFind, onReturn });

  const { asking, ask: onRetry } = useReconnect();

  const updateState = useVersionStore((s) => s.update.state);
  const openUpdate = useVersionStore((s) => s.openModal);
  const side = sideNote({ connected, restarting: updateFlow.restarting, conditions: topStatus.all, update: updateState });
  // 첫 화면이 이미 크게 말한 것을 한 줄로 또 말하지 않는다. 끊긴 연결은 남긴다: 상세를 열면 첫 화면의 말이 보이지 않는다.
  const note = nowBlank && side?.kind !== 'offline' ? null : side;
  // 처음 깐 날에는 볼 기록이 없어 연결하는 단추 하나만 둔다.
  const noSide = nowBlank === 'first';
  // 끊긴 동안에는 업데이트할 수 없고, 첫 화면이 크게 말하는 동안에는 그 말이 먼저다. 사람이 연 것, 진행, 실패는 언제나 보인다.
  const quiet = !isCalled(updateFlow) && (side?.kind === 'offline' || nowBlank !== null);
  const update = quiet ? null : updateNotice(updateFlow, t, i18n.language);
  const [masked] = usePrivacyMask();
  const star = useStar({
    here: page === 'today',
    busy: isBadTime({
      update: update !== null || updateFlow.done !== null, todo: now.todo, blank: nowBlank !== null,
      used: [limits?.detail.five_hour, limits?.detail.seven_day].map((w) => w?.used_percentage ?? 0),
      wrong: (note !== null && note.kind !== 'update') || (isShallow && !shallowDismissed),
      masked, away: helpOpen || page === 'settings',
    }),
  });
  const card = update ?? starNotice(star, t);
  useMenuSlide(sideHidden || noSide ? 0 : slim ? PLACE.navSlim : PLACE.nav);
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
      {/* 알림 띠 / 메뉴 | 창 머리 / 메뉴 | 화면 | 패널. 창은 스크롤되지 않고 칸만 스크롤된다. */}
      <div className="app-shell win" data-testid="app-shell" data-spread={spread || undefined} data-slim={slim || undefined} data-nav-hidden={sideHidden || noSide || undefined}>
      <div className="win-wash" {...attributes} />
      <SideMenu page={page} todo={now.todo} note={note} card={card} asking={asking} hidden={sideHidden || noSide} slim={slim} talks={scene === 'today'} onSelect={onSelect} onNote={onNote} />
      <WindowHead scene={scene} first={noSide} place={place} />
      <section className="product-view">
        {/* 면의 테. 테마의 색은 data-theme 을 단 요소에서만 읽힌다 */}
        <i className="view-edge" aria-hidden="true" {...attributes} />
      <div className="main-layout main-layout--panes">
        {/* 콘텐츠 슬롯 — AppRoutes(좌/우 패널 레이아웃). */}
        {children}
      </div>
      </section>
      {scene && !noSide ? <Panels scene={scene} place={place} /> : null}
      </div>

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
      <TooltipLayer closeKey={location.key} theme={attributes} />
    </>
  );
}
