/**
 * components/panels/savings/SavingsPanel.tsx — 줄일 수 있는 사용량(K26)의 작은 모습
 *
 * 약 얼마와 이 대화의 몇 %, 원인으로 나눈 막대, 원인마다 한 줄. 줄을 누르면 본문에 그 원인의 자리가 열린다(SavingsBoard).
 * 찾은 것이 없는 대화에는 서지 않는다(savings.css). 켠 패널이 이것 하나뿐이면 빈자리로 두지 않고 없다고 말한다.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { SavingCause, TalkSavings } from '@spyglass/types';
import { sessionPath } from '../../../app/browse-route';
import { useLeave, useStay } from '../../../app/window/use-return';
import { useLiveRead } from '../../../lib/use-live-read';
import { LoadFailed } from '../../LoadFailed';
import { useAwaited } from '../../one-piece';
import { usedName, type T } from '../../picture/words';
import type { PanelPlace } from '../types';
import { aboutName, CAUSE_KEYS, savingsPath, savingsUrl, shareOf } from './savings-words';
import './savings.css';

export function SavingsPanel({ place: { talkId } }: { place: PanelPlace }): ReactElement {
  const { t } = useTranslation();
  return talkId ? <Savings key={talkId} talkId={talkId} /> : <p className="panel-say">{t('ui:panels.pick')}</p>;
}

function Savings({ talkId }: { talkId: string }): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const { value, waiting, failed, again } = useLiveRead<TalkSavings>(savingsUrl(talkId), talkId);
  useAwaited(waiting);
  const { pathname, search } = useLocation();
  const [leave, stay] = [useLeave(), useStay()];
  const inside = pathname === sessionPath(talkId) && new URLSearchParams(search).has('savings');
  const go = (cause: SavingCause): void => (inside ? stay : leave)(savingsPath(talkId, cause));
  if (failed) return <div className="panel-say"><LoadFailed onRetry={again} /></div>;
  if (!value || value.parts.length === 0) return <p className="panel-say savings-none">{value && t('ui:save.none')}</p>;
  return (
    <div className="savings">
      <p><b>{aboutName(t, value.weight)}</b> {t('ui:save.share', { pct: shareOf(value.weight, value.total) })}</p>
      <div className="savings-split" role="img" aria-label={value.parts.map((p) => `${t(CAUSE_KEYS[p.cause].name)} ${shareOf(p.weight, value.total)}%`).join(', ')}>
        {value.parts.map((p) => <i key={p.cause} data-cause={p.cause} style={{ flexGrow: p.weight }} />)}
        <i style={{ flexGrow: Math.max(0, value.total - value.weight) }} />
      </div>
      {value.parts.map((p) => (
        <button key={p.cause} type="button" className="savings-row" onClick={() => go(p.cause)}>
          <i data-cause={p.cause} /><span>{t(CAUSE_KEYS[p.cause].name)}</span><b>{usedName(p.weight)}</b>
        </button>
      ))}
    </div>
  );
}
