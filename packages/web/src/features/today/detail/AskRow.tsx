/** features/today/detail/AskRow.tsx — 요청 하나(바쁜 날에는 대화 하나). 펴면 글 전체와 비싼 까닭이 나온다. */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { AskWhy, DayAsk } from '@spyglass/types';
import { clockName, momentName, quoted, usedName } from '../../../components/picture/words';
import { modelChipLabel } from '../../../components/render/model-classify';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLiveRead } from '../../../lib/use-live-read';
import { callKind } from '../../usage/call-text';

/** 이만큼 쌓인 채로 시작했을 때만 새 대화를 권한다. */
const FULL_START = 300_000;
/** 이보다 많이 나눠 일했으면 무엇을 했는지 말한다. */
const MANY_CALLS = 10;
const COPIED_MS = 1600;

export interface AskRowProps {
  row: DayAsk;
  color: string;
  share: string;
  /** 이 시각과 다른 날의 것에는 날도 적는다. */
  end: number;
  /** 한 대화의 요청만 보는 중. 줄마다 그 이름을 되풀이하지 않는다. */
  isOneTalk: boolean;
  open: boolean;
  lit: boolean;
  onLit: (id: string | null) => void;
  onToggle: () => void;
  onRead: (row: DayAsk) => void;
}

/** 방울과 줄이 같은 것을 가리키는 이름. 대화로 묶인 줄은 대화의 id 다. */
export const rowId = (row: DayAsk): string => row.requestId ?? row.sessionId;

export function AskRow({ row, color, share, end, isOneTalk, open, lit, onLit, onToggle, onRead }: AskRowProps): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const el = useRef<HTMLDivElement>(null);
  // 방울을 눌러 편 줄은 화면 밖에 있을 수 있다.
  useEffect(() => { if (open) el.current?.scrollIntoView?.({ block: 'nearest' }); }, [open]);
  const talk = alias.session(row.alias_no, row.name) || t('ui:talks.file.no-ask');
  const ask = row.ask === null ? null : alias.input(row.ask);
  const sameDay = new Date(row.at).toDateString() === new Date(end).toDateString();
  const facts = [
    row.model && modelChipLabel(row.model, ''),
    row.requestId === null ? null : (sameDay ? clockName : momentName)(row.at),
    ask === null ? (row.requestId === null || row.worker ? null : t('ui:today.auto')) : isOneTalk || talk === ask ? null : talk,
  ].filter(Boolean).join(' · ');
  return (
    <div className="detail-ask" ref={el} data-lit={lit || undefined} onPointerEnter={() => onLit(rowId(row))} onPointerLeave={() => onLit(null)}>
      <button type="button" aria-expanded={open} onClick={onToggle}>
        <i style={{ background: color }} />
        <span><b>{ask === null ? talk : quoted(ask)}</b><small>{facts}</small></span>
        <em>{share}</em>
      </button>
      {open && row.requestId !== null && (
        <div className="detail-more">
          <Why row={row} id={row.requestId} />
          <div>
            {row.ask !== null && !alias.masked && <Copy text={row.ask} />}
            <button type="button" className="detail-text" onClick={() => onRead(row)}>{t('ui:today.see-talk')}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** 까닭은 둘뿐이다: 많이 쌓인 채로 시작했나, 많이 나눠 일했나. 둘 다 아니면 말하지 않는다. */
function Why({ row, id }: { row: DayAsk; id: string }): ReactElement | null {
  const { t } = useTranslation();
  const { value } = useLiveRead<AskWhy>(`/api/picture/ask?${new URLSearchParams({ id })}`);
  if (!value) return null;
  const did = value.did.map(({ tool, count }) => `${callKind(tool, t)} ${count.toLocaleString()}`).join(', ');
  const full = value.start_tokens !== null && value.start_tokens > FULL_START
    ? t('ui:today.why-full', { tokens: usedName(value.start_tokens), percent: Math.round(row.rereadShare * 100) }) : null;
  const many = row.calls > MANY_CALLS && did ? t('ui:today.why-many', { n: row.calls.toLocaleString(), did }) : null;
  return full || many ? <p>{[full, many].filter(Boolean).join(' ')}</p> : null;
}

function Copy({ text }: { text: string }): ReactElement {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return undefined;
    const id = setTimeout(() => setDone(false), COPIED_MS);
    return () => clearTimeout(id);
  }, [done]);
  return (
    <button type="button" className="detail-plain" onClick={() => void navigator.clipboard.writeText(text).then(() => setDone(true), () => undefined)}>
      <span role="status">{t(done ? 'ui:now.copied' : 'ui:today.copy-ask')}</span>
    </button>
  );
}
