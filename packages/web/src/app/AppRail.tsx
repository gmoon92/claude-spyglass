/**
 * app/AppRail.tsx — 레일(주 화면 v4 R-1·R-2)
 *
 * 입력: 기획자 대장이 컨펌한 시안(허브 `.claude/docs/design/spyglass-layout/foundation.html` + prototype.js rail()) ·
 *   대응표 R-1 "홈 · 세션 · 문서 건강 · 설정, 아이콘 아래 이름 — 문서 건강에 손볼 문서 수, 설정에 고칠 것 점", R-2 "가리기(레일 맨 아래 · 설정 위)".
 *
 * 책임:
 *  - 칸 넷: 위에 홈 · 세션 · 문서 건강, 아래에 알림 · 가리기 · 설정. 현재 칸은 주소에서 정한다(ADR-417 ADR-001 — URL 이 출처).
 *  - 누르면 onSelect(칸) — 주소 이동은 호출처(AppShell)가 railPath 로 한다.
 *  - 문서 건강 칸 숫자(손볼 문서 수)와 설정 칸 점(고칠 것 있음)은 값이 있을 때만. 점은 role 없는 장식이라 스크린 리더가
 *    읽지 않으므로 버튼 이름(aria-label)에 합친다(시안 자기 비평 — 설정 점 접근성).
 *
 * 의존성: react-i18next, app/shell/ShellIcon, app/PrivacyMaskButton, features/alerts/AlertsButton, app/browse-route(sessionPath), app/app-mode-route.
 * 호출 흐름: AppShell → <AppRail page={pathToRailPage(pathname)} …/> → 클릭 → navigate(railPath(칸, 마지막 세션))
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ShellIcon, type ShellIconName } from './shell/ShellIcon';
import { PrivacyMaskButton } from './PrivacyMaskButton';
import { AlertsButton } from '../features/alerts/AlertsButton';
import { sessionPath } from './browse-route';
import { LEGACY_METADOCS_PATH, ROUTE_PATHS } from './app-mode-route';

/** 레일 칸 순서(위 → 아래). 설정은 가리기 아래 맨 끝. */
export const RAIL_PAGES = ['home', 'sessions', 'docs', 'settings'] as const;
export type RailPage = (typeof RAIL_PAGES)[number];

const ICONS: Record<RailPage, ShellIconName> = { home: 'home', sessions: 'sessions', docs: 'doc-health', settings: 'settings' };
/** 칸 이름 키 — 리터럴로 둬 언어리소스 검사(미사용 키·누락 키)가 그대로 찾는다. */
const NAME_KEYS: Record<RailPage, string> = { home: 'ui:rail.home', sessions: 'ui:rail.sessions', docs: 'ui:rail.docs', settings: 'ui:rail.settings' };

const under = (path: string, base: string): boolean => path === base || path.startsWith(`${base}/`);

/** 주소 → 레일 칸. '/sessions'(목록)·'/sessions/:id'(상세)는 세션 칸. */
export function pathToRailPage(pathname: string): RailPage {
  if (under(pathname, '/sessions')) return 'sessions';
  if (under(pathname, ROUTE_PATHS.metadocs) || under(pathname, LEGACY_METADOCS_PATH)) return 'docs';
  if (under(pathname, ROUTE_PATHS.settings)) return 'settings';
  return 'home';
}

/** 레일 칸 → 주소. 세션 칸은 마지막으로 연 세션 상세로(없으면 세션 목록 '/sessions'). */
export function railPath(page: RailPage, lastSession: string | null): string {
  switch (page) {
    case 'sessions': return lastSession ? sessionPath(lastSession) : '/sessions';
    case 'docs': return ROUTE_PATHS.metadocs;
    case 'settings': return ROUTE_PATHS.settings;
    default: return ROUTE_PATHS.browse;
  }
}

export interface AppRailProps {
  /** 현재 칸(주소에서 — pathToRailPage). */
  page: RailPage;
  /** 손볼 문서 수 — null·0 이면 숫자를 보이지 않는다. */
  docsToFix: number | null;
  /** 설정에 고칠 것(오류)이 있나 — 점. */
  settingsAlert: boolean;
  onSelect: (page: RailPage) => void;
  /** 알림 줄을 눌렀을 때 갈 주소. */
  onGo: (path: string) => void;
}

const K = 'ui:rail';

export function AppRail({ page, docsToFix, settingsAlert, onSelect, onGo }: AppRailProps): ReactElement {
  const { t } = useTranslation();
  const item = (p: RailPage): ReactElement => {
    const count = p === 'docs' && docsToFix ? docsToFix : null;
    const alert = p === 'settings' && settingsAlert;
    const name = t(NAME_KEYS[p]);
    const aria = alert ? t(`${K}.settings-alert-aria`, { name }) : count ? t(`${K}.docs-count-aria`, { name, count }) : undefined;
    return (
      <button
        key={p}
        type="button"
        data-rail-page={p}
        className={p === 'settings' ? 'rail-settings' : undefined}
        aria-current={p === page ? 'page' : undefined}
        aria-label={aria}
        // 문서 건강 숫자는 모든 프로젝트·최근 30일 기준 — 본 화면(고른 프로젝트·기간)과 다를 수 있어 범위를 알린다.
        data-tip={count ? t('ui:docs-health.rail.scope-tip') : undefined}
        onClick={() => onSelect(p)}
      >
        <ShellIcon name={ICONS[p]} />
        <span>{name}</span>
        {count ? <i className="rail-count data-num" aria-hidden="true">{count}</i> : null}
        {alert ? <i className="rail-dot" aria-hidden="true" /> : null}
      </button>
    );
  };
  return (
    <nav className="product-rail" aria-label={t(`${K}.aria`)}>
      {item('home')}
      {item('sessions')}
      {item('docs')}
      {/* 화면이 아닌 것(알림 창·가리기 토글)은 아래로 밀고(margin-top:auto) 그 바로 아래 설정. */}
      <AlertsButton onGo={onGo} />
      <PrivacyMaskButton />
      {item('settings')}
    </nav>
  );
}
