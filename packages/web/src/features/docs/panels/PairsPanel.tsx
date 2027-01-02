/**
 * features/docs/panels/PairsPanel.tsx — 같은 요청에서 함께 사용된 문서
 *
 * 문서 하나를 열어 두었으면 그 문서의 짝만 보인다. 짝을 누르면 함께 사용된 요청이 펴진다.
 * 호출 흐름: components/panels/list → <PairsPanel/> → /api/docs-health/pairs → pairsOf. 펴면 /flow/evidence.
 */
import { useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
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
import { openDoc } from './open-doc';
import { TurnLinks } from './TurnLinks';
import { pairsOf, type DocPair } from './pairs';

const SHOWN = 6;

export function PairsPanel(): ReactElement {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const day = useLocalDay();
  const { data: health, status, refresh } = useDocsHealth({}, 'docs');
  const docs = health?.overview?.docs;
  const ids = useMemo(() => new Map(docs?.map((d) => [keyOf(d), d.id])), [docs]);
  const openId = openDoc(pathname);
  const open = openId === null ? undefined : docs?.find((d) => d.id === openId);
  // 연 문서가 무엇인지 알기 전에는 모든 짝을 보이지 않는다.
  if (openId !== null && !open) return status === 'loading' ? <p className="panel-say" role="status" /> : <div className="panel-say">{docs ? t('ui:docs-panels.pairs-none-doc') : <LoadFailed onRetry={refresh} />}</div>;
  return (
    <PanelRead<DocPairs> path="/api/docs-health/pairs" moves={day} empty={t(open ? 'ui:docs-panels.pairs-none-doc' : 'ui:panels.with-none')}>
      {({ links }) => {
        const pairs = pairsOf(links, open && keyOf(open));
        return pairs.length > 0 ? <Pairs key={openId} pairs={pairs} idOf={(d) => ids.get(keyOf(d)) ?? null} /> : null;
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
