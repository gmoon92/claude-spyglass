/**
 * components/panels/savings/SavingsBoard.tsx — 줄일 수 있는 사용량을 본문에 크게 연 판(/sessions/<대화>?savings=<원인>, K26)
 *
 * 어느 요청에서 얼마가, 왜, 다음에는 어떻게. 요청마다의 막대가 먼저 서고 원인마다 가장 컸던 것과 줄이는 법이 따른다.
 * 막대나 줄을 누르면 그 요청으로 가고, 닫으면 이 판으로 돌아온다. 이름을 가리는 동안에는 복사와 내보내기를 두지 않는다.
 * 호출 흐름: TalksScreen → <SavingsBoard key={대화}/>.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { SavingCause, SavingCell, SavingItem, SavingPart, TalkSavings } from '@spyglass/types';
import { useLeave } from '../../../app/window/use-return';
import { historyPath } from '../../../features/talk-history/paths';
import { CopyButton } from '../../../features/talks/talk-parts';
import { exportJson } from '../../../lib/export-json';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLate } from '../../../lib/use-late';
import { useLiveRead } from '../../../lib/use-live-read';
import { LoadFailed } from '../../LoadFailed';
import { usedName, type T } from '../../picture/words';
import { aboutName, CAUSE_KEYS, itemWords, overDays, rawName, savingsText, savingsUrl, shareOf, timesName, whenNamer } from './savings-words';
import './savings.css';

/** 처음에 보이는 줄. 나머지는 펼친다. */
const ROWS = 3;
/** 말풍선에 다 담지 않는다. 전부는 [복사]와 그 요청에 있다. */
const TIP_MAX = 300;

export interface SavingsBoardProps { talkId: string; /** 먼저 보일 원인. */ cause: string | null; onClose: () => void }

export function SavingsBoard({ talkId, cause, onClose }: SavingsBoardProps): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const { masked } = usePrivacyAlias();
  const leave = useLeave();
  const { value, waiting, failed, again } = useLiveRead<TalkSavings>(savingsUrl(talkId), talkId);
  const late = useLate(waiting ? talkId : null);
  const box = useRef<HTMLElement>(null);
  const ready = value !== null;
  useEffect(() => {
    if (ready) [...(box.current?.querySelectorAll('section') ?? [])].find((el) => el.dataset.cause === cause)?.scrollIntoView?.({ block: 'start' });
  }, [cause, ready]);
  const some = value !== null && value.parts.length > 0;
  const open = (turnId: string): void => leave(historyPath(talkId, turnId));
  const when = value ? whenNamer(value) : String;
  return (
    <section ref={box} className="savings-board" data-days={(some && overDays(value)) || undefined} aria-label={t('ui:save.title')}>
      <header>
        <div>
          <h1>{some ? t('ui:save.total', { n: usedName(value.weight) }) : t('ui:save.title')}</h1>
          <p className="kit-sub kit-num">{t('ui:save.what')}{some && ` · ${t('ui:save.share', { pct: shareOf(value.weight, value.total) })}`}</p>
        </div>
        <div className="savings-acts">
          {some && !masked && (
            <>
              <CopyButton text={savingsText(t, value)} label={t('ui:main.expand.copy')} tone="plain" />
              <button type="button" className="kit-btn plain" data-tip={t('ui:dev.masked')} onClick={() => exportJson(`savings-${talkId}`, value)}>{t('ui:dev.export')}</button>
            </>
          )}
          <button type="button" className="kit-btn text" onClick={onClose}>{t('ui:now.close')}</button>
        </div>
      </header>
      {waiting && <p role="status">{late ? t('ui:panels.reading') : null}</p>}
      {failed && <LoadFailed onRetry={again} />}
      {value && !some && <p>{t('ui:save.none')}</p>}
      {some && value.cells.length > 0 && <Turns value={value} when={when} onOpen={open} />}
      {some && value.parts.map((part) => <Cause key={part.cause} part={part} total={value.total} when={when} onOpen={open} />)}
    </section>
  );
}

interface Opens { when: (at: number) => string; onOpen: (turnId: string) => void }

