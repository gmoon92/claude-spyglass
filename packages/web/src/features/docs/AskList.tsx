/** features/docs/AskList.tsx — 내 요청의 목록. 여덟 줄까지 보이고 누르면 그 대화로 간다. 쓰는 곳: DocDetail, DocFlow */
import { useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { historyPath } from '../../app/window/pages';
import { useLeave } from '../../app/window/use-return';
import { copyTarget } from '../../lib/copy-target';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { clockWords, dayWords } from './again/again-words';
import { cutAt } from './cut-at';

const SHOWN = 8;

export interface Line { key: string; at: number; sessionId: string; turnId: string | null; text: string | null; project: string | null; aliasNo?: number | null; mark?: [number, number]; tag?: string }

/** what 은 제목 밑의 한 줄. */
export function AskList({ title, what, rows }: { title: string; what?: string; rows: readonly Line[] }): ReactElement {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const shown = all ? rows.length : cutAt(rows.length, SHOWN);
  return (
    <section>
      <h2>{title}</h2>
      {what ? <p className="kit-sub kit-small">{what}</p> : null}
      {rows.slice(0, shown).map((r) => <AskLine key={r.key} line={r} />)}
      {rows.length > shown ? <button type="button" className="kit-btn text" onClick={() => setAll(true)}>{t('ui:again.hits-more', { n: rows.length - shown })}</button> : null}
    </section>
  );
}

function AskLine({ line }: { line: Line }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const leave = useLeave();
  const { at, sessionId, turnId, text, project, aliasNo, mark, tag } = line;
  const words: ReactNode = text === null ? <span className="kit-sub">{t('ui:docs-detail.ask-gone')}</span>
    : mark && !hide.masked ? <>{text.slice(0, mark[0])}<mark>{text.slice(mark[0], mark[0] + mark[1])}</mark>{text.slice(mark[0] + mark[1])}</> : hide.input(text);
  return (
    <article className="again-hit" {...copyTarget({ id: turnId }, hide.masked)}>
      <span className="kit-sub kit-num">{dayWords(at)}<br />{clockWords(at)}</span>
      <div>
        <p className="again-text">{words}</p>
        <p className="kit-sub kit-small">{[tag, project === null ? null : hide.project(aliasNo, project)].filter(Boolean).join(' · ')}</p>
      </div>
      {turnId === null ? null : <button type="button" className="kit-btn text" onClick={() => leave(historyPath(sessionId, turnId))}>{t('ui:again.hit-open')}</button>}
    </article>
  );
}
