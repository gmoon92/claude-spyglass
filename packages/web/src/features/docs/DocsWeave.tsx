/**
 * features/docs/DocsWeave.tsx — 문서의 결: 한 줄이 문서 하나, 한 칸이 하루. 진할수록 많이 불렸다
 *
 * 처음에는 고칠 것이 먼저고 나머지는 접는다. 찾거나 거르거나 정렬을 바꾸면 접지 않고 고른 차례 그대로다.
 * 한 번 선 차례는 새 값이 와도 그대로 두고 줄 안의 글만 바꾼다. 다시 열거나 사람이 고르면 새로 세운다.
 * 호출 흐름: DocsHome → useWeave(/api/picture/docs · /api/docs-health → weaveOf) → <DocsWeave/> → docs-sift.
 */
import { useMemo, useRef, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocDays } from '@spyglass/types';
import { Icon } from '../../components/kit/Icon';
import { PanelMenu } from '../../components/panels/PanelMenu';
import { useRowsSlide } from '../../hooks/use-settling';
import { copyTarget, type CopyTargetProps } from '../../lib/copy-target';
import { useDocsHealth } from '../../lib/docs-health-api';
import { PLAIN_FIELD } from '../../lib/plain-field';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useScreen } from '../../lib/screen-visible';
import { useLate } from '../../lib/use-late';
import { useLiveRead } from '../../lib/use-live-read';
import { useLocalDay } from '../../lib/use-local-day';
import { dayOfCell, dayWords, firstCell } from './again/again-words';
import { cutAt } from './cut-at';
import { DocsFold } from './DocsFold';
import { firstLook, FOLDS, keepSift, keptSift, KINDS, lateFold, ORDERS, SHOWS, sorted, type Kind, type Order, type Show, type Sift } from './docs-sift';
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
  /** 어느 쪽인지 안다(세는 중이면 지난 목록으로). 못 읽었으면 불린 문서만 있어 거르지 않는다. */
  judged: boolean;
  /** 지금 기록으로 세는 중이다. */
  counting: boolean;
  failed: boolean;
  again: () => void;
}

/** @param recorded 기록이 시작된 날. 그 앞은 안 불린 날이 아니라 모르는 날이다. */
export function useWeave(recorded: string | null): WeaveRead {
  const read = useLiveRead<DocDays>('/api/picture/docs', true, useLocalDay());
  const { data, early, status, refresh } = useDocsHealth({}, 'docs');
  const days = read.value;
  const first = days ? firstCell(days.from, recorded) : 0;
  const counting = status === 'loading';
  const waiting = counting && early === undefined;
  const health = data ?? early ?? null;
  const rows = useMemo(() => (days && !waiting ? weaveOf(days, health, first) : null), [days, waiting, health, first]);
  return { days, first, rows, judged: Boolean(health?.overview?.uses), counting, failed: read.failed, again: () => { read.again(); refresh(); } };
}

