/** components/panels/follow/NewTurns.tsx — 읽는 동안 온 새 요청의 수. 누르면 마지막 요청으로 간다. 굴러가는 상자의 첫 자식으로 둔다(모양은 talks.css .talks-new) */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

export function NewTurns({ fresh, latest }: { fresh: number; latest: () => void }): ReactElement | null {
  const { t } = useTranslation();
  if (fresh === 0) return null;
  return <div className="talks-new"><button type="button" className="kit-btn main" onClick={latest}>{t('ui:panels.follow-new', { n: fresh, count: fresh })}</button></div>;
}
