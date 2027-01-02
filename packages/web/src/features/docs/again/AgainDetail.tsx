/**
 * features/docs/again/AgainDetail.tsx — 「또」 하나: 언제 어떻게 또 나왔나, 문서에 무엇을 적어 두나
 *
 * 왼쪽은 나온 때마다의 원문이고 누르면 그 차례가 열린다. 오른쪽은 넣을 줄이나 부탁할 글 전체와 [복사]다.
 * 앱은 모델을 부르지 않는다 — 글을 만들어 줄 뿐이다.
 * 호출 흐름: DocsScreen → <AgainDetail/> → /api/again/one · /api/again/docs.
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgainDocChoice, AgainHit, AgainOne, AgainRow } from '@spyglass/types';
import { historyPath } from '../../../app/window/pages';
import { useLeave } from '../../../app/window/use-return';
import { Icon } from '../../../components/kit/Icon';
import { copyTarget } from '../../../lib/copy-target';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLiveRead } from '../../../lib/use-live-read';
import { cutAt } from '../cut-at';
import { AgainAxis, AgainPicture } from './AgainRows';
import { clockWords, dayOfCell, dayWords, endOf, nameWords, requestText, rowWords, timesWords } from './again-words';
import { docPlaces } from './doc-places';
import { useAgainOne, type AgainActs, type AgainFeed } from './use-again';
import { useLineCopy } from './use-line-copy';

const HITS = 7;
const DOCS = 12;

export interface AgainDetailProps {
  id: string;
  /** 밝힐 날. */
  day: string | null;
  feed: AgainFeed;
  acts: AgainActs;
  onDay: (day: string) => void;
  onClose: () => void;
}

export function AgainDetail({ id, day, feed, acts, onDay, onClose }: AgainDetailProps): ReactElement | null {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const { value } = feed;
  const one = useAgainOne(id);
  const row = value?.rows.find((r) => r.id === id) ?? value?.away.find((r) => r.id === id) ?? null;
  const shut = <button type="button" className="kit-btn text" onClick={onClose}>{t('ui:again.close')}</button>;
  if (!value) return feed.failed ? <header className="docs-head"><h1>{t('ui:unread.head')}</h1>{shut}</header> : null;
  if (!row) return <header className="docs-head"><h1>{t('ui:again.gone')}</h1>{shut}</header>;

  const words = rowWords(t, hide, row);
  const end = endOf(t, row, words);
  const out = value.away.includes(row);
  const cell = day === null ? null : Array.from({ length: 30 }, (_, i) => i).find((i) => dayOfCell(value.from, i) === day) ?? null;
  return (
    <>
      <header className="docs-head"><h1>{nameWords(hide, row, words)}</h1>{shut}</header>
      <p className="kit-sub kit-num">
        {words.raw === null ? null : <><code>{words.raw}</code> · </>}
        {[timesWords(t, row), end.kind === 'quiet' ? `${end.head} · ${end.what}` : end.kind === 'stopped' ? t('ui:again.word.stopped') : ''].filter(Boolean).join(' · ')}
      </p>
      <div className="again-band"><AgainPicture row={row} name={words.name} range={value} onDay={onDay} cell={cell} /></div>
      <AgainAxis ahead={row.ahead} from={value.from} />
      <div className="docs-cols">
        <Hits row={row} one={one.value} cell={cell} failed={one.failed} retry={one.again} />
        <div className="again-side">
          {out
            ? <button type="button" className="kit-btn main" onClick={() => acts.keep(row)}>{t('ui:again.bring-back')}</button>
            : <Paper row={row} one={one.value} line={words.line} acts={acts} onGone={onClose} />}
          {words.means === null ? null : <section><h2>{t('ui:again.what-it-means')}</h2><p>{words.means}</p></section>}
          {words.todo === null ? null : <section><h2>{t('ui:again.what-to-do')}</h2><p>{words.todo}</p></section>}
          {one.value && one.value.kinds.length > 1 ? (
            <section>
              <h2>{t('ui:again.same-as')}</h2>
              <ul className="again-kinds kit-num">{one.value.kinds.map((k, i) => <li key={i}><code>{k.text === null ? t('ui:again.nameless') : hide.content(k.text)}</code><span className="kit-sub">{k.times}</span></li>)}</ul>
            </section>
          ) : null}
        </div>
      </div>
    </>
  );
}

