/**
 * features/docs/DocDetail.tsx — 문서 하나: 불려야 할 때 불리나, 설명을 어떻게 고치나
 *
 * 왼쪽은 지금 설명과 대어 보기, 고치기 앞뒤, 파일의 자리. 오른쪽은 안 불린 때(없으면 불린 때)의 내 말이다.
 * 대어 보기는 낱말이 든 지난 내 말을 찾을 뿐이다. 그 낱말을 넣으면 불린다고 말하지 않고, 파일도 고치지 않는다.
 * 호출 흐름: DocsScreen → <DocDetail/> → /api/docs-health/docs/:id/asks · /api/picture/docs · /api/docs-health · /api/find.
 */
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocAsk, DocAsks, DocDays, FindResponse } from '@spyglass/types';
import { historyPath } from '../../app/window/pages';
import { useLeave } from '../../app/window/use-return';
import { Icon } from '../../components/kit/Icon';
import { copyTarget } from '../../lib/copy-target';
import { distinctRules, docPathOf, docRowsById, useDocsHealth, type DocHealthRow, type DocsHealth } from '../../lib/docs-health-api';
import { useOldDocName } from '../../lib/docs-health-cases-api';
import { PLAIN_FIELD } from '../../lib/plain-field';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useLiveRead } from '../../lib/use-live-read';
import { useLocalDay } from '../../lib/use-local-day';
import { clockWords, dayOfCell, dayWords, firstCell } from './again/again-words';
import { cutAt } from './cut-at';
import { docRequest } from './doc-request';
import { DocRuns } from './DocRuns';
import { Cells } from './DocsWeave';
import { changedNear, keyOf, sidesOf, weaveOf, type WeaveRow } from './docs-weave';

const SHOWN = 8;
const FOUND_MAX = 200;
const TYPING_MS = 250;
const LONG_UNUSED = 90;
const NEAR = 3;

export interface DocDetailProps {
  id: number;
  /** 고른 날(YYYY-MM-DD). */
  day: string | null;
  recorded: string | null;
  notify: (text: string) => void;
  onDay: (day: string | null) => void;
  /** 옛 번호로 열었을 때 지금 번호로 옮긴다. */
  onMoved: (id: number) => void;
  onClose: () => void;
}

export function DocDetail({ id, day, recorded, notify, onDay, onMoved, onClose }: DocDetailProps): ReactElement | null {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const { data: health, status } = useDocsHealth({}, 'docs');
  const days = useLiveRead<DocDays>('/api/picture/docs', true, useLocalDay()).value;
  const docs = health?.overview?.docs;
  const doc = docs && docRowsById(docs).get(id);
  const old = useOldDocName(docs && !doc ? id : null);
  const moved = old ? docs?.find((d) => keyOf(d) === keyOf(old))?.id : undefined;
  useEffect(() => { if (moved !== undefined) onMoved(moved); }, [moved]);
  const asks = useLiveRead<DocAsks>(doc ? `/api/docs-health/docs/${doc.id}/asks` : null, true, useLocalDay());
  const [word, setWord] = useState('');

  const first = days ? firstCell(days.from, recorded) : 0;
  const row = useMemo(() => {
    if (!days || !doc) return null;
    return weaveOf(days, health, first).find((r) => r.key === keyOf(doc) && r.days > 0) ?? null;
  }, [days, health, doc, first]);

  const shut = <button type="button" className="kit-btn text" onClick={onClose}>{t('ui:again.close')}</button>;
  if (!doc) {
    const waiting = status === 'loading' || (docs !== undefined && old !== null);
    return waiting ? null : <header className="docs-head"><h1>{t(docs ? 'ui:docs-home.gone' : 'ui:unread.head')}</h1>{shut}</header>;
  }
  const missed = row?.missed ?? null;
  const unsure = doc.rule?.compacted_turns ?? 0;
  const uncounted = doc.auto_invocable === false ? t('ui:docs-detail.by-hand')
    : doc.rule?.broad ? t('ui:docs-detail.broad-rule')
      : doc.rule === null ? t(health?.rules_unread ? 'ui:docs-detail.rules-unread' : 'ui:docs-detail.no-rule') : null;
  return (
    <>
      <header className="docs-head"><h1>{hide.path(doc.name)}</h1>{shut}</header>
      <div className="docs-sum kit-sub kit-num">
        <p>{[
          row ? t('ui:docs-home.days', { n: row.days, count: row.days }) : doc.unused_days !== null && doc.unused_days >= LONG_UNUSED ? t('ui:docs-detail.unused', { n: doc.unused_days }) : t('ui:docs-home.cell-none'),
          missed && missed.n > 0 ? t('ui:docs-home.missed', { of: missed.of, n: missed.n, count: missed.of }) : missed ? t(unsure > 0 ? 'ui:docs-detail.none-found' : 'ui:docs-detail.all-called') : uncounted,
        ].filter(Boolean).join(' · ')}</p>
        {missed && health ? <Counted of={health.rule_summary} unsure={unsure} /> : null}
      </div>
      {row && days ? <div className="docs-row docs-band" data-fix={row.missedCells ? '' : undefined}><Cells row={row} from={days.from} first={first} on={day} onDay={(d) => onDay(d === day ? null : d)} /></div> : null}
      {doc.kind === 'agent' ? <DocRuns key={doc.id} id={doc.id} /> : null}
      <div className="docs-cols">
        <div className="again-side">
          <Describe asks={asks.value} path={docPathOf(doc)} word={word} onWord={setWord} notify={notify} />
          {row && days ? <Edited row={row} days={days} /> : null}
          <About doc={doc} health={health} notify={notify} />
        </div>
        {word.trim() !== '' && days
          ? <Found word={word.trim()} from={days.from} missed={asks.value?.missed ?? []} />
          : <Asks asks={asks.value} failed={asks.failed} retry={asks.again} day={day} onAll={() => onDay(null)} />}
      </div>
    </>
  );
}

