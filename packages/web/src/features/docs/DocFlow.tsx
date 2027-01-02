/**
 * features/docs/DocFlow.tsx — 앞뒤로 사용된 문서: 먼저 사용된 것 → 이 문서 → 나중에 사용된 것
 *
 * 기록이 말하는 것은 차례뿐이다. 사이에 다른 문서가 있어도 이어지고, 까닭이나 부른 쪽은 적지 않는다.
 * 물길과 수를 누르면 그 요청들이, 이름을 누르면 그 문서가 열린다. 그림은 줄마다의 단추와 글로도 읽힌다.
 * 수는 서버가 센 것을 그대로 적는다. 여기서 더하거나 다시 세지 않는다.
 * 호출 흐름: DocDetail → <DocFlow/> ← /api/docs-health/pairs?doc= · 요청은 /api/docs-health/flow/evidence.
 */
import { useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocAround, DocNear, DocNearSide } from '@spyglass/types';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useLiveRead, type LiveRead } from '../../lib/use-live-read';
import { useLocalDay } from '../../lib/use-local-day';
import { AskList } from './AskList';
import { flowShape, GUTTER, HEAD, ROW, type FlowSide } from './doc-flow-shape';
import './docs-flow.css';

type Side = 'before' | 'after';
/** 누른 것: 물길 하나의 key, 또는 이름들을 펴는 줄. */
type Open = string | null;

export interface DocFlowProps {
  read: LiveRead<DocAround>;
  /** 이름을 누르면 열 문서. 지금 없는 문서면 null. */
  idOf: (doc: DocNear) => number | null;
  onDoc: (id: number) => void;
}

export function DocFlow({ read: { value, failed, again }, idOf, onDoc }: DocFlowProps): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const [open, setOpen] = useState<Open>(null);

  const head = <h2>{t('ui:docs-flow.title')} <small className="kit-sub">{t('ui:docs-flow.what')}</small></h2>;
  if (failed) return <section className="docs-flow">{head}<p className="kit-sub">{t('ui:unread.head')} <button type="button" className="kit-btn text" onClick={again}>{t('ui:now.down.button')}</button></p></section>;
  if (!value) return <section className="docs-flow">{head}<p className="docs-flow-wait kit-sub" role="status">{t('ui:docs-flow.waiting')}</p></section>;

  const { turns: of, before, after, once, unordered } = value;
  const isDrawn = before.docs.length + after.docs.length > 0;
  if (!isDrawn && once.length + unordered.length === 0) return <section className="docs-flow"><p className="kit-sub">{t('ui:docs-panels.pairs-none-doc')}</p></section>;

  const count = (n: number): string => t('ui:docs-flow.n', { n: n.toLocaleString(), count: n });
  const tipOf = (side: Side, n: number): string => t(side === 'before' ? 'ui:docs-flow.before-tip' : 'ui:docs-flow.after-tip', { of: of.toLocaleString(), n: n.toLocaleString() });
  const toggle = (to: string): void => setOpen(open === to ? null : to);
  const name = (d: DocNear): ReactElement => {
    const id = idOf(d);
    const full = hide.path(d.name);
    return id === null ? <span className="docs-flow-name" data-tip={full} data-tip-cut="">{full}</span> : <button type="button" className="docs-flow-name docs-open" data-tip={full} data-tip-cut="" onClick={() => onDoc(id)}>{full}</button>;
  };
  const restWords = (n: number): string => t('ui:docs-flow.rest', { n: n.toLocaleString(), count: n });
  const sideRows = (side: Side, { docs, rest }: DocNearSide): Row[] => [
    ...docs.map((d): Row => ({ key: d.key, name: name(d), said: hide.path(d.name), turns: d.turns })),
    ...(rest ? [{ key: side, name: <span className="docs-flow-name">{restWords(rest.docs.length)}</span>, said: restWords(rest.docs.length), turns: rest.turns, rest: true }] : []),
  ];
  const rows = { before: sideRows('before', before), after: sideRows('after', after) };
  const shape = flowShape(rows.before.map((r) => r.turns), rows.after.map((r) => r.turns));

  const drawn = (side: Side): ReactNode => rows[side].length === 0 ? null : (
    <div className="docs-flow-side" data-side={side}>
      <h3 className="kit-sub">{t(side === 'before' ? 'ui:docs-flow.before' : 'ui:docs-flow.after')}</h3>
      <ul>
        {rows[side].map((r, i) => {
          const tip = tipOf(side, r.turns);
          return (
            <li key={r.key} data-rest={r.rest} data-on={open === r.key || undefined}>
              {r.name}
              <button type="button" className="docs-flow-n kit-num" data-tip={tip} aria-label={`${r.said}, ${tip}`} aria-expanded={open === r.key} onClick={() => toggle(r.key)}>{count(r.turns)}</button>
              <Ribbon shape={shape[side]} at={i} height={shape.height} rows={rows[side].length} side={side} tip={tip} onPress={() => toggle(r.key)} />
            </li>
          );
        })}
      </ul>
    </div>
  );

  const groups: Record<string, readonly DocNear[]> = { before: before.rest?.docs ?? [], after: after.rest?.docs ?? [], once, unordered };
  const picked = (['before', 'after'] as const).flatMap((side) => value[side].docs.map((d) => ({ side, d }))).find(({ d }) => d.key === open);
  const line = (key: 'once' | 'unordered', text: string): ReactNode => groups[key]!.length === 0 ? null
    : <button type="button" className="docs-flow-line" aria-expanded={open === key} onClick={() => toggle(key)}>{text}</button>;
  return (
    <section className="docs-flow">
      {head}
      {isDrawn ? (
        <div className="docs-flow-map" style={{ '--high': `${shape.height}px` } as CSSProperties}>
          {drawn('before')}
          <p className="docs-flow-mid"><b>{t('ui:docs-flow.this')}</b><span className="kit-sub kit-num">{count(of)}</span></p>
          {drawn('after')}
        </div>
      ) : null}
      <div className="docs-flow-lines">
        {line('once', t('ui:docs-flow.once', { n: once.length.toLocaleString(), names: once.map((d) => hide.path(d.name)).join(', ') }))}
        {line('unordered', t('ui:docs-flow.unordered', { n: unordered.length.toLocaleString() }))}
      </div>
      {picked ? <div className="docs-flow-open"><Requests key={picked.d.key} of={picked.d.key} title={hide.path(picked.d.name)} tip={tipOf(picked.side, picked.d.turns)} /></div> : null}
      {open !== null && groups[open] ? <div className="docs-flow-open"><Names key={open} docs={groups[open]!} name={name} count={count} /></div> : null}
    </section>
  );
}

