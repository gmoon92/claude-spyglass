/**
 * features/today/detail/AskList.tsx — 사용량 차례의 요청. 내 대화의 것이 먼저이고 다른 Claude 가 맡은 것은 한 묶음으로 접는다
 *
 * 큰 것 대부분이 다른 Claude 의 일인 날이 있어, 섞으면 내 요청이 보이지 않는다.
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { AskSum, DayAsk } from '@spyglass/types';
import { AskRow, rowId } from './AskRow';
import { shareName } from './spans';

const FIRST = 8;
const MOST = 60;
const WORKERS = 12;

export interface AskListProps {
  /** 줄 하나가 요청인가 대화인가. */
  by: 'ask' | 'talk';
  rows: DayAsk[];
  /** 200개 밖의 것까지 센 수. 좁혀 보는 중이면 보이는 것만 센다. */
  mine: AskSum;
  workers: AskSum;
  /** 몫을 재는 전체. */
  whole: number;
  end: number;
  isOneTalk: boolean;
  colorOf: (sessionId: string) => string;
  /** 지금 편 줄. */
  opened: string | null;
  onOpen: (id: string | null) => void;
  lit: string | null;
  onLit: (id: string | null) => void;
  onRead: (row: DayAsk) => void;
}

export function AskList({ by, rows, mine, workers, whole, end, isOneTalk, colorOf, opened, onOpen, lit, onLit, onRead }: AskListProps): ReactElement {
  const { t } = useTranslation();
  const [more, setMore] = useState(false);
  const [unfolded, setUnfolded] = useState(false);
  const own = rows.filter((r) => !r.worker);
  const others = rows.filter((r) => r.worker);
  const isOpened = (r: DayAsk): boolean => rowId(r) === opened;
  // 방울을 눌러 편 줄은 잘린 뒤에 있어도 보인다.
  const cut = (all: DayAsk[], max: number): DayAsk[] => all.filter((r, i) => i < max || isOpened(r));
  const shown = cut(own, more ? MOST : FIRST);
  const next = Math.min(MOST, own.length) - shown.length;
  const left = { count: mine.count - shown.length, weight: mine.weight - shown.reduce((n, r) => n + r.weight, 0) };
  const isWide = unfolded || others.some(isOpened);
  const line = (r: DayAsk): ReactElement => (
    <AskRow
      key={rowId(r)} row={r} color={colorOf(r.sessionId)} share={shareName(r.weight, whole)} end={end} isOneTalk={isOneTalk}
      open={isOpened(r)} lit={lit === rowId(r)} onLit={onLit} onRead={onRead}
      onToggle={() => onOpen(isOpened(r) ? null : rowId(r))}
    />
  );
  return (
    <>
      <h2>{t(by === 'ask' ? 'ui:today.list-asks' : 'ui:today.list-talks')} <small>{shareName(mine.weight, whole)}</small></h2>
      {shown.length > 0 ? shown.map(line) : <p className="detail-none">{t('ui:today.list-none')}</p>}
      {next > 0 && !more && <button type="button" className="detail-text" onClick={() => setMore(true)}>{t('ui:today.list-more', { n: next })}</button>}
      {by === 'ask' && (more || next <= 0) && left.count > 0 && (
        <p className="detail-none">{t('ui:today.list-left', { shown: shown.length, n: left.count.toLocaleString(), count: left.count, percent: shareName(left.weight, whole) })}</p>
      )}
      {workers.weight > 0 && (
        <>
          <button type="button" className="detail-group" aria-expanded={isWide} onClick={() => { setUnfolded(!isWide); if (isWide) onOpen(null); }}>
            <b>{t('ui:today.list-workers')}</b><em>{shareName(workers.weight, whole)}</em>
          </button>
          {isWide && cut(others, WORKERS).map(line)}
        </>
      )}
    </>
  );
}