/** @param told 못 읽었다는 말이 위에 이미 있나. 있으면 여기서 또 하지 않는다. */
export function DocsWeave({ weave, ahead, told, onDoc }: { weave: WeaveRead; ahead: number; told: boolean; onDoc: (id: number, day?: string) => void }): ReactElement | null {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const { days, first, judged, counting, failed, again } = weave;
  const { visit } = useScreen();
  const [word, setWord] = useState('');
  const [kept, setKept] = useState(keptSift);
  const [all, setAll] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const place = useRef<HTMLElement>(null);
  // key 에는 이름이 들어 있어 가리기를 켜도 남는다. 처음 본 차례의 번호로 부르고, 줄의 차례가 바뀌어도 그대로 둔다.
  const slides = useRef(new Map<string, number>()).current;
  const slideOf = (key: string): number => {
    if (!slides.has(key)) slides.set(key, slides.size);
    return slides.get(key)!;
  };
  useRowsSlide(place, `${kept.kind} ${kept.show}`);
  const [base, setBase] = useState<{ of: string; rows: readonly WeaveRow[] } | null>(null);
  // 지난 목록도 없이 세는 중이면 불린 문서만 안다. 어느 쪽인지로 걸러 두었거나 불린 것이 없으면 보일 줄이 아직 없다.
  const blind = counting && !judged;
  const rows = blind && (kept.show !== 'all' || weave.rows?.length === 0) ? null : weave.rows;
  const late = useLate(days && !rows ? 'docs' : null);
  const opened = `${visit}|${days?.from}`;
  const laid = base?.of === opened ? base.rows : rows;
  if (laid && laid !== base?.rows) setBase({ of: opened, rows: laid });

  if (failed && told) return null;
  if (failed) return <section className="docs-weave"><h2>{t('ui:docs-home.title')}</h2><p className="kit-sub">{t('ui:unread.head')} <button type="button" className="kit-btn text" onClick={again}>{t('ui:now.down.button')}</button></p></section>;
  if (!days) return null;
  if (!rows || !laid) return <section className="docs-weave"><div className="docs-find"><h2>{t('ui:docs-home.title')}</h2></div><p className="kit-sub" role="status">{late ? t('ui:docs-home.filling') : null}</p></section>;

  const sift: Sift = judged || blind ? kept : { ...kept, show: 'all', order: 'recent' };
  const put = (to: Partial<Sift>): void => { const next = { ...kept, ...to }; setKept(next); keepSift(next); setAll(false); setBase(null); };
  const find = (to: string): void => { setWord(to); setAll(false); setBase(null); };
  const wanted = word.trim();
  const fits = (r: WeaveRow): boolean => (sift.kind === 'all' || r.key.startsWith(`${sift.kind}:`)) && r.name.toLowerCase().includes(wanted.toLowerCase());
  const shows = (r: WeaveRow): boolean => sift.show === 'all' || r.state === sift.show;
  const pool = rows.filter(fits);
  const now = new Map(rows.map((r) => [r.key, r]));
  const stood = new Set(laid.map((r) => r.key));
  const added = pool.filter((r) => !stood.has(r.key));
  const count = (show: Show): number => (show === 'all' ? pool.length : pool.filter((r) => r.state === show).length);
  const chosen = [sift.show !== 'all' && t(SHOW_KEYS[sift.show]), sift.order !== 'recent' && t(ORDER_KEYS[sift.order])].filter(Boolean);
  const plain = chosen.length === 0 && !wanted;
  const look = firstLook(plain ? laid.filter(fits) : []);
  const fresh = (r: WeaveRow): WeaveRow => now.get(r.key) ?? r;
  // 새 값에서 쪽이 바뀐 줄은 처음 선 자리에 두지 않고 늦게 온 줄과 함께 옮긴다.
  const loose = plain ? [...added, ...FOLDS.flatMap((f) => look[f].map(fresh).filter((r) => lateFold(r) !== f))] : [];
  const fold = (f: (typeof FOLDS)[number]): WeaveRow[] => [...look[f].filter((r) => lateFold(fresh(r)) === f), ...loose.filter((r) => lateFold(r) === f)];
  const before = plain ? look.rest : sorted(laid.filter((r) => fits(r) && shows(r) && shows(fresh(r))), sift.order);
  const standing = new Set(before.map((r) => r.key));
  const after = plain ? loose.filter((r) => lateFold(r) === 'rest') : sorted(pool.filter((r) => shows(r) && !standing.has(r.key)), sift.order);
  const cut = plain ? Math.max(0, SHOWN - look.fix.length) : cutAt(before.length || after.length, PAGE);
  // 이어 붙일 [더 보기]가 없으면 늦게 온 것은 접은 줄의 아래에 선다. 접은 줄이 밀리지 않는다.
  const apart = plain && before.length <= cut;
  const list = apart ? before : [...before, ...after];
  const found = plain ? pool.length : list.length;
  const shown = all ? list : list.slice(0, cut);

  /** 접은 줄의 이름. 고칠 것으로 위에 선 것이 있으면 그 수도 적는다. 더하면 거르기에 적힌 수다. */
  const foldName = (f: (typeof FOLDS)[number], n: number): string => {
    if (f === 'once') return t('ui:docs-home.once', { n });
    const up = pool.filter((r) => r.state === f).length - n;
    return t(up > 0 ? 'ui:docs-home.fold-up' : 'ui:docs-home.fold', { name: t(SHOW_KEYS[f]), n, up });
  };
  const row = (was: WeaveRow): ReactElement => {
    const r = now.get(was.key) ?? was;
    return <Row key={r.key} slides={slideOf(r.key)} row={r} tall={(was.missed?.n ?? 0) > 0 && stood.has(r.key)} from={days.from} first={first} most={sift.order === 'most'} name={hide.path(r.name)} renamed={r.renamed === null ? null : hide.path(r.renamed)} copy={copyTarget({ path: r.path }, hide.masked)} onDoc={onDoc} />;
  };
  const why = [wanted && t('ui:docs-home.why-word', { word: wanted }), sift.kind !== 'all' && t(KIND_KEYS[sift.kind]), sift.show !== 'all' && t(SHOW_KEYS[sift.show])].filter(Boolean).join(' · ');
  return (
    <section className="docs-weave kit-num" ref={place} style={{ '--today': `${DAYS / (DAYS + ahead) * 100}%` } as React.CSSProperties}>
      <div className="docs-find">
        <h2>{t('ui:docs-home.title')}</h2>
        {rows.length === 0 ? null : (
          <>
            <p className="kit-sub kit-small" role={blind ? 'status' : undefined}>{blind ? t('ui:docs-home.filling') : plain ? t('ui:docs-home.total', { n: found, count: found }) : t('ui:docs-home.some', { n: found, of: rows.length, count: rows.length })}</p>
            <label className="kit-field"><Icon name="find" tone="brand" /><input type="search" {...PLAIN_FIELD} value={word} placeholder={t('ui:docs-home.find')} aria-label={t('ui:docs-home.find')} onChange={(e) => find(e.target.value)} /></label>
            <PanelMenu
              className="kit-btn plain" align="end" label={t('ui:docs-home.kind')} icon={t(KIND_KEYS[sift.kind])}
              items={KINDS.map((k) => ({ key: k, name: t(KIND_KEYS[k]), one: true, checked: k === sift.kind, pick: () => put({ kind: k }) }))}
            />
            {judged || blind ? (
              <span className="docs-sift">
                <PanelMenu
                  className={`kit-btn plain${chosen.length > 0 ? ' docs-chosen' : ''}`} align="end" button={menu} label={t('ui:docs-home.sift')} icon={chosen.join(' · ') || t('ui:docs-home.sift')}
                  items={[
                    ...SHOWS.filter((s) => s !== 'unsure' || s === sift.show || count(s) > 0).map((s) => ({ key: s, name: t(SHOW_KEYS[s]), group: t('ui:docs-home.show'), count: blind ? undefined : count(s), blocked: blind && s !== 'all', one: true, stay: true, checked: s === sift.show, pick: () => put({ show: s }) })),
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
          <button type="button" className="kit-btn plain" onClick={() => { find(''); put({ kind: 'all', show: 'all', order: 'recent' }); }}>{t('ui:docs-home.show-every')}</button>
        </div>
      ) : null}
      {plain && found > 0 && !laid.some((r) => r.state === 'used') ? <p className="kit-sub">{t('ui:first.docs-with')}</p> : null}
      {look.fix.map(row)}
      {shown.map(row)}
      {shown.length < list.length ? <button type="button" className="docs-fold" onClick={() => setAll(true)}>{t('ui:docs-home.more', { n: list.length - shown.length, count: list.length - shown.length })}</button> : null}
      {FOLDS.map((f) => { const of = fold(f); return of.length === 0 ? null : <DocsFold key={f} name={foldName(f, of.length)}>{of.map(row)}</DocsFold>; })}
      {apart && after.length > 0 ? <DocsFold name={t('ui:docs-home.more', { n: after.length, count: after.length })}>{after.map(row)}</DocsFold> : null}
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

/** @param tall 고칠 것으로 선 줄. 늦게 안 것은 줄의 높이를 바꾸지 않고 줄 끝에만 적는다. */
function Row({ slides, row, tall, from, first, most, name, renamed, copy, onDoc }: { slides: number; row: WeaveRow; tall: boolean; from: string; first: number; most: boolean; name: string; renamed: string | null; copy: CopyTargetProps; onDoc: (id: number, day?: string) => void }): ReactElement {
  const { t } = useTranslation();
  const { id, missed } = row;
  return (
    <div className="docs-row" data-slides={slides} data-fix={tall || undefined} {...copy}>
      {id === null
        ? <span className={row.state === 'gone' ? 'docs-gone' : undefined} data-tip={row.state === 'gone' ? t('ui:docs-home.gone') : undefined}>{name}</span>
        : <button type="button" className="docs-open" onClick={() => onDoc(id)}>{name}</button>}
      <Cells row={tall ? row : { ...row, missedCells: null }} from={from} first={first} onDay={id === null ? undefined : (day) => onDoc(id, day)} />
      <span className="docs-tail" data-bad={(missed !== null && missed.n > 0) || undefined}><Tail row={row} most={most} renamed={renamed} /></span>
    </div>
  );
}