/** 요청마다의 사용량. 색은 그 요청에서 실제로 쓰인 몫이라, 긴 출력은 들어온 뒤의 요청에도 조금씩 선다. */
function Turns({ value: { cells, parts, top }, when, onOpen }: { value: TalkSavings } & Opens): ReactElement {
  const { t } = useTranslation();
  const nthName = (c: SavingCell): string => t('ui:save.nth', { n: c.turns > 1 ? `${c.nth}~${c.nth + c.turns - 1}` : c.nth });
  const high = (weight: number): string => `${Math.min(100, (weight / Math.max(top, 1)) * 100).toFixed(1)}%`;
  const [first, last] = [cells[0]!, cells.at(-1)!];
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    const to = e.key === 'ArrowRight' ? 'nextElementSibling' : e.key === 'ArrowLeft' ? 'previousElementSibling' : null;
    const next = to && (document.activeElement?.[to] as HTMLElement | null);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    next.focus();
  };
  return (
    <div className="savings-graph">
      <div className="savings-turns" role="group" aria-label={t('ui:window.usage')} onKeyDown={onKeyDown}>
        {cells.map((c, i) => {
          const cuts = parts.filter((p) => c[p.cause] > 0);
          const rest = c.weight - cuts.reduce((sum, p) => sum + c[p.cause], 0);
          const head = `${nthName(c)}, ${when(c.at)}`;
          const said = [`${t('ui:window.usage')} ${usedName(c.weight)}`, ...cuts.map((p) => `${t(CAUSE_KEYS[p.cause].name)} ${aboutName(t as T, c[p.cause])}`)].join(' · ');
          return (
            <button key={c.turnId} type="button" tabIndex={i === 0 ? 0 : -1} aria-label={`${head}. ${said}`} data-tip-title={head} data-tip={said} onClick={() => onOpen(c.turnId)}>
              {cuts.map((p) => <i key={p.cause} data-cause={p.cause} style={{ height: high(c[p.cause]) }} />)}
              {rest > 0 && <i style={{ height: high(rest) }} />}
            </button>
          );
        })}
      </div>
      <p className="kit-sub kit-small kit-num">
        <span>{nthName(first)} {when(first.at)}</span>
        <span className="savings-key">{parts.map((p) => <span key={p.cause}><i data-cause={p.cause} />{t(CAUSE_KEYS[p.cause].name)}</span>)}</span>
        {cells.length > 1 && <span>{nthName(last)} {when(last.at)}</span>}
      </p>
    </div>
  );
}

function Cause({ part, total, when, onOpen }: { part: SavingPart; total: number } & Opens): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const [all, setAll] = useState(false);
  const { name, why, how, rule } = CAUSE_KEYS[part.cause];
  const left = part.items.length - ROWS;
  return (
    <section className="savings-cause" data-cause={part.cause} aria-label={t(name)}>
      <header>
        <h2><i data-cause={part.cause} />{t(name)}</h2>
        <b className="kit-num">{aboutName(t, part.weight)} <span className="kit-sub kit-small">{shareOf(part.weight, total)}%</span></b>
      </header>
      <p className="kit-sub kit-small kit-num">{t(why)}</p>
      <p className="kit-sub kit-small kit-num">{timesName(t, part.times)} · {rawName(t, part)}</p>
      <ul aria-label={t('ui:save.biggest')}>
        {(all ? part.items : part.items.slice(0, ROWS)).map((item, i) => <li key={`${item.at} ${i}`}><Row cause={part.cause} item={item} when={when} onOpen={onOpen} /></li>)}
      </ul>
      {left > 0 && !all && <button type="button" className="kit-btn text" onClick={() => setAll(true)}>{t('ui:panels.more', { n: left })}</button>}
      {how && rule && (
        <div className="savings-how">
          <span>{t(how)}</span>
          <span data-tip={t(rule)}><CopyButton text={t(rule)} label={t('ui:save.copy-rule')} tone="plain" /></span>
        </div>
      )}
    </section>
  );
}

function Row({ cause, item, when, onOpen }: { cause: SavingCause; item: SavingItem } & Opens): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const { text, code, more } = itemWords(t as T, cause, item);
  const shown = !code ? text : cause === 'reread' ? alias.path(text) : alias.content(text);
  const line = (
    <>
      <span className="kit-sub">{when(item.at)}</span>
      <span>{code ? <code>{shown}</code> : shown}<small>{more}</small></span>
      <b>{aboutName(t as T, item.weight)}</b>
    </>
  );
  const { turnId } = item;
  return turnId === null ? <div className="savings-item">{line}</div>
    : <button type="button" className="savings-item" data-tip={code && !alias.masked ? item.text?.slice(0, TIP_MAX) : undefined} onClick={() => onOpen(turnId)}>{line}</button>;
}
