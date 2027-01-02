/** features/docs/panels/TurnLinks.tsx — 요청의 목록. 다섯까지 보이고 누르면 그 대화의 그 요청이 열린다. */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { historyPath } from '../../talk-history/paths';
import { clockWords, dayWords } from '../again/again-words';
import { cutAt } from '../cut-at';

const SHOWN = 5;

export interface TurnLink { sessionId: string; turnId: string | null; at: number; text: string | null; /** 그 요청에서 실패한 횟수. 한 번이면 적지 않는다. */ times?: number }

/** @param cut 더 있지만 여기까지만 받았다. */
export function TurnLinks({ turns, cut }: { turns: readonly TurnLink[]; cut: boolean }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const [all, setAll] = useState(false);
  const shown = all ? turns.length : cutAt(turns.length, SHOWN);
  return (
    <>
      <ul className="panel-turns">
        {turns.slice(0, shown).map((r) => (
          <li key={`${r.sessionId} ${r.turnId ?? r.at}`}>
            <Link to={historyPath(r.sessionId, r.turnId)}><span>{r.text === null ? t('ui:docs-detail.ask-gone') : hide.input(r.text)}</span><small>{dayWords(r.at)} {clockWords(r.at)}{(r.times ?? 1) > 1 ? ` · ${t('ui:panels.tool-failed', { n: r.times })}` : null}</small></Link>
          </li>
        ))}
      </ul>
      {turns.length > shown ? <button type="button" className="panel-more" onClick={() => setAll(true)}>{t('ui:again.hits-more', { n: turns.length - shown })}</button> : null}
      {cut && turns.length <= shown ? <small>{t('ui:docs-panels.recent-only', { n: turns.length })}</small> : null}
    </>
  );
}
