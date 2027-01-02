/**
 * features/docs/DocsWeave.tsx — 문서의 결: 한 줄이 문서 하나, 한 칸이 하루. 진할수록 많이 불렸다
 *
 * 처음에는 고칠 것이 먼저고 나머지는 접는다. 찾거나 거르거나 정렬을 바꾸면 접지 않고 고른 차례 그대로다.
 * 호출 흐름: DocsHome → useWeave(/api/picture/docs · /api/docs-health → weaveOf) → <DocsWeave/> → docs-sift.
 */
import { useMemo, useRef, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocDays } from '@spyglass/types';
import { Icon } from '../../components/kit/Icon';
import { PanelMenu } from '../../components/panels/PanelMenu';
import { copyTarget, type CopyTargetProps } from '../../lib/copy-target';
import { useDocsHealth } from '../../lib/docs-health-api';
import { PLAIN_FIELD } from '../../lib/plain-field';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useLate } from '../../lib/use-late';
import { useLiveRead } from '../../lib/use-live-read';
import { useLocalDay } from '../../lib/use-local-day';
import { dayOfCell, dayWords, firstCell } from './again/again-words';
import { cutAt } from './cut-at';
import { DocsFold } from './DocsFold';
import { firstLook, FOLDS, keepSift, keptSift, KINDS, ORDERS, SHOWS, sorted, type Kind, type Order, type Show, type Sift } from './docs-sift';
import { DAYS, shade, SHOWN, weaveOf, type WeaveRow } from './docs-weave';

const KIND_KEYS: Record<Kind, string> = { all: 'ui:docs-home.kind-all', skill: 'ui:docs-home.kind-skill', agent: 'ui:docs-home.kind-agent', command: 'ui:docs-home.kind-command' };
const SHOW_KEYS: Record<Show, string> = { all: 'ui:docs-home.show-all', used: 'ui:docs-home.show-used', unused: 'ui:docs-home.show-unused', unsure: 'ui:docs-home.show-unsure', gone: 'ui:docs-home.show-gone' };
const ORDER_KEYS: Record<Order, string> = { recent: 'ui:docs-home.order-recent', most: 'ui:docs-home.order-most', name: 'ui:docs-home.order-name' };
/** 거르거나 세웠을 때 [더 보기] 앞까지 보이는 줄. */
const PAGE = 60;

export interface WeaveRead {
  days: DocDays | null;
  /** 기록이 시작된 칸. */
  first: number;
  /** 어느 쪽인지 아직 세는 중이면 null. */
  rows: WeaveRow[] | null;
  /** 어느 쪽인지 안다. 못 읽었으면 불린 문서만 있어 거르지 않는다. */
  judged: boolean;
  failed: boolean;
  again: () => void;
}

/** @param recorded 기록이 시작된 날. 그 앞은 안 불린 날이 아니라 모르는 날이다. */
export function useWeave(recorded: string | null): WeaveRead {
  const read = useLiveRead<DocDays>('/api/picture/docs', true, useLocalDay());
  const { data: health, status, refresh } = useDocsHealth({}, 'docs');
  const days = read.value;
  const first = days ? firstCell(days.from, recorded) : 0;
  const waiting = status === 'loading';
  const rows = useMemo(() => (days && !waiting ? weaveOf(days, health, first) : null), [days, waiting, health, first]);
  return { days, first, rows, judged: Boolean(health?.overview?.uses), failed: read.failed, again: () => { read.again(); refresh(); } };
}