function Hits({ row, one, cell, failed, retry }: { row: AgainRow; one: AgainOne | null; cell: number | null; failed: boolean; retry: () => void }): ReactElement {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const hits = one?.hits ?? [];
  // 고른 날이 접힌 뒤쪽에 있으면 그날의 것이 보여야 한다.
  const some = hits.filter((h, i) => i < HITS || h.cell === cell);
  const shown = all || cutAt(hits.length, some.length) === hits.length ? hits : some;
  const kept = new Set(hits.map((h) => h.cell));
  const list = useRef<HTMLElement>(null);
  const ready = one !== null;
  // 날을 고른 때와 목록이 처음 온 때만 옮긴다. 새로 읽을 때마다 옮기면 읽던 자리를 잃는다.
  useEffect(() => { if (ready && cell !== null) list.current?.querySelector('[data-on]')?.scrollIntoView?.({ block: 'nearest' }); }, [ready, cell]);
  return (
    <section ref={list}>
      <h2>{t(row.kind === 'said' ? 'ui:again.hits-said' : 'ui:again.hits-stuck')}</h2>
      {failed ? <p className="kit-sub">{t('ui:unread.head')} <button type="button" className="kit-btn text" onClick={retry}>{t('ui:now.down.button')}</button></p> : null}
      {shown.map((h) => <Hit key={`${h.at}-${h.sessionId}`} hit={h} said={row.kind === 'said'} on={h.cell === cell} />)}
      {shown.length < hits.length ? <button type="button" className="kit-btn text" onClick={() => setAll(true)}>{t('ui:again.hits-more', { n: hits.length - shown.length })}</button> : null}
      {one && row.hits.some((n, i) => n > 0 && !kept.has(i)) && hits.length < 100 ? <p className="kit-sub kit-small">{t('ui:again.hits-old')}</p> : null}
    </section>
  );
}

/** 내 말은 그대로, 막힌 것은 어느 대화였는지와 그다음에 됐는지를 보인다. 원문과 명령은 펴면 나온다. */
function Hit({ hit, said, on }: { hit: AgainHit; said: boolean; on: boolean }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const leave = useLeave();
  const { at, text, did, next } = hit;
  const after = next === null ? t('ui:again.next-none') : t(next.failed ? 'ui:again.next-bad' : 'ui:again.next-ok');
  return (
    <article className="again-hit" data-on={on || undefined} {...copyTarget({ id: hit.turnId }, hide.masked)}>
      <span className="kit-sub kit-num">{dayWords(at)}<br />{clockWords(at)}</span>
      <div>
        {said ? <p className="again-text">{text === null ? t('ui:again.nameless') : hide.content(text)}</p> : (
          <>
            <p className="again-talk">{hide.session(hit.alias_no, hit.name) || t('ui:talks.file.no-ask')}</p>
            <details>
              <summary className="kit-sub"><Icon name="go" />{after}</summary>
              <pre>{text === null ? t('ui:again.nameless') : hide.content(text)}</pre>
              {did === null ? null : <><p className="kit-sub kit-small">{t('ui:again.hit-did')}</p><pre>{hide.content(did)}</pre></>}
              {next?.did ? <><p className="kit-sub kit-small">{t('ui:again.hit-next')}</p><pre>{hide.content(next.did)}</pre></> : null}
            </details>
          </>
        )}
      </div>
      <button type="button" className="kit-btn text" onClick={() => leave(historyPath(hit.sessionId, hit.turnId))}>{t('ui:again.hit-open')}</button>
    </article>
  );
}

