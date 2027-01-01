// app/SettingsLayout.tsx — settings 모드 레이아웃 셸
//
// 설정은 탭 없는 한 장(SettingsSheet)이다. 이 셸은 세 가지만 맡는다:
//   - 라우터 해시(#version·#hooks·#proxy·#config)를 시트의 focusId 로 넘긴다 — 상태 API fix 키
//     `settings#<구역>` 으로 들어오면 그 줄로 스크롤된다.
//   - 복사(진단 정보·명령) → 클립보드 + 토스트.
//   - 레거시 CSS 가 기대하는 #settingsView 컨테이너.
//
// 레이어(architecture.md §1.3): app → features(settings) 정방향.

import { useCallback, useState } from 'react';
import type { ReactElement } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SettingsSheet } from '../features/settings';
import { SettingsTools } from './SettingsTools';
import { Toast } from '../components/settings/Toast';
import { useWhenHidden } from '../lib/screen-visible';

export function SettingsLayout(): ReactElement {
  const { t } = useTranslation();
  const { hash, key } = useLocation();
  const [toast, setToast] = useState<string | null>(null);
  useWhenHidden(() => setToast(null));

  const onCopy = useCallback((text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).then(
        () => setToast(t('ui:settings-view.sheet.copied')),
        () => setToast(t('ui:settings-view.sheet.copy-failed')),
      );
    } else {
      setToast(t('ui:settings-view.sheet.copy-failed'));
    }
  }, [t]);

  // 컨테이너 셸 — settings-view.css 가 `#settingsView.settings-view` 로 grid 칸·색을 준다.
  //   `.settings-view--router` 는 라우터가 이 셸을 마운트했을 때 항상 보이게 한다.
  return (
    <section
      id="settingsView"
      className="settings-view settings-view--router"
      data-testid="settings-layout"
      aria-label={t('ui:html.settings.root-aria')}
    >
      <div className="settings-content">
        <SettingsSheet tools={<SettingsTools />} onCopy={onCopy} focusId={hash.replace(/^#/, '') || undefined} focusNonce={key} />
      </div>
      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </section>
  );
}
