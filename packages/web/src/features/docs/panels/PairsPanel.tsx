/**
 * features/docs/panels/PairsPanel.tsx — 같은 요청에서 함께 사용된 문서
 *
 * 모든 문서의 짝이다. 문서 하나의 것은 그 문서의 상세(DocFlow)에 있다. 짝을 누르면 함께 사용된 요청이 펴진다.
 * 호출 흐름: components/panels/list → <PairsPanel/> → /api/docs-health/pairs → pairsOf. 펴면 /flow/evidence.
 */
import { useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { DocPairs, PairDoc } from '@spyglass/types';
import { LoadFailed } from '../../../components/LoadFailed';
import { PanelFold } from '../../../components/panels/PanelFold';
import { PanelRead } from '../../../components/panels/PanelRead';
import { useDocsHealth } from '../../../lib/docs-health-api';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLiveRead } from '../../../lib/use-live-read';
import { useLocalDay } from '../../../lib/use-local-day';
import { cutAt } from '../cut-at';
import { docsPath } from '../../../lib/docs-path';
import { keyOf } from '../docs-weave';
import { TurnLinks } from './TurnLinks';
import { pairsOf, type DocPair } from './pairs';

const SHOWN = 6;

export function PairsPanel(): ReactElement {
  const { t } = useTranslation();
  const day = useLocalDay();
  const docs = useDocsHealth({}, 'docs').data?.overview?.docs;
  const ids = useMemo(() => new Map(docs?.map((d) => [keyOf(d), d.id])), [docs]);
  return (
    <PanelRead<DocPairs> path="/api/docs-health/pairs" moves={day} empty={t('ui:panels.with-none')}>
      {({ links }) => {
        const pairs = pairsOf(links);
        return pairs.length > 0 ? <Pairs pairs={pairs} idOf={(d) => ids.get(keyOf(d)) ?? null} /> : null;
      }}
    </PanelRead>
  );
}

function Pairs({ pairs, idOf }: { pairs: DocPair[]; idOf: (d: PairDoc) => number | null }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const [all, setAll] = useState(false);
  const shown = all ? pairs.length : cutAt(pairs.length, SHOWN);
  return (
    <>
      {pairs.slice(0, shown).map((p) => (
        <PanelFold key={p.id} two name={<><b>{hide.path(p.docs[0].name)}</b><b>{hide.path(p.docs[1].name)}</b></>} value={t('ui:panels.times', { n: p.turns })}>
          <p className="panel-links">{p.docs.map((d) => { const id = idOf(d); return id === null ? null : <Link key={keyOf(d)} to={docsPath(id)}>{t('ui:docs-panels.open-doc', { name: hide.path(d.name) })}</Link>; })}</p>
          {p.keys.map((key) => <Turns key={key} of={key} />)}
        </PanelFold>
      ))}
      {pairs.length > shown ? <button type="button" className="panel-do" onClick={() => setAll(true)}>{t('ui:again.hits-more', { n: pairs.length - shown })}</button> : null}
    </>
  );
}

interface Evidence { total: number; turns: { session_id: string; turn_id: string; at: number; excerpt: string | null }[] }

function Turns({ of }: { of: string }): ReactElement | null {
  const { value, failed, again } = useLiveRead<Evidence>(`/api/docs-health/flow/evidence?${new URLSearchParams({ key: of, limit: '100' })}`, undefined, useLocalDay());
  if (failed) return <LoadFailed onRetry={again} />;
  return value && <TurnLinks turns={value.turns.map((r) => ({ sessionId: r.session_id, turnId: r.turn_id, at: r.at, text: r.excerpt }))} cut={value.total > value.turns.length} />;
}
