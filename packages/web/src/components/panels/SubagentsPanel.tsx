/**
 * components/panels/SubagentsPanel.tsx — 서브에이전트 작업(K21): 사용량이 큰데 내 요청만으로는 까닭을 모를 때
 *
 * 맡긴 일마다 사용량, 걸린 시간, 실제로 쓴 모델이다. 많이 쓴 것부터이고, 누르면 맡긴 요청이 열린다.
 * 어느 요청이 맡겼는지 기록에서 확인하지 못한 것은 잇지 않고 아래에 따로 모은다.
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { TalkSubagentRun, TalkSubagents } from '@spyglass/types';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import type { SessionSummaryFacts } from '../../lib/session-summary-api';
import { readView, viewKey } from '../../stores/view-store';
import { usedName } from '../picture/words';
import { modelName } from '../render/model-classify';
import { PanelRead } from './PanelRead';
import { unfoldPanels, useNarrow } from './panels-store';
import { tookName } from './ToolsPanel';
import type { PanelPlace } from './types';

/** 처음에 보이는 줄. 나머지는 펼친다. */
const ROWS = 6;

/** 맡긴 일이 있는 대화에서만 켤 수 있다. 아직 모르면 막지 않는다. */
export const subagentsBlocked = ({ talkId }: PanelPlace): string | null =>
  (talkId && (readView(viewKey('session-summary', talkId))?.value as SessionSummaryFacts | null | undefined)?.hasSubagents === false ? 'ui:panels.sub-none' : null);

export function SubagentsPanel({ place }: { place: PanelPlace }): ReactElement {
  const { t } = useTranslation();
  const id = place.talkId;
  if (!id) return <p className="panel-say">{t('ui:panels.pick')}</p>;
  return (
    <PanelRead<TalkSubagents> key={id} path={`/api/talks/subagents?id=${encodeURIComponent(id)}`} live={id} empty={t('ui:panels.sub-none')}>
      {(value) => (value.runs.length > 0 ? <Runs value={value} place={place} /> : null)}
    </PanelRead>
  );
}

function Runs({ value: { used, of, runs }, place }: { value: TalkSubagents; place: PanelPlace }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const narrow = useNarrow();
  const [all, setAll] = useState(false);
  const known = runs.filter((r) => r.turnId !== null);
  const loose = runs.filter((r) => r.turnId === null);
  const most = Math.max(1, ...runs.map((r) => r.weight));
  const sum = t('ui:panels.sub-used', { n: usedName(used) });
  const shown = all ? known : known.slice(0, ROWS);

  const nameOf = ({ name, type }: TalkSubagentRun): string => (name ? hide.content(name) : type ? hide.path(type) : t('ui:panels.tool-agent'));
  const body = (r: TalkSubagentRun): ReactElement => (
    <>
      <span className="panel-pair"><b>{nameOf(r)}</b>{r.weight > 0 && <span>{usedName(r.weight)}</span>}</span>
      {/* 모델을 부른 기록이 없으면 0 이 아니라 모르는 것이다. */}
      {r.weight > 0 && <span className="meter"><b style={{ width: `${(r.weight / most) * 100}%` }} /></span>}
      <small>{[r.ms && tookName(r.ms), r.model && (r.guessed ? t('ui:panels.sub-guessed', { model: modelName(r.model) }) : modelName(r.model))].filter(Boolean).join(' · ')}</small>
    </>
  );
  return (
    <>
      <p className="tool-say">{t('ui:panels.sub-what')}</p>
      <p className="sub-sum"><b>{sum}</b>{/[、，]$/.test(sum) ? '' : ' '}<span>{t('ui:panels.sub-share', { of: usedName(of), pct: of > 0 ? Math.round((used / of) * 100) : 0 })}</span></p>
      <ul className="tool-rows">
        {shown.map((r) => (
          <li key={r.id}>
            {/* 좁은 창에서는 패널이 연 요청을 덮는다. */}
            <Link to={place.turnPath?.(r.turnId!) ?? ''} aria-current={r.turnId === place.turnId ? 'true' : undefined} onClick={() => { if (narrow) unfoldPanels(false); }}>{body(r)}</Link>
          </li>
        ))}
      </ul>
      {known.length > shown.length && <button type="button" className="panel-do" onClick={() => setAll(true)}>{t('ui:panels.more', { n: known.length - shown.length })}</button>}
      {loose.length > 0 && (
        <section className="sub-loose">
          <p>{t('ui:panels.sub-loose', { n: loose.length })}</p>
          <ul className="tool-rows">{(all ? loose : loose.slice(0, ROWS)).map((r) => <li key={r.id}><div>{body(r)}</div></li>)}</ul>
          {!all && loose.length > ROWS && <button type="button" className="panel-do" onClick={() => setAll(true)}>{t('ui:panels.more', { n: loose.length - ROWS })}</button>}
        </section>
      )}
    </>
  );
}
