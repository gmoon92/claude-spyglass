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
// 탭 [용어]·[단축키](5.0.1 F09, 시안 review-v4 helpPane): 용어는 기획 확정본(허브 ux-clarity/glossary-501.md)의 18개를
//   세 묶음(사용량과 한도·문서 건강·저장과 가리기)으로 보인다. 키는 help.glossary.<키>.term/.desc — 화면 툴팁도 같은 키를
//   쓴다(사용량·평소·429·압축으로 아낀 공간). 히트율은 5.1 이라 넣지 않는다. 보관 기간 문장의 일수는 서버 값(lib/retention).
//   두 패널을 모두 그리고 고르지 않은 쪽은 hidden — 단축키 마크업 계약(keyboard-shortcuts.test)을 그대로 지킨다.
//   언어 선택은 설정으로 옮겼으니(배치 v4) 이 창에 두지 않는다.

import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { KEYBOARD_FILTER_KEYS } from './use-keyboard-shortcuts';
import { i18nKeySeg } from '../components/FilterBar';
import { useRetention } from '../lib/retention';

type HelpTab = 'glossary' | 'keys';
/** 용어 묶음과 순서 — glossary-501.md 표 순서. 히트율(hit-rate)은 5.1 이라 뺐다. */
export const GLOSSARY: ReadonlyArray<{ section: string; terms: readonly string[] }> = [
  { section: 'usage', terms: ['usage-weight', 'usual', 'raw-token', 'context-window', 'subscription-limit', 'request-error'] },
  { section: 'docs', terms: ['doc', 'called', 'missed', 'broad-rule', 'needs-fix', 'unregistered', 'person-turn'] },
  { section: 'storage', terms: ['retention', 'compression-saved', 'mask', 'proxy', 'hook'] },
];
/** 보관 기간을 읽기 전 기본값 — 서버 기본(원본 30일, 요약 365일)과 같다. */
const RETENTION_DEFAULT = { days: 30, summaryDays: 365 };

const TABS: ReadonlyArray<{ id: HelpTab; labelKey: string }> = [
  { id: 'glossary', labelKey: 'ui:help.tab.glossary' },
  { id: 'keys', labelKey: 'ui:help.tab.keys' },
];

/**
 * 탭 줄 키보드(WAI-ARIA tabs) — ←/→ 는 옆 탭(끝에서 돌아감), Home/End 는 처음·끝. 고른 탭으로 초점도 옮긴다(5.1 C9).
 * 고른 탭만 tabIndex 0 이라 Tab 한 번에 탭 줄을 지나 본문으로 간다.
 */
function nextTabByKey(key: string, current: HelpTab): HelpTab | null {
  const i = TABS.findIndex((x) => x.id === current);
  if (key === 'ArrowRight') return TABS[(i + 1) % TABS.length].id;
  if (key === 'ArrowLeft') return TABS[(i - 1 + TABS.length) % TABS.length].id;
  if (key === 'Home') return TABS[0].id;
  if (key === 'End') return TABS[TABS.length - 1].id;
  return null;
}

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
  const retention = useRetention() ?? RETENTION_DEFAULT;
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
        <div
          className="help-tabs"
          role="tablist"
          aria-labelledby="kbdHelpTitle"
          onKeyDown={(e) => {
            const next = nextTabByKey(e.key, tab);
            if (!next) return;
            e.preventDefault();
            setTab(next);
            e.currentTarget.querySelector<HTMLButtonElement>(`[data-help-tab="${next}"]`)?.focus();
          }}
        >
          {TABS.map(({ id, labelKey }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`help-tab-${id}`}
              aria-selected={tab === id ? 'true' : 'false'}
              aria-controls={`help-panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              data-help-tab={id}
              className={tab === id ? 'help-tab is-active' : 'help-tab'}
              onClick={() => setTab(id)}
            >
              {t(labelKey)}
            </button>
          ))}
        </div>
        <div className="kbd-help-body help-glossary" role="tabpanel" id="help-panel-glossary" aria-labelledby="help-tab-glossary" data-help-panel="glossary" hidden={tab !== 'glossary'}>
          {GLOSSARY.map(({ section, terms }) => (
            <section className="help-term-group" key={section} data-help-section={section}>
              <h3 className="kbd-help-section-title">{t(`ui:help.glossary.section.${section}`)}</h3>
              <dl className="help-terms">
                {terms.map((key) => (
                  <div className="help-term" key={key} data-help-term={key}>
                    <dt>{t(`ui:help.glossary.${key}.term`)}</dt>
                    <dd>{key === 'retention' ? t('ui:help.glossary.retention.desc', { days: retention.days, summaryDays: retention.summaryDays }) : t(`ui:help.glossary.${key}.desc`)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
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
