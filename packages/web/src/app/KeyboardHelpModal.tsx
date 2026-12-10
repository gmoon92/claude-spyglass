// app/KeyboardHelpModal.tsx — 키보드 단축키 도움말 모달 (keyboard-shortcuts 복원)
//
// 원본: main.js#renderKbdHelpModal(:982-1022) — index.html 다이어트로 JS 주입하던
//   #kbdHelpBackdrop 마크업의 선언적 포트. 스타일은 기존 keyboard-help.css
//   (.kbd-help-backdrop/.kbd-help-modal — 데몬 정적 서빙, vite externalize 목록 기존재) 1:1.
//   레거시는 backdrop 의 .visible 클래스 토글로 show/hide 했으나, controlled React 에선
//   open 시에만 마운트(visible 동반)한다 — CSS 계약(.kbd-help-backdrop.visible{display:flex}) 동일.
//
// 필터 행(1–7)은 단축키 매핑 SSoT(use-keyboard-shortcuts.ts KEYBOARD_FILTER_KEYS)에서 파생해
//   실제 1-7 키 동작과 표가 항상 일치한다(레거시는 하드코딩 — 매핑·표 이중 관리였음).
//
// 레이어: app 셸 컴포넌트(controlled, 무전역). i18n 키 ui.main.kbd-help.* (4 locale 기존재).
//
// 탭 [용어]·[단축키](5.0 F09): 용어는 처음 쓰는 사람이 화면 숫자를 읽는 데 필요한 넷 — 사용량(비용 무게)·컨텍스트 창·
//   5시간·주간 구독 한도·캐시 적중률. 문장은 화면 툴팁과 같은 언어리소스 키를 다시 쓴다(따로 쓰면 두 곳이 어긋난다).
//   툴팁에 없는 두 문장(컨텍스트 창 한도가 구독 한도와 다르다는 것, 구독 한도가 무엇인지)만 help.glossary.* 로 더했다.
//   두 패널을 모두 그리고 고르지 않은 쪽은 hidden — 단축키 마크업 계약(keyboard-shortcuts.test)을 그대로 지킨다.
//   언어 선택은 설정으로 옮겼으니(배치 v4) 이 창에 두지 않는다.

import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { KEYBOARD_FILTER_KEYS } from './use-keyboard-shortcuts';
import { i18nKeySeg } from '../components/FilterBar';
import { USAGE_METHOD } from '../features/dashboard/usage-method';

type HelpTab = 'glossary' | 'keys';
const TABS: ReadonlyArray<{ id: HelpTab; labelKey: string }> = [
  { id: 'glossary', labelKey: 'ui:help.tab.glossary' },
  { id: 'keys', labelKey: 'ui:help.tab.keys' },
];

/** 필터 키 → 도움말 라벨 키. 화면 필터 버튼(FilterBar)과 같은 `ui:filter-bar.*` 문구를 쓴다. */
function filterLabelKey(key: string): string {
  return `ui:filter-bar.${i18nKeySeg(key)}`;
}

export interface KeyboardHelpModalProps {
  /** 모달 열림(controlled) — AppShell 이 소유. */
  open: boolean;
  /** 닫기 통지(백드롭 클릭 / × 버튼 — 레거시 hideKbdHelp 경로). */
  onClose: () => void;
}

