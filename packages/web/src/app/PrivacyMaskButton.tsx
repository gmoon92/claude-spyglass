/**
 * app/PrivacyMaskButton.tsx — 레일의 "가리기" 버튼 (ux-clarity E4 · 주 화면 v4 R-2)
 *
 * 책임:
 *  - 화면 공유·캡처 전에 한 번 누르면 가리고, 다시 누르면 푼다. 이름 글자가 상태를 말한다 — '가리기' / 켜지면 '가리는 중'(시안 rail()).
 *  - 상태는 aria-pressed, 뜻은 툴팁(data-tip). 무엇을 가리는지는 CSS·화면 쪽(lib/privacy-mask.ts 의 html[data-privacy-mask])이 정한다.
 *  - 켜고 끌 때 스크린 리더에 한 번 알린다(aria-live).
 *
 * 의존성: lib/privacy-mask.ts(usePrivacyMask), react-i18next, app/shell/ShellIcon.
 * 호출 흐름: AppRail(위 칸들 아래, 설정 위) → <PrivacyMaskButton/> → 클릭 → setPrivacyMask(!on).
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { usePrivacyMask } from '../lib/privacy-mask';
import { ShellIcon } from './shell/ShellIcon';

const K = 'ui:rail';

export function PrivacyMaskButton(): ReactElement {
  const { t } = useTranslation();
  const [on, setOn] = usePrivacyMask();
  // 누른 뒤에만 알린다 — 처음 그릴 때(저장된 상태 복원) 읽어 주지 않게.
  const [announce, setAnnounce] = useState('');
  return (
    <>
      <button
        type="button"
        className="rail-mask"
        data-privacy-mask-toggle=""
        aria-pressed={on}
        data-tip={t(`${K}.mask-tip`)}
        onClick={() => {
          setOn(!on);
          setAnnounce(t(on ? `${K}.mask-announce-off` : `${K}.mask-announce-on`));
        }}
      >
        <ShellIcon name={on ? 'eye-off' : 'eye'} />
        <span>{t(on ? `${K}.mask-on` : `${K}.mask`)}</span>
      </button>
      <span className="screen-reader" aria-live="polite">{announce}</span>
    </>
  );
}
