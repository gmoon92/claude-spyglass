/**
 * app/AppStatusBar.tsx — 상단 고정 줄(주 화면 v4 T-1~T-5, 모든 화면)
 *
 * 입력: 기획자 대장이 컨펌한 시안(허브 `.claude/docs/design/spyglass-layout/foundation.html` + prototype.js statusBar()) ·
 *   대응표 T-1~T-5 · 개발 문서 6-2(칸: 전체 상태 · 조건부 항목 최대 2 + "외 n건" · 한도 칸 · 업데이트 배지 · 가리는 중 · ?).
 *
 * 책임: 왼쪽부터 제품 이름 | 전체 상태 | 조건 칸 | (오른쪽 정렬) 한도 칸 · 업데이트 배지 · 가리는 중 · 도움말.
 *   상태·한도·업데이트 칸은 호출처가 slot 으로 넣는다(각 칸의 데이터 훅은 자기 파일).
 *
 * 의존성: react-i18next, app/shell/ShellIcon.
 * 호출 흐름: AppShell → <AppStatusBar status={…} actions={…} onHelp/>
 */
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Lens, ShellIcon } from './shell/ShellIcon';

export interface AppStatusBarProps {
  /** 전체 상태 + 조건 칸(왼쪽). */
  status?: ReactNode;
  /** 오른쪽 칸들(한도 · 업데이트 · 가리는 중) — 도움말 앞. */
  actions?: ReactNode;
  helpOpen: boolean;
  onHelp: () => void;
}

const K = 'ui:top';

export function AppStatusBar({ status, actions, helpOpen, onHelp }: AppStatusBarProps): ReactElement {
  const { t } = useTranslation();
  return (
    <header className="app-status" aria-label={t(`${K}.aria`)}>
      <div className="product"><Lens /><b>{t(`${K}.product`)}</b></div>
      {status}
      <span className="status-actions">
        {actions}
        <button
          type="button"
          className="top-icon"
          data-top-help=""
          aria-label={t(`${K}.help`)}
          aria-expanded={helpOpen}
          onClick={onHelp}
        >
          <ShellIcon name="help" />
        </button>
      </span>
    </header>
  );
}