/** 단축키 도움말 모달 — 레거시 #kbdHelpBackdrop(role=dialog) 1:1. i18n 은 useTranslation 직접 구독. */
export function KeyboardHelpModal({ open, onClose }: KeyboardHelpModalProps): ReactElement | null {
  const { t } = useTranslation();
  const [tab, setTab] = useState<HelpTab>('glossary');
  if (!open) return null;
  return (
    <div
      className="kbd-help-backdrop visible"
      id="kbdHelpBackdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kbdHelpTitle"
      onClick={(e) => {
        // 레거시: backdrop 자기 자신 클릭만 닫기(모달 내부 클릭 무시 — e.target === backdrop).
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="kbd-help-modal" role="document">
        <div className="kbd-help-header">
          <span className="kbd-help-title" id="kbdHelpTitle">{t('ui:help.title')}</span>
          <button
            className="kbd-help-close ds-close-btn"
            id="kbdHelpClose"
            type="button"
            aria-label={t('ui:main.kbd-help.close')}
            data-size="lg"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="help-tabs" role="tablist" aria-labelledby="kbdHelpTitle">
          {TABS.map(({ id, labelKey }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`help-tab-${id}`}
              aria-selected={tab === id ? 'true' : 'false'}
              aria-controls={`help-panel-${id}`}
              data-help-tab={id}
              className={tab === id ? 'help-tab is-active' : 'help-tab'}
              onClick={() => setTab(id)}
            >
              {t(labelKey)}
            </button>
          ))}
        </div>
        <div className="kbd-help-body help-glossary" role="tabpanel" id="help-panel-glossary" aria-labelledby="help-tab-glossary" data-help-panel="glossary" hidden={tab !== 'glossary'}>
          <dl className="help-terms">
            <div className="help-term">
              <dt>{t('ui:usage-insights.label')}</dt>
              <dd>
                <p>{t('ui:usage-insights.label-tip')}</p>
                <p className="help-term-sub">{t('ui:usage-insights.method')}</p>
                <dl className="help-method">
                  {USAGE_METHOD.map(([key, factor]) => (
                    <div key={key}><dt>{t(key)}</dt><dd>{factor}</dd></div>
                  ))}
                </dl>
                <p className="help-term-note">{t('ui:usage-insights.not-billing')}</p>
              </dd>
            </div>
            <div className="help-term">
              <dt>{t('ui:help.glossary.context.title')}</dt>
              <dd>
                <p className="help-pre">{t('ui:stat-tooltip.context-growth.desc')}</p>
                <p>{t('ui:help.glossary.context.vs-quota')}</p>
              </dd>
            </div>
            <div className="help-term">
              <dt>{t('ui:quota.aria')}</dt>
              <dd>
                <p>{t('ui:help.glossary.quota.desc')}</p>
                <p className="help-term-note">{t('ui:quota.source-tip')}</p>
                <p className="help-term-note">{t('ui:quota.throttled-tip')}</p>
              </dd>
            </div>
            <div className="help-term">
              <dt>{t('ui:obs-tooltip.cache-hit.title')}</dt>
              <dd><p className="help-pre">{t('ui:obs-tooltip.cache-hit.desc')}</p></dd>
            </div>
          </dl>
        </div>
        <div className="kbd-help-body" role="tabpanel" id="help-panel-keys" aria-labelledby="help-tab-keys" data-help-panel="keys" hidden={tab !== 'keys'}>
          <div className="kbd-help-section">
            <div className="kbd-help-section-title">{t('ui:main.kbd-help.section.nav')}</div>
            <div className="kbd-help-row">
              <span className="kbd-key">/</span>
              <span className="kbd-help-desc">{t('ui:main.kbd-help.focus-search')}</span>
            </div>
            <div className="kbd-help-row">
              <span className="kbd-key">Esc</span>
              <span className="kbd-help-desc">{t('ui:main.kbd-help.close-modal')}</span>
            </div>
            <div className="kbd-help-row">
              <span className="kbd-key">⌘F</span>
              <span className="kbd-help-desc">{t('ui:main.kbd-help.focus-search-cmd')}</span>
            </div>
          </div>
          <div className="kbd-help-section">
            <div className="kbd-help-section-title">{t('ui:main.kbd-help.section.filter')}</div>
            {KEYBOARD_FILTER_KEYS.map((key, i) => (
              <div className="kbd-help-row" key={key}>
                <span className="kbd-key">{i + 1}</span>
                <span className="kbd-help-desc">{t(filterLabelKey(key))}</span>
              </div>
            ))}
          </div>
          <div className="kbd-help-section">
            <div className="kbd-help-section-title">{t('ui:main.kbd-help.section.help')}</div>
            <div className="kbd-help-row">
              <span className="kbd-key">?</span>
              <span className="kbd-help-desc">{t('ui:main.kbd-help.help-toggle')}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
