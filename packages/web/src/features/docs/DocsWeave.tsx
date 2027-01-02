/**
 * features/docs/DocsWeave.tsx — 문서의 결: 한 줄이 문서 하나, 한 칸이 하루. 진할수록 많이 불렸다
 *
 * 호출 흐름: DocsHome → <DocsWeave/> → /api/picture/docs · /api/docs-health → weaveOf.
 */
import { useMemo, useState, type MouseEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocDays } from '@spyglass/types';
import { Icon } from '../../components/kit/Icon';
import { PanelMenu } from '../../components/panels/PanelMenu';
import { copyTarget, type CopyTargetProps } from '../../lib/copy-target';
import { docPathOf, useDocsHealth } from '../../lib/docs-health-api';
import { PLAIN_FIELD } from '../../lib/plain-field';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useLiveRead } from '../../lib/use-live-read';
import { useLocalDay } from '../../lib/use-local-day';
import { dayOfCell, dayWords, firstCell } from './again/again-words';
import { DocsFold } from './DocsFold';
import { DAYS, keyOf, shade, SHOWN, weaveOf, type WeaveRow } from './docs-weave';

const KINDS = ['all', 'skill', 'agent', 'command'] as const;
type Kind = (typeof KINDS)[number];
const KIND_KEYS: Record<Kind, string> = { all: 'ui:docs-home.kind-all', skill: 'ui:docs-home.kind-skill', agent: 'ui:docs-home.kind-agent', command: 'ui:docs-home.kind-command' };
/** 고른 종류는 앱을 다시 켜도 그대로다. */
const KIND_KEY = 'spyglass:docs-kind';
const keptKind = (): Kind => { try { return KINDS.find((k) => k === localStorage.getItem(KIND_KEY)) ?? 'all'; } catch { return 'all'; } };

/**
 * @param recorded 기록이 시작된 날. 그 앞은 안 불린 날이 아니라 모르는 날이다.
 * @param told 못 읽었다는 말이 위에 이미 있나. 있으면 여기서 또 하지 않는다.
 */
export function DocsWeave({ ahead, recorded, told, onDoc }: { ahead: number; recorded: string | null; told: boolean; onDoc: (id: number, day?: string) => void }): ReactElement | null {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const read = useLiveRead<DocDays>('/api/picture/docs', true, useLocalDay());
  const { data: health } = useDocsHealth({}, 'docs');
  const [word, setWord] = useState('');
  const [kind, setKind] = useState(keptKind);
  const putKind = (k: Kind): void => {
    setKind(k);
    try { localStorage.setItem(KIND_KEY, k); } catch { /* 못 남겨도 지금은 바뀐다 */ }
  };
  const [all, setAll] = useState(false);

  const days = read.value;
  const first = days ? firstCell(days.from, recorded) : 0;
  const weave = useMemo(() => days && weaveOf(days, health, first), [days, health, first]);
  if (read.failed && told) return null;
  if (read.failed) return <section className="docs-weave"><h2>{t('ui:docs-home.title')}</h2><p className="kit-sub">{t('ui:unread.head')} <button type="button" className="kit-btn text" onClick={read.again}>{t('ui:now.down.button')}</button></p></section>;
  if (!weave || !days) return null;

  const wanted = word.trim().toLowerCase();
  const fits = (key: string, name: string): boolean => (kind === 'all' || key.startsWith(`${kind}:`)) && name.toLowerCase().includes(wanted);
  const pick = (rows: readonly WeaveRow[]): WeaveRow[] => rows.filter((r) => fits(r.key, r.name));
  const [fix, rest, once] = [pick(weave.fix), pick(weave.rest), pick(weave.once)];
  const never = (weave.never ?? []).filter((d) => fits(keyOf(d), d.name));
  const shown = all || wanted ? rest : rest.slice(0, Math.max(0, SHOWN - fix.length));
  const none = weave.called === 0 && weave.never?.length === 0;
  const nothing = fix.length + rest.length + once.length + never.length === 0;
  const row = (r: WeaveRow): ReactElement => <Row key={r.key} row={r} from={days.from} first={first} name={hide.path(r.name)} copy={copyTarget({ path: r.path }, hide.masked)} onDoc={onDoc} />;
  return (
    <section className="docs-weave kit-num" style={{ '--today': `${DAYS / (DAYS + ahead) * 100}%` } as React.CSSProperties}>
      <div className="docs-find">
        <h2>{t('ui:docs-home.title')}</h2>
        {none ? null : (
          <>
            <p className="kit-sub kit-small">{t('ui:docs-home.called', { n: weave.called })}{weave.never && weave.never.length > 0 ? ` · ${t('ui:docs-home.never', { n: weave.never.length })}` : ''}</p>
            <label className="kit-field"><Icon name="find" tone="brand" /><input type="search" {...PLAIN_FIELD} value={word} placeholder={t('ui:docs-home.find')} aria-label={t('ui:docs-home.find')} onChange={(e) => setWord(e.target.value)} /></label>
            <PanelMenu
              className="kit-btn plain" align="end" label={t('ui:docs-home.kind')} icon={t(KIND_KEYS[kind])}
              items={KINDS.map((k) => ({ key: k, name: t(KIND_KEYS[k]), one: true, checked: k === kind, pick: () => putKind(k) }))}
            />
          </>
        )}
      </div>
      {none ? <p className="kit-sub">{t('ui:first.docs-none')}</p> : nothing ? <p className="kit-sub">{t('ui:docs-home.find-none')}</p> : null}
      {weave.called === 0 && !none ? <p className="kit-sub">{t('ui:first.docs-with')}</p> : null}
      {fix.map(row)}
      {shown.map(row)}
      {shown.length < rest.length ? <button type="button" className="docs-fold" onClick={() => setAll(true)}>{t('ui:docs-home.more', { n: rest.length - shown.length, count: rest.length - shown.length })}</button> : null}
      {once.length > 0 ? <DocsFold name={t('ui:docs-home.once', { n: once.length })}>{once.map(row)}</DocsFold> : null}
      {never.length > 0 ? (
        <DocsFold name={t('ui:docs-home.unused', { n: never.length })}>
          <div className="docs-names">{never.map((d) => <button type="button" key={keyOf(d)} className="kit-btn text" {...copyTarget({ path: docPathOf(d) }, hide.masked)} onClick={() => onDoc(d.id)}>{hide.path(d.name)}</button>)}</div>
        </DocsFold>
      ) : null}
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

function Row({ row, from, first, name, copy, onDoc }: { row: WeaveRow; from: string; first: number; name: string; copy: CopyTargetProps; onDoc: (id: number, day?: string) => void }): ReactElement {
  const { t } = useTranslation();
  const { id, missed } = row;
  const bad = missed !== null && missed.n > 0;
  const days = t('ui:docs-home.days', { n: row.days, count: row.days });
  return (
    <div className="docs-row" data-fix={bad || undefined} {...copy}>
      {id === null
        ? <span className="docs-gone" data-tip={t('ui:docs-home.gone')}>{name}</span>
        : <button type="button" className="docs-open" onClick={() => onDoc(id)}>{name}</button>}
      <Cells row={row} from={from} first={first} onDay={id === null ? undefined : (day) => onDoc(id, day)} />
      <span className="docs-tail">{bad ? t('ui:docs-home.missed', { of: missed.of, n: missed.n, count: missed.of }) : days}</span>
    </div>
  );
}