/** 사용된 때와 사용되지 않은 때를 무엇으로 셌나. 0회인 것은 적지 않되 내 요청은 늘 적는다. */
function Counted({ of, unsure }: { of: DocsHealth['rule_summary']; unsure: number }): ReactElement {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const name = t('ui:docs-detail.counted');
  return (
    <>
      <button type="button" className="kit-btn text" aria-label={name} data-tip={name} aria-expanded={open} onClick={() => setOpen(!open)}>?</button>
      {open ? (
        <ul className="kit-small">
          <li>{t('ui:docs-detail.counted-mine', { n: of.human_turns.toLocaleString() })}</li>
          {of.instructed_turns > 0 ? <li>{t('ui:docs-detail.counted-sent', { n: of.instructed_turns.toLocaleString() })}</li> : null}
          {of.unknown_turns > 0 ? <li>{t('ui:docs-detail.counted-unknown', { n: of.unknown_turns.toLocaleString() })}</li> : null}
          {unsure > 0 ? <li>{t('ui:docs-detail.counted-compacted', { n: unsure.toLocaleString() })}</li> : null}
        </ul>
      ) : null}
    </>
  );
}

const copyText = (text: string, done: () => void, failed: () => void): void => { navigator.clipboard.writeText(text).then(done, failed); };

/** 지금 설명, 낱말을 넣어 대어 보기, 고쳐 달라고 할 글. */
function Describe({ asks, path, word, onWord, notify }: { asks: DocAsks | null; path: string | null; word: string; onWord: (word: string) => void; notify: (text: string) => void }): ReactElement | null {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  if (!asks) return null;
  const { description, words, missed } = asks;
  const added = word.trim();
  const fresh = added !== '' && !(description ?? '').toLowerCase().includes(added.toLowerCase());
  const copy = (text: string): void => copyText(text, () => notify(t('ui:docs-view.copied')), () => notify(t('ui:docs-view.copy-failed')));
  const request = missed.length > 0 ? docRequest(t, hide, { path, asks }) : null;
  return (
    <>
      <section>
        <h2>{t('ui:docs-detail.desc')}</h2>
        <p className="docs-desc">{description === null ? <span className="kit-sub">{t('ui:docs-detail.desc-none')}</span> : hide.content(description)}{fresh ? <> <mark>{added}</mark></> : null}</p>
      </section>
      <section>
        <h2>{t('ui:docs-detail.try')}</h2>
        <p className="kit-sub kit-small">{t('ui:docs-detail.try-what')}</p>
        <label className="kit-field"><Icon name="find" tone="brand" /><input type="search" {...PLAIN_FIELD} value={word} aria-label={t('ui:docs-detail.try')} placeholder={words[0] ?? t('ui:docs-detail.try-word')} onChange={(e) => onWord(e.target.value)} /></label>
        {words.length > 0 ? (
          <p className="docs-words"><span className="kit-sub kit-small">{t('ui:docs-detail.words')}</span>{words.map((w) => <button type="button" key={w} className="kit-btn plain" aria-pressed={w === added} onClick={() => onWord(w === added ? '' : w)}>{hide.input(w)}</button>)}</p>
        ) : null}
        {fresh && !hide.masked ? <button type="button" className="kit-btn plain" onClick={() => copy([description, added].filter(Boolean).join(' '))}><Icon name="copy" />{t('ui:docs-detail.copy-desc')}</button> : null}
      </section>
      {request === null ? null : (
        <section className="kit-card again-paper">
          <h2>{t('ui:again.word.ask')}</h2>
          <p className="kit-sub kit-small">{t('ui:again.ask.check')}</p>
          <pre>{request}</pre>
          <div className="again-acts"><button type="button" className="kit-btn main" onClick={() => copy(request)}><Icon name="copy" />{t('ui:html.update-modal.copy')}</button></div>
        </section>
      )}
    </>
  );
}

