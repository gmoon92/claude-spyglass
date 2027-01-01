/**
 * features/docs/again/AgainRows.tsx — 「또」의 줄들: 이름, 길, 끝의 단추 하나
 *
 * 줄을 누르면 그 「또」가, 길의 한 칸을 누르면 그 「또」의 그날이 열린다.
 * 호출 흐름: DocsHome → <AgainRows/> → <Picture kind="path"/> · again-words.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgainResponse, AgainRow } from '@spyglass/types';
import { Icon } from '../../../components/kit/Icon';
import { Picture } from '../../../components/picture/Picture';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { cellWords, dayOfCell, dayWords, endOf, firstCell, nameWords, rowWords, timesWords, type T } from './again-words';
import { useLineCopy } from './use-line-copy';
import type { AgainActs } from './use-again';

const CELLS = 30;

export interface AgainRowsProps {
  rows: readonly AgainRow[];
  /** 칸 0 의 날과 기록이 시작된 날. */
  range: Pick<AgainResponse, 'from' | 'recorded_from'>;
  acts: AgainActs;
  /** day 가 있으면 그날을 밝힌 채로 연다. */
  onOpen: (row: AgainRow, day?: string) => void;
  /** 「이건 아님」으로 뺀 줄들. 끝에는 [다시 넣기]만 둔다. */
  away?: boolean;
}

/** 오늘이 놓이는 자리. 길의 금과 이름표가 함께 쓴다. */
const todayAt = (ahead: number): React.CSSProperties => ({ '--today': `${CELLS / (CELLS + ahead) * 100}%` } as React.CSSProperties);

/** 길의 첫날과 오늘. 목록에서는 길의 위, 상세에서는 그림의 밑에 선다. */
export function AgainAxis({ ahead, from }: { ahead: number; from: string }): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="again-axis" aria-hidden="true" style={todayAt(ahead)}>
      <div>
        <span>{dayWords(from)}</span>
        <span className="now">{t('ui:again.today')}</span>
        {ahead > 0 ? <span className="later">{t('ui:again.ahead')}</span> : null}
      </div>
    </div>
  );
}

export function AgainRows({ rows, range, acts, onOpen, away = false }: AgainRowsProps): ReactElement | null {
  const { t } = useTranslation();
  const ahead = rows[0]?.ahead;
  if (ahead === undefined) return null;
  return (
    <div className="again-rows" style={todayAt(ahead)}>
      <AgainAxis ahead={ahead} from={range.from} />
      {rows.map((row) => <Row key={row.id} row={row} range={range} acts={acts} onOpen={onOpen} away={away} />)}
    </div>
  );
}

function Row({ row, range, acts, onOpen, away }: { row: AgainRow } & Omit<AgainRowsProps, 'rows'>): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const words = rowWords(t, hide, row);
  const name = nameWords(hide, row, words);
  return (
    <div className="again-row" data-again={row.id}>
      <div className="again-what">
        <Icon name={row.kind === 'said' ? 'again' : 'wall'} tone={row.kind} />
        <div>
          <button type="button" className="again-open" onClick={() => onOpen(row)}>{name}</button>
          {words.raw === null ? null : <code>{words.raw}</code>}
          <span className="kit-sub">{timesWords(t, row)}</span>
        </div>
      </div>
      <div className="again-road"><AgainPicture row={row} name={name} range={range} onDay={(day) => onOpen(row, day)} /></div>
      <div className="again-end">{away
        ? <button type="button" className="kit-btn plain" onClick={() => acts.keep(row)}>{t('ui:again.bring-back')}</button>
        : <RowEnd row={row} acts={acts} onOpen={() => onOpen(row)} />}</div>
    </div>
  );
}

/** 상세의 띠도 이것이다. */
export function AgainPicture({ row, name, range, onDay, cell }: { row: AgainRow; name: string; range: AgainRowsProps['range']; onDay: (day: string) => void; cell?: number | null }): ReactElement {
  const { t } = useTranslation();
  const first = firstCell(range.from, range.recorded_from);
  return (
    <Picture
      kind="path" data={row} label={t('ui:again.picture', { name, days: row.days })}
      pick={cell === undefined ? undefined : cell === null ? null : { kind: 'day', id: cell }}
      note={(item) => <><b>{item.name}</b>{cellWords(t as T, row, Number(item.id), first)}</>}
      onOpen={(item) => { if (Number(item.id) < CELLS) onDay(dayOfCell(range.from, Number(item.id))); }}
    />
  );
}

function RowEnd({ row, acts, onOpen }: { row: AgainRow; acts: AgainActs; onOpen: () => void }): ReactElement | null {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const words = rowWords(t, hide, row);
  const copy = useLineCopy(row, acts);
  const end = endOf(t, row, words);
  switch (end.kind) {
    case 'ask-doc': return (
      <>
        <span>{t('ui:again.word.is-this', { date: dayWords(end.day) })}</span>
        <span className="again-answer">
          <b>{hide.path(end.doc.name)}</b>
          <button type="button" className="kit-btn plain" onClick={() => acts.door(row, end.doc.path, end.day)}>{t('ui:docs-health.judge.verdict.yes')}</button>
          <button type="button" className="kit-btn text" onClick={() => acts.notDoc(row, end.doc.path)}>{t('ui:docs-health.judge.verdict.no')}</button>
        </span>
      </>
    );
    case 'stopped': return <b className="again-stopped"><Icon name="open" tone="brand" />{t('ui:again.word.stopped')}</b>;
    case 'quiet': return <><b>{end.head}</b><span className="kit-sub">{end.what}</span></>;
    case 'copied': return <span className="kit-sub">{t('ui:again.word.copied-not-in')}</span>;
    case 'copy-line': return <SameWide><button type="button" className="kit-btn plain" onClick={() => copy(words.line!)}><Icon name="copy" />{t('ui:again.word.copy-line')}</button></SameWide>;
    case 'request': return <SameWide><button type="button" className="kit-btn plain" onClick={onOpen}>{t('ui:again.word.ask')}</button></SameWide>;
    case 'none': return null;
  }
}

/** 줄마다 따로 선 단추를 같은 너비로 세운다. 보이지 않는 두 이름이 긴 쪽의 너비를 잡는다. */
function SameWide({ children }: { children: ReactElement }): ReactElement {
  const { t } = useTranslation();
  return (
    <span className="again-same">
      {children}
      <i className="kit-btn" data-word={t('ui:again.word.copy-line')} data-icon aria-hidden="true" />
      <i className="kit-btn" data-word={t('ui:again.word.ask')} aria-hidden="true" />
    </span>
  );
}
