/**
 * components/panels/ReadsPanel.tsx — 이 대화가 읽은 규칙과 스킬(K20)
 *
 * 써야 할 문서를 썼나. 놓친 것, 불린 스킬, 저절로 실린 규칙 파일의 차례로 선다. 놓친 것을 누르면 그 차례로, 스킬을 누르면 「문서」의 그 문서로 간다.
 * 「문서」에 없는 스킬(플러그인의 것, 지운 것)과 규칙 파일은 갈 곳이 없어 글로 둔다.
 * 놓침은 문서 건강이 뒤늦게 가린다. 아직 가리기 전이면 놓친 것이 없다고 하지 않고 그렇다고 적는다(use-turn-misses).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { TalkReads } from '@spyglass/types';
import { sessionTurnPath } from '../../app/browse-route';
import { useTurnMisses, type TurnMisses } from '../../features/session-detail/use-turn-misses';
import { useDocsHealth } from '../../lib/docs-health-api';
import { docsPath } from '../../lib/docs-path';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { PanelRead } from './PanelRead';
import type { PanelPlace } from './types';

type Go = (path: string) => void;

export function ReadsPanel({ place: { talkId }, go }: { place: PanelPlace; go: Go }): ReactElement {
  const { t } = useTranslation();
  const misses = useTurnMisses(talkId);
  if (!talkId) return <p className="panel-say">{t('ui:panels.pick')}</p>;
  return (
    <PanelRead<TalkReads> key={talkId} path={`/api/talks/reads?id=${encodeURIComponent(talkId)}`} live={talkId} empty={t('ui:panels.read-none')}>
      {(value) => (value.rules.length + value.skills.length + (misses?.byTurn.size ?? 0) > 0 ? <Reads value={value} misses={misses} talkId={talkId} go={go} /> : null)}
    </PanelRead>
  );
}

function Reads({ value: { rules, skills }, misses, talkId, go }: { value: TalkReads; misses: TurnMisses | null | undefined; talkId: string; go: Go }): ReactElement {
  const { t } = useTranslation();
  const { masked } = usePrivacyAlias();
  const missed = [...misses?.byTurn ?? []].flatMap(([turn, docs]) => docs.map(({ doc }) => ({ turn, doc })));
  return (
    <>
      {missed.length > 0 && (
        <section className="panel-group">
          <h3>{t('ui:panels.read-missed')}</h3>
          <ul>{missed.map(({ turn, doc }, i) => <li key={`${turn} ${doc} ${i}`} className="panel-pair"><Link to={sessionTurnPath(talkId, turn)}>{doc}</Link><small>{t('ui:panels.read-see')}</small></li>)}</ul>
        </section>
      )}
      {misses?.judgedTo === null && <p className="panel-say">{t('ui:panels.read-waiting')}</p>}
      {skills.length > 0 && <Skills skills={skills} go={go} />}
      {rules.length > 0 && (
        <section className="panel-group">
          <h3>{t('ui:panels.read-rules')}</h3>
          <ul>{rules.map((path) => <li key={path} className="panel-pair"><span data-tip={masked ? undefined : path}>{path.split('/').slice(masked ? -1 : -2).join('/')}</span></li>)}</ul>
        </section>
      )}
    </>
  );
}

/** 명령 문서도 스킬로 불린다. 번호를 아직 모르면 글로 둔다. */
function Skills({ skills, go }: Pick<TalkReads, 'skills'> & { go: Go }): ReactElement {
  const { t } = useTranslation();
  const docs = useDocsHealth({}, 'docs').data?.overview?.docs;
  const idOf = (kind: string, name: string): number | undefined => docs?.find((d) => d.kind === kind && d.name === name)?.id;
  return (
    <section className="panel-group">
      <h3>{t('ui:panels.read-skills')}</h3>
      <ul>
        {skills.map(({ name, calls }) => {
          const id = idOf('skill', name) ?? idOf('command', name);
          return (
            <li key={name} className="panel-pair">
              {id === undefined ? <span>{name}</span> : <button type="button" onClick={() => go(docsPath(id))}>{name}</button>}
              <small>{t('ui:panels.times', { n: calls.toLocaleString() })}</small>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