function Edited({ row, days }: { row: WeaveRow; days: DocDays }): ReactElement | null {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const sides = sidesOf(row);
  if (!sides) return null;
  const { cell, of, before, after, state } = sides;
  const near = changedNear(days, row.key, cell);
  const most = Math.max(1, before, after);
  const side = (label: string, n: number): ReactElement => (
    <div><span className="kit-sub kit-small">{label}</span><b>{t(of === 'missed' ? 'ui:docs-home.cell-missed' : 'ui:docs-home.cell', { n, count: n })}</b><i style={{ width: `${n / most * 100}%` }} data-of={of} /></div>
  );
  return (
    <section className="kit-num">
      <h2>{t('ui:docs-detail.edited', { date: dayWords(dayOfCell(days.from, cell)) })}</h2>
      {state === 'ready' ? <div className="docs-sides">{side(t('ui:docs-detail.before'), before)}{side(t('ui:docs-detail.after'), after)}</div>
        : <p className="kit-sub">{state === 'soon' ? t('ui:docs-detail.soon', { date: dayWords(dayOfCell(days.from, cell + 8)) }) : t('ui:docs-detail.few')}</p>}
      {near.length > 0 ? <p className="kit-sub kit-small">{t('ui:docs-detail.near', { names: near.slice(0, NEAR).map((n) => hide.path(n)).join(', ') })}{near.length > NEAR ? ` ${t('ui:docs-detail.near-more', { n: near.length - NEAR })}` : ''}</p> : null}
    </section>
  );
}

/** 파일이 어디 있고 어느 규칙으로 세나. */
function About({ doc, health, notify }: { doc: DocHealthRow; health: DocsHealth | null; notify: (text: string) => void }): ReactElement | null {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const path = docPathOf(doc);
  const rules = distinctRules((health?.rules ?? []).filter((r) => r.kind === doc.kind && r.doc === doc.name));
  const onlyCopies = doc.locations.length > 0 && doc.locations.every((l) => l.work_copy);
  return (
    <section>
      <h2>{t('ui:docs-detail.about')}</h2>
      {path === null ? null : (
        <p className="docs-path"><code>{hide.path(path)}</code>
          {hide.masked ? null : <button type="button" className="kit-btn text" onClick={() => copyText(path, () => notify(t('ui:docs-view.copied')), () => notify(t('ui:docs-view.copy-failed')))}><Icon name="copy" />{t('ui:html.update-modal.copy')}</button>}
        </p>
      )}
      {(doc.content_variants ?? 1) > 1 ? <p className="kit-sub kit-small">{t('ui:docs-detail.variants', { n: doc.content_variants })}</p> : null}
      {onlyCopies ? <p className="kit-sub kit-small">{t('ui:docs-detail.only-copies')}</p> : null}
      {rules.length > 0 ? <h3>{t('ui:docs-detail.rules')}</h3> : null}
      {rules.map((r, i) => <blockquote key={i} className="docs-rule">{hide.content(r.sentence)}<code className="kit-sub">{hide.path(r.source_file)}</code></blockquote>)}
    </section>
  );
}