/** rest 는 그리지 않은 나머지를 모은 줄. said 는 낭독에 쓰는 이름. */
interface Row { key: string; name: ReactNode; said: string; turns: number; rest?: boolean }

/** 누르는 곳과 읽는 글은 곁의 단추에 있다. 그림은 마우스로만 눌린다. */
function Ribbon({ shape, at, height, rows, side, tip, onPress }: { shape: FlowSide; at: number; height: number; rows: number; side: Side; tip: string; onPress: () => void }): ReactElement {
  const slim = shape.slim[at]!;
  return (
    <>
      <svg className="docs-flow-wide" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <path d={shape.wide[at]} transform={side === 'after' ? 'matrix(-1 0 0 1 100 0)' : undefined} data-tip={tip} onClick={onPress} />
      </svg>
      <svg className="docs-flow-slim" viewBox={side === 'before' ? `0 0 ${GUTTER} ${rows * ROW}` : `0 ${-HEAD} ${GUTTER} ${rows * ROW + HEAD}`} aria-hidden="true">
        <path d={slim.d} strokeWidth={slim.width} data-tip={tip} onClick={onPress} />
      </svg>
    </>
  );
}

/** 그림에 없는 것들의 이름과 수. 수를 누르면 그 요청들이다. */
function Names({ docs, name, count }: { docs: readonly DocNear[]; name: (d: DocNear) => ReactElement; count: (n: number) => string }): ReactElement {
  const hide = usePrivacyAlias();
  const [open, setOpen] = useState<Open>(null);
  return (
    <ul className="docs-flow-names">
      {docs.map((d) => (
        <li key={d.key}>
          <div>{name(d)}<button type="button" className="docs-flow-n kit-num" aria-label={`${hide.path(d.name)}, ${count(d.turns)}`} aria-expanded={open === d.key} onClick={() => setOpen(open === d.key ? null : d.key)}>{count(d.turns)}</button></div>
          {open === d.key ? <Requests of={d.key} title={hide.path(d.name)} /> : null}
        </li>
      ))}
    </ul>
  );
}

interface Evidence { total: number; turns: { session_id: string; turn_id: string; at: number; project: string | null; excerpt: string | null }[] }

/** 두 문서를 함께 쓴 내 요청. 서버는 요즘 것 100개까지 준다. */
function Requests({ of, title, tip }: { of: string; title: string; tip?: string }): ReactElement | null {
  const { t } = useTranslation();
  const { value, failed, again } = useLiveRead<Evidence>(`/api/docs-health/flow/evidence?${new URLSearchParams({ key: of, limit: '100' })}`, undefined, useLocalDay());
  if (failed) return <p className="kit-sub">{t('ui:unread.head')} <button type="button" className="kit-btn text" onClick={again}>{t('ui:now.down.button')}</button></p>;
  if (!value) return null;
  const said = [tip, value.total > value.turns.length ? t('ui:docs-panels.recent-only', { n: value.turns.length }) : null].filter(Boolean).join(' · ');
  return <AskList title={title} what={said} rows={value.turns.map((r) => ({ key: `${r.session_id}-${r.turn_id}`, at: r.at, sessionId: r.session_id, turnId: r.turn_id, text: r.excerpt, project: r.project }))} />;
}