/** @param told 못 읽었다는 말이 위에 이미 있나. 있으면 여기서 또 하지 않는다. */
export function DocsWeave({ weave, ahead, told, onDoc }: { weave: WeaveRead; ahead: number; told: boolean; onDoc: (id: number, day?: string) => void }): ReactElement | null {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const { days, first, rows, judged, failed, again } = weave;
  const [word, setWord] = useState('');
  const [kept, setKept] = useState(keptSift);
  const [all, setAll] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const late = useLate(days && !rows ? 'docs' : null);

  if (failed && told) return null;
  if (failed) return <section className="docs-weave"><h2>{t('ui:docs-home.title')}</h2><p className="kit-sub">{t('ui:unread.head')} <button type="button" className="kit-btn text" onClick={again}>{t('ui:now.down.button')}</button></p></section>;
  if (!days) return null;
  if (!rows) return <section className="docs-weave"><div className="docs-find"><h2>{t('ui:docs-home.title')}</h2></div><p className="kit-sub" role="status">{late ? t('ui:docs-home.filling') : null}</p></section>;

  const sift: Sift = judged ? kept : { ...kept, show: 'all', order: 'recent' };
  const put = (to: Partial<Sift>): void => { const next = { ...kept, ...to }; setKept(next); keepSift(next); setAll(false); };
  const wanted = word.trim();
  const pool = rows.filter((r) => (sift.kind === 'all' || r.key.startsWith(`${sift.kind}:`)) && r.name.toLowerCase().includes(wanted.toLowerCase()));
  const count = (show: Show): number => (show === 'all' ? pool.length : pool.filter((r) => r.state === show).length);
  const chosen = [sift.show !== 'all' && t(SHOW_KEYS[sift.show]), sift.order !== 'recent' && t(ORDER_KEYS[sift.order])].filter(Boolean);
  const plain = chosen.length === 0 && !wanted;
  const look = firstLook(plain ? pool : []);
  const list = plain ? look.rest : sorted(pool.filter((r) => sift.show === 'all' || r.state === sift.show), sift.order);
  const found = plain ? pool.length : list.length;
  const shown = all ? list : list.slice(0, plain ? Math.max(0, SHOWN - look.fix.length) : cutAt(list.length, PAGE));

  /** 접은 줄의 이름. 고칠 것으로 위에 선 것이 있으면 그 수도 적는다. 더하면 거르기에 적힌 수다. */
  const foldName = (fold: (typeof FOLDS)[number]): string => {
    const n = look[fold].length;
    if (fold === 'once') return t('ui:docs-home.once', { n });
    const up = look.fix.filter((r) => r.state === fold).length;
    return t(up > 0 ? 'ui:docs-home.fold-up' : 'ui:docs-home.fold', { name: t(SHOW_KEYS[fold]), n, up });
  };
  const row = (r: WeaveRow): ReactElement => <Row key={r.key} row={r} from={days.from} first={first} most={sift.order === 'most'} name={hide.path(r.name)} renamed={r.renamed === null ? null : hide.path(r.renamed)} copy={copyTarget({ path: r.path }, hide.masked)} onDoc={onDoc} />;
  const why = [wanted && t('ui:docs-home.why-word', { word: wanted }), sift.kind !== 'all' && t(KIND_KEYS[sift.kind]), sift.show !== 'all' && t(SHOW_KEYS[sift.show])].filter(Boolean).join(' · ');
  return (
    <section className="docs-weave kit-num" style={{ '--today': `${DAYS / (DAYS + ahead) * 100}%` } as React.CSSProperties}>
      <div className="docs-find">
        <h2>{t('ui:docs-home.title')}</h2>
        {rows.length === 0 ? null : (
          <>
            <p className="kit-sub kit-small">{plain ? t('ui:docs-home.total', { n: found, count: found }) : t('ui:docs-home.some', { n: found, of: rows.length, count: rows.length })}</p>
            <label className="kit-field"><Icon name="find" tone="brand" /><input type="search" {...PLAIN_FIELD} value={word} placeholder={t('ui:docs-home.find')} aria-label={t('ui:docs-home.find')} onChange={(e) => { setWord(e.target.value); setAll(false); }} /></label>
            <PanelMenu
              className="kit-btn plain" align="end" label={t('ui:docs-home.kind')} icon={t(KIND_KEYS[sift.kind])}
              items={KINDS.map((k) => ({ key: k, name: t(KIND_KEYS[k]), one: true, checked: k === sift.kind, pick: () => put({ kind: k }) }))}
            />
            {judged ? (
              <span className="docs-sift">
                <PanelMenu
                  className={`kit-btn plain${chosen.length > 0 ? ' docs-chosen' : ''}`} align="end" button={menu} label={t('ui:docs-home.sift')} icon={chosen.join(' · ') || t('ui:docs-home.sift')}
                  items={[
                    ...SHOWS.filter((s) => s !== 'unsure' || s === sift.show || count(s) > 0).map((s) => ({ key: s, name: t(SHOW_KEYS[s]), group: t('ui:docs-home.show'), count: count(s), one: true, stay: true, checked: s === sift.show, pick: () => put({ show: s }) })),
                    ...ORDERS.map((o) => ({ key: o, name: t(ORDER_KEYS[o]), group: t('ui:docs-home.order'), one: true, stay: true, checked: o === sift.order, pick: () => put({ order: o }) })),
                  ]}
                />
                {chosen.length > 0 ? <button type="button" className="kit-btn text" onClick={() => { put({ show: 'all', order: 'recent' }); menu.current?.focus(); }}>{t('ui:docs-home.reset')}</button> : null}
              </span>
            ) : null}
          </>
        )}
      </div>
      {rows.length === 0 ? <p className="kit-sub">{t('ui:first.docs-none')}</p> : found === 0 ? (
        <div className="docs-empty">
          <p>{t('ui:docs-home.find-none')}</p>
          <p className="kit-sub kit-small">{why}</p>
          <button type="button" className="kit-btn plain" onClick={() => { setWord(''); put({ kind: 'all', show: 'all', order: 'recent' }); }}>{t('ui:docs-home.show-every')}</button>
        </div>
      ) : null}
      {plain && found > 0 && !rows.some((r) => r.state === 'used') ? <p className="kit-sub">{t('ui:first.docs-with')}</p> : null}
      {look.fix.map(row)}
      {shown.map(row)}
      {shown.length < list.length ? <button type="button" className="docs-fold" onClick={() => setAll(true)}>{t('ui:docs-home.more', { n: list.length - shown.length, count: list.length - shown.length })}</button> : null}
      {FOLDS.map((f) => (look[f].length === 0 ? null
        : <DocsFold key={f} name={foldName(f)}>{look[f].map(row)}</DocsFold>))}
    </section>
  );
}