/** 부탁의 목록. 안 불린 때가 있으면 그것, 없으면 불린 때. 날을 고르면 그날의 둘 다. */
function Asks({ asks, failed, retry, day, onAll }: { asks: DocAsks | null; failed: boolean; retry: () => void; day: string | null; onAll: () => void }): ReactElement | null {
  const { t } = useTranslation();
  if (failed) return <section><p className="kit-sub">{t('ui:unread.head')} <button type="button" className="kit-btn text" onClick={retry}>{t('ui:now.down.button')}</button></p></section>;
  if (!asks) return null;
  const { missed, called } = asks;
  const onDay = (list: DocAsk[]): DocAsk[] => (day === null ? list : list.filter((a) => new Date(a.at).toLocaleDateString('en-CA') === day));
  const lists = day === null ? [missed.length > 0 ? ['ui:docs-detail.asks-missed', missed] as const : ['ui:docs-detail.asks-called', called] as const]
    : [['ui:docs-detail.asks-missed', onDay(missed)] as const, ['ui:docs-detail.asks-called', onDay(called)] as const].filter(([, list]) => list.length > 0);
  return (
    <div className="again-side">
      {day === null ? null : <p className="docs-day"><b>{dayWords(day)}</b><button type="button" className="kit-btn text" onClick={onAll}>{t('ui:docs-detail.all-days')}</button></p>}
      {lists.length === 0 || lists.every(([, list]) => list.length === 0) ? <p className="kit-sub">{t('ui:docs-detail.asks-none')}</p>
        : lists.map(([title, list]) => <AskList key={title} title={t(title)} rows={list.map((a) => ({ key: `${a.sessionId}-${a.turnId}`, ...a }))} />)}
    </div>
  );
}

interface Line { key: string; at: number; sessionId: string; turnId: string | null; text: string | null; project: string | null; aliasNo?: number | null; mark?: [number, number]; tag?: string }

function AskList({ title, rows }: { title: string; rows: readonly Line[] }): ReactElement {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const shown = all ? rows.length : cutAt(rows.length, SHOWN);
  return (
    <section>
      <h2>{title}</h2>
      {rows.slice(0, shown).map((r) => <AskLine key={r.key} line={r} />)}
      {rows.length > shown ? <button type="button" className="kit-btn text" onClick={() => setAll(true)}>{t('ui:again.hits-more', { n: rows.length - shown })}</button> : null}
    </section>
  );
}

function AskLine({ line }: { line: Line }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const leave = useLeave();
  const { at, sessionId, turnId, text, project, aliasNo, mark, tag } = line;
  const words: ReactNode = text === null ? <span className="kit-sub">{t('ui:docs-detail.ask-gone')}</span>
    : mark && !hide.masked ? <>{text.slice(0, mark[0])}<mark>{text.slice(mark[0], mark[0] + mark[1])}</mark>{text.slice(mark[0] + mark[1])}</> : hide.input(text);
  return (
    <article className="again-hit" {...copyTarget({ id: turnId }, hide.masked)}>
      <span className="kit-sub kit-num">{dayWords(at)}<br />{clockWords(at)}</span>
      <div>
        <p className="again-text">{words}</p>
        <p className="kit-sub kit-small">{[tag, project === null ? null : hide.project(aliasNo, project)].filter(Boolean).join(' · ')}</p>
      </div>
      {turnId === null ? null : <button type="button" className="kit-btn text" onClick={() => leave(historyPath(sessionId, turnId))}>{t('ui:again.hit-open')}</button>}
    </article>
  );
}

/** 낱말이 든 지난 한 달의 내 말. 이 문서가 안 불린 때면 그렇다고 적는다. */
function Found({ word, from, missed }: { word: string; from: string; missed: readonly DocAsk[] }): ReactElement | null {
  const { t } = useTranslation();
  const [asked, setAsked] = useState(word);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(word), TYPING_MS);
    return () => clearTimeout(timer);
  }, [word]);
  const read = useLiveRead<FindResponse>(`/api/find?${new URLSearchParams({ q: asked, kind: 'mine', limit: String(FOUND_MAX) })}`);
  const found = read.value;
  if (read.failed) return <section><p className="kit-sub">{t('ui:unread.head')} <button type="button" className="kit-btn text" onClick={read.again}>{t('ui:now.down.button')}</button></p></section>;
  if (!found) return null;
  const since = new Date(`${from}T00:00:00`).getTime();
  const turns = new Set(missed.map((a) => a.turnId));
  const n = found.days.filter((d) => d.day >= from).reduce((a, d) => a + d.n, 0);
  const rows = found.rows.filter((r) => r.at >= since).map((r): Line => ({
    key: r.id, at: r.at, sessionId: r.sessionId, turnId: r.turnId, text: r.text, project: r.project, aliasNo: r.projectAliasNo, mark: r.mark,
    tag: r.turnId !== null && turns.has(r.turnId) ? t('ui:docs-detail.was-missed') : undefined,
  }));
  return <AskList key={asked} title={t('ui:docs-detail.found', { n })} rows={rows} />;
}
