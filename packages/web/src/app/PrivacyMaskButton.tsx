/**
 * app/PrivacyMaskButton.tsx — 앱 레일의 "가리기" 버튼 (ux-clarity E4)
 *
 * 책임:
 *  - 화면 공유·캡처 전에 한 번 누르면 프롬프트·대화 본문·경로를 흐리게 하고, 다시 누르면 푼다.
 *  - 상태는 aria-pressed 로 보이고, 뜻은 툴팁(data-tip)으로 설명한다(켜짐/꺼짐 문구가 다름).
 *  - 무엇을 흐리는지는 CSS(assets/css/state.css "가리기" 절)가 정한다 — 이 버튼은 상태만 바꾼다.
 *
 * 의존성: lib/privacy-mask.ts(usePrivacyMask), react-i18next.
 *
 * 호출 흐름: AppRail(모드 버튼 아래) → <PrivacyMaskButton/> → 클릭 → setPrivacyMask(!on).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { usePrivacyMask } from '../lib/privacy-mask';

const K = 'ui:html.app-rail';

export function PrivacyMaskButton(): ReactElement {
  const { t } = useTranslation();
  const [on, setOn] = usePrivacyMask();
  return (
    <button
      type="button"
      className="app-rail-btn app-rail-mask-btn"
      data-privacy-mask-toggle=""
      aria-pressed={on}
      aria-label={t(`${K}.privacy-mask-aria`)}
      data-tip={t(on ? `${K}.privacy-mask-tip-on` : `${K}.privacy-mask-tip-off`)}
      onClick={() => setOn(!on)}
    >
      {on ? (
        // 눈 가림(켜짐) — Lucide eye-off 형태.
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10.7 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-2.2 3.2" strokeLinejoin="round" />
          <path d="M6.6 6.6C3.7 8.5 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6" strokeLinejoin="round" />
          <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
          <line x1="3" y1="3" x2="21" y2="21" />
        </svg>
      ) : (
        // 눈(꺼짐) — Lucide eye 형태.
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" strokeLinejoin="round" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      )}
    </button>
  );
}
