/**
 * features/code-history/CodeBoard.tsx — 파일 하나의 코드 변경 이력(/find?file=&line=&at=, K25)
 *
 * 왼쪽은 지금 그 파일이고 줄 왼쪽의 색이 대화다. 줄을 누르면 오른쪽에 그 줄을 추가한 요청이 선다.
 * 파일을 볼 수 없으면(지워짐, 맥이 허락을 묻는 폴더, 너무 큼) 고친 기록만 세운다.
 * 서버가 지난 기록을 모으는 동안에는 수가 모자라므로 수 대신 그렇다고 적고, 내보내기는 자리에 둔 채 누를 수 없게 한다.
 *
 * 호출 흐름: TalksScreen → <CodeBoard key={파일}/> → CodeChangeView.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { CodeEdit, CodeFileResponse } from '@spyglass/types';
import { codeLine, isTellingLine } from '../../../../types/src/code-history';
import { sessionPath } from '../../app/browse-route';
import { useLeave } from '../../app/window/use-return';
import { Filling } from '../../components/panels/hook-tools/Filling';
import { Picture } from '../../components/picture/Picture';
import { momentName } from '../../components/picture/words';
import { exportJson } from '../../lib/export-json';
import { viewKey } from '../../stores/view-store';
import { historyPath } from '../talk-history/paths';
import { dayText, fileName } from '../talks/talks-words';
import { useRead } from '../talks/use-talks';
import { readCodeFile, readCodeLine } from './code-api';
import { CodeChangeView } from './CodeChangeView';
import { dayCell, daysOf, firstLine, tintsOf } from './code-words';
import './code.css';

export interface CodeBoardProps { file: string; line: string | null; at: number | null; onClose: () => void }

export function CodeBoard({ file, line, at, onClose }: CodeBoardProps): ReactElement {
  const { t } = useTranslation();
  const [again, setAgain] = useState(0);
  const reread = useCallback(() => setAgain((n) => n + 1), []);
  const value = useRead(viewKey('code-file', file), readCodeFile(file), again);
  const now = Date.now();
  const days = value && value !== 'gone' ? daysOf(value.edits, now) : null;
  const filling = value && value !== 'gone' && value.filling;
  const unknown = filling && value.edits.length === 0;
  return (
    <section className="code-board" aria-label={t('ui:code.title')}>
      <header>
        <div>
          <h1 data-tip={file}>{fileName(file)}</h1>
          {filling
            ? <Filling className="kit-sub" says="ui:code.filling" onTick={reread} />
            : <p className="kit-sub kit-num">{t('ui:code.title')}{days && ` · ${t('ui:code.span', { a: days.talks, b: days.requests })}`}</p>}
        </div>
        <div className="code-acts">
          {value && value !== 'gone' && <button type="button" className="kit-btn plain" disabled={value.filling} data-tip={t('ui:dev.masked')} onClick={() => exportJson(fileName(file), value)}>{t('ui:dev.export')}</button>}
          <button type="button" className="kit-btn text" onClick={onClose}>{t('ui:now.close')}</button>
        </div>
      </header>
      {value === null && <div className="talks-none"><b>{t('ui:now.down.head')}</b><button type="button" className="kit-btn plain" onClick={reread}>{t('ui:now.down.button')}</button></div>}
      {value === 'gone' && <div className="talks-none"><b>{t('ui:code.no-lines')}</b></div>}
      {unknown && <div className="talks-none"><b>{t('ui:talks.filling')}</b></div>}
      {value && value !== 'gone' && !unknown && days && (value.lines.length > 0 ? <Lines value={value} days={days.hits} line={line} at={at} now={now} /> : <Edits value={value} />)}
    </section>
  );
}

function Lines({ value, days, line, at, now }: { value: CodeFileResponse; days: number[]; line: string | null; at: number | null; now: number }): ReactElement {
  const { t, i18n } = useTranslation();
  const { lines, hits, path } = value;
  const [picked, setChosen] = useState(() => firstLine(value, line, at));
  const chosen = Math.min(picked, lines.length - 1); // 모으는 동안 다시 읽은 사이에 파일이 짧아질 수 있다
  const list = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>('[aria-current]');
    el?.scrollIntoView?.({ block: moved.current ? 'nearest' : 'center' });
    if (moved.current) el?.focus({ preventScroll: true });
  }, [chosen]);
  const pick = (i: number): void => { moved.current = true; setChosen(i); };
  const tints = tintsOf(lines, hits);
  const names = new Map(hits.map((h) => [h.sessionId, h.name]));
  const none = lines.filter((l) => l.hit === null && isTellingLine(l.text)).length;
  const { text, hit: index } = lines[chosen]!;
  const hit = index === null ? null : hits[index]!;
  const onKeyDown = (e: KeyboardEvent): void => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (by === 0 || !lines[chosen + by]) return;
    e.preventDefault();
    e.stopPropagation();
    pick(chosen + by);
  };
  // 칸을 누르면 그날 추가한 첫 줄로 간다. 그날의 줄이 지금 남아 있지 않으면 그대로 있다.
  const toDay = (cell: number): void => {
    const to = lines.findIndex((l) => l.hit !== null && hits[l.hit]!.kind === 'edit' && dayCell(hits[l.hit]!.at, now) === cell);
    if (to >= 0) pick(to);
  };
  const dayWords = (cell: number): string => {
    if (value.filling) return t('ui:talks.filling');
    const n = days[cell] ?? 0;
    // 모르는 날을 0 이라고 하지 않는다.
    return n === 0 && (value.from === null || cell < dayCell(value.from, now)) ? t('ui:again.cell-unknown') : t('ui:again.cell-said', { n, count: n });
  };
  return (
    <>
      <div className="code-days">
        <Picture
          kind="path" data={{ id: path, kind: 'said', hits: days, door: null, goal: null, ahead: 0, top: Math.max(1, ...days), stopped: false }} label={t('ui:code.title')}
          note={(item) => <><b>{item.name}</b>{dayWords(Number(item.id))}</>}
          onOpen={(item) => toDay(Number(item.id))}
        />
      </div>
      <div className="code-two">
        <section className="kit-card code-file">
          <div ref={list} className="code-lines" onKeyDown={onKeyDown}>
            {lines.map((l, i) => (
              <button
                key={i} type="button" data-none={l.hit === null || undefined} aria-current={i === chosen || undefined} tabIndex={i === chosen ? 0 : -1}
                style={{ '--who': (l.hit !== null && tints.get(hits[l.hit]!.sessionId)) || (l.hit === null ? 'transparent' : 'var(--rest)') } as CSSProperties} onClick={() => pick(i)}
              >
                <i /><span>{i + 1}</span><code>{l.text || ' '}</code>
              </button>
            ))}
          </div>
          <p className="code-key kit-sub kit-small kit-num">
            {[...tints].map(([id, tint]) => <span key={id}><i style={{ background: tint }} /><b>{names.get(id) ?? t('ui:talks.file.no-ask')}</b></span>)}
            {none > 0 && <span><i data-none />{value.filling ? t('ui:talks.filling') : t('ui:code.no-request', { n: none })}</span>}
          </p>
        </section>
        <section>
          {hit ? <CodeChangeView key={`${hit.id} ${chosen}`} hit={hit} line={text} n={chosen + 1} /> : (
            <div className="code-change">
              <p className="kit-sub kit-small kit-num">{t('ui:code.line', { n: chosen + 1 })}</p>
              <h2>{t(!isTellingLine(text) ? 'ui:code.short' : value.filling ? 'ui:talks.filling' : 'ui:code.none')}</h2>
              {isTellingLine(text) && value.from !== null && <p className="kit-sub">{t(value.filling ? 'ui:code.partial' : 'ui:dev.since', { date: dayText(value.from, now, i18n.language) })}{!value.filling && <><br />{t('ui:code.none-why')}</>}</p>}
            </div>
          )}
          {hit?.kind === 'edit' && <Earlier key={codeLine(text)} path={path} line={text} besides={hit.id} />}
        </section>
      </div>
    </>
  );
}

/** 같은 줄을 앞서 추가한 요청. */
function Earlier({ path, line, besides }: { path: string; line: string; besides: string }): ReactElement | null {
  const { t } = useTranslation();
  const found = useRead(viewKey('code-line', line, path), readCodeLine(line, { path }));
  if (!found) return null;
  const rows = found.edits.filter((h) => h.id !== besides);
  return (
    <>
      <h2 className="code-past">{t('ui:code.earlier')}</h2>
      {rows.length > 0 ? <EditRows rows={rows} /> : found.filling ? null : <p className="kit-sub kit-small">{t('ui:code.first')}</p>}
    </>
  );
}

const WHY = { gone: 'ui:made.gone', unseen: 'ui:code.unseen', large: 'ui:code.large' } as const;

function Edits({ value }: { value: CodeFileResponse }): ReactElement {
  const { t } = useTranslation();
  return <div className="code-edits">{value.state !== 'here' && <p className="kit-sub">{t(WHY[value.state])}</p>}<EditRows rows={value.edits} /></div>;
}

function EditRows({ rows }: { rows: readonly CodeEdit[] }): ReactElement {
  const { t } = useTranslation();
  const leave = useLeave();
  return (
    <div className="talks-asks">
      {rows.map((e) => (
        <button key={e.id} type="button" onClick={() => leave(e.turnId === null ? sessionPath(e.sessionId) : historyPath(e.sessionId, e.turnId))}>
          <small className="kit-sub kit-num">{momentName(e.at)}</small><span>{e.name ?? t('ui:talks.file.no-ask')}</span>
        </button>
      ))}
    </div>
  );
}