/** `--include` 같은 짧은 코드 낱말은 가운데에서 줄이 바뀌지 않는다. */
const lineWords = (line: string): ReactNode[] =>
  line.split(/(`[^`\n]{1,40}`)/).map((part, i) => (i % 2 === 1 ? <span key={i} className="again-code">{part}</span> : part));

/** 넣을 줄이나 부탁할 글, 그것이 들어간 문서. */
function Paper({ row, one, line, acts, onGone }: { row: AgainRow; one: AgainOne | null; line: string | null; acts: AgainActs; onGone: () => void }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const copy = useLineCopy(row, acts);
  const [picking, setPicking] = useState(false);
  const text = line ?? (one?.ask ? requestText(t, hide, one, one.ask) : null);
  const asks = line === null && row.kind === 'stuck';
  const blocked = hide.masked && row.kind === 'said';
  return (
    <section className="kit-card again-paper">
      <h2>{t(asks ? 'ui:again.word.ask' : 'ui:again.line-title')}</h2>
      {asks && text !== null ? <p className="kit-sub kit-small">{t('ui:again.ask.check')}</p> : null}
      {text !== null ? <pre>{line === null ? text : lineWords(line)}</pre> : blocked ? <p className="kit-sub">{t('ui:again.masked-copy')}</p> : one === null ? null : <p className="kit-sub">{t('ui:again.request-gone')}</p>}
      {asks ? null : <p className="kit-sub kit-small">{t('ui:again.line-what')}</p>}
      <div className="again-acts">
        {text === null ? null : <button type="button" className="kit-btn main" onClick={() => copy(text, asks)}><Icon name="copy" />{t('ui:html.update-modal.copy')}</button>}
        {row.door_at ? null : <button type="button" className="kit-btn plain" aria-expanded={picking} onClick={() => setPicking(!picking)}>{t('ui:again.word.added')}</button>}
      </div>
      {asks && text !== null ? <p className="kit-sub kit-small">{t('ui:again.ask.not-rule-hint')}</p> : null}
      <Where row={row} acts={acts} />
      {picking && !row.door_at ? <PickDoc row={row} acts={acts} onDone={() => setPicking(false)} /> : null}
      <button type="button" className="kit-btn text again-not" onClick={() => { acts.drop(row); onGone(); }}>{t('ui:again.word.not-this')}</button>
    </section>
  );
}

/** 금이 섰으면 어디에 언제, 아직이면 무엇을 기다리나. */
function Where({ row, acts }: { row: AgainRow; acts: AgainActs }): ReactNode {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const { door_at: door, maybe, copied } = row;
  if (maybe) {
    return (
      <p className="again-where">
        <span>{t('ui:again.word.is-this', { date: dayWords(maybe.day) })}</span><b>{hide.path(maybe.doc.name)}</b>
        <button type="button" className="kit-btn plain" onClick={() => acts.door(row, maybe.doc.path, maybe.day)}>{t('ui:docs-health.judge.verdict.yes')}</button>
        <button type="button" className="kit-btn text" onClick={() => acts.notDoc(row, maybe.doc.path)}>{t('ui:docs-health.judge.verdict.no')}</button>
      </p>
    );
  }
  if (door) {
    const date = dayWords(door.day);
    const what = !door.exact ? t('ui:again.word.noticed', { date })
      : door.how === 'copied' ? t('ui:again.door-copied', { date }) : door.how === 'confirmed' ? t('ui:again.door-confirmed', { date }) : t('ui:again.door-picked', { date });
    return (
      <p className="again-where">
        <Icon name="done" tone="brand" /><b>{hide.path(door.doc.name)}</b><span className="kit-sub">{what}</span>
        <button type="button" className="kit-btn text" onClick={() => acts.undoDoor(row)}>{t('ui:docs-health.judge.undo')}</button>
      </p>
    );
  }
  return copied ? <p className="kit-sub">{t('ui:again.word.copied-not-in')}</p> : null;
}

function PickDoc({ row, acts, onDone }: { row: AgainRow; acts: AgainActs; onDone: () => void }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const read = useLiveRead<AgainDocChoice[]>(`/api/again/docs?${new URLSearchParams({ id: row.id })}`);
  const today = new Date().toLocaleDateString('en-CA');
  const [day, setDay] = useState(today);
  const [all, setAll] = useState(false);
  const docs = read.value ?? [];
  const shown = all ? docs.length : cutAt(docs.length, DOCS);
  const places = docPlaces(docs);
  return (
    <div className="again-pick">
      <h3>{t('ui:again.pick-doc')}</h3>
      <label className="kit-sub kit-small">{t('ui:again.pick-day')} <input type="date" max={today} value={day} onChange={(e) => setDay(e.target.value || today)} /></label>
      {read.failed ? <p className="kit-sub">{t('ui:unread.head')}</p> : read.value && docs.length === 0 ? <p className="kit-sub">{t('ui:again.pick-none')}</p> : null}
      {docs.slice(0, shown).map((d, i) => (
        <button type="button" key={d.path} data-tip={hide.path(d.path)} onClick={() => { acts.door(row, d.path, day); onDone(); }}>
          <span><b>{hide.path(d.name)}</b>{places[i] && !hide.masked ? <small className="kit-sub kit-small">{places[i]}</small> : null}</span><span className="kit-sub kit-small">{t('ui:again.pick-changed', { date: dayWords(d.changed) })}</span>
        </button>
      ))}
      {docs.length > shown ? <button type="button" className="kit-btn text" onClick={() => setAll(true)}>{t('ui:again.hits-more', { n: docs.length - shown })}</button> : null}
    </div>
  );
}