/** 하루가 한 칸. 안 불린 때가 있으면 불린 수는 위로, 안 불린 수는 아래로 선다. 칸을 누르면 그날이다. */
export function Cells({ row: { cells, missedCells }, from, first, on, onDay }: { row: Pick<WeaveRow, 'cells' | 'missedCells'>; from: string; first: number; on?: string | null; onDay?: (day: string) => void }): ReactElement {
  const { t } = useTranslation();
  const [most, worst] = [Math.max(1, ...cells.map((n) => n ?? 0)), Math.max(1, ...(missedCells ?? []))];
  const tip = (n: number | null, i: number): string => {
    const missed = missedCells?.[i] ?? 0;
    return [
      dayWords(dayOfCell(from, i)),
      i < first || n === null ? t('ui:again.cell-unknown') : n === 0 ? (missed > 0 ? '' : t('ui:docs-home.cell-none')) : t('ui:docs-home.cell', { n, count: n }),
      missed > 0 ? t('ui:docs-home.cell-missed', { n: missed, count: missed }) : '',
    ].filter(Boolean).join(' · ');
  };
  const press = (e: MouseEvent<HTMLElement>): void => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-cell]')?.dataset.cell;
    if (cell !== undefined) onDay?.(dayOfCell(from, Number(cell)));
  };
  return (
    <span className="docs-cells" aria-hidden="true" data-two={missedCells ? '' : undefined} onClick={onDay && press}>
      {cells.map((n, i) => (
        <i key={i} data-cell={i} data-shade={shade(n)} data-on={on === dayOfCell(from, i) || undefined} data-tip={tip(n, i)}>
          {missedCells ? <><u style={{ height: `${(n ?? 0) / most * 100}%` }} /><s style={{ height: `${missedCells[i]! / worst * 100}%` }} /></> : null}
        </i>
      ))}
    </span>
  );
}

/** 줄 끝의 말. 많은 순으로 세웠으면 그 수를 적는다. */
function Tail({ row: { state, calls, days, last, missed }, most, renamed }: { row: WeaveRow; most: boolean; renamed: string | null }): ReactNode {
  const { t } = useTranslation();
  const bad = missed !== null && missed.n > 0;
  const when = last === null ? t('ui:docs-home.no-record') : t('ui:docs-home.last', { date: dayWords(last) });
  if (state === 'gone') return renamed === null ? t('ui:docs-home.tail-gone', { n: calls, count: calls }) : t('ui:docs-home.tail-renamed', { n: calls, count: calls, name: renamed });
  if (bad && most) return <>{t('ui:docs-home.cell', { n: calls, count: calls })}<br />{t('ui:docs-home.cell-missed', { n: missed.n, count: missed.n })}</>;
  if (bad) return t('ui:docs-home.missed', { of: missed.of, n: missed.n, count: missed.of });
  if (state === 'unsure') return t('ui:docs-home.tail-unsure');
  if (state === 'unused' || days === 0) return when;
  return most ? t('ui:panels.times', { n: calls }) : t('ui:docs-home.days', { n: days, count: days });
}

function Row({ row, from, first, most, name, renamed, copy, onDoc }: { row: WeaveRow; from: string; first: number; most: boolean; name: string; renamed: string | null; copy: CopyTargetProps; onDoc: (id: number, day?: string) => void }): ReactElement {
  const { t } = useTranslation();
  const { id, missed } = row;
  return (
    <div className="docs-row" data-fix={(missed !== null && missed.n > 0) || undefined} {...copy}>
      {id === null
        ? <span className="docs-gone" data-tip={row.state === 'gone' ? t('ui:docs-home.gone') : undefined}>{name}</span>
        : <button type="button" className="docs-open" onClick={() => onDoc(id)}>{name}</button>}
      <Cells row={row} from={from} first={first} onDay={id === null ? undefined : (day) => onDoc(id, day)} />
      <span className="docs-tail"><Tail row={row} most={most} renamed={renamed} /></span>
    </div>
  );
}
