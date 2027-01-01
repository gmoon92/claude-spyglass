/**
 * components/panels/made-files/MadePanel.tsx — 이 대화가 만들고 고친 것(K24)
 *
 * 만든 것이 먼저, 그 안에서 새것부터. 한 번 누르면 고친 차례로 가고, 나머지는 맥의 파일을 쓰는 법 그대로다(lib/mac-files).
 * 임시 폴더의 파일은 서버가 빼고 그 수만 준다. 뺀 것이 있으면 목록 아래에 적는다.
 * 커밋했는지는 「자세히」에서 그 파일의 차례를 펼쳤을 때만 말한다.
 */
import { useState, type KeyboardEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { TalkFile, TalkFileSavedResponse, TalkFilesResponse } from '@spyglass/types';
import { useLeave, useStay } from '../../../app/window/use-return';
import { codePath } from '../../../features/code-history/code-words';
import { historyPath, historyPlace } from '../../../features/talk-history/paths';
import { hasMacFiles, macFileProps, useFileIcon } from '../../../lib/mac-files';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { usePrivacyMask } from '../../../lib/privacy-mask';
import { useLiveRead } from '../../../lib/use-live-read';
import { Icon } from '../../kit/Icon';
import { clockName, dayName } from '../../picture/words';
import { useDevPanels } from '../panels-store';
import { PanelRead } from '../PanelRead';
import './made-files.css';

const FIRST = 8;
const PICTURE = /\.(?:png|jpe?g|gif|svg|webp|heic)$/i;

export function MadePanel({ talkId }: { talkId?: string | null }): ReactElement {
  const { t } = useTranslation();
  if (!talkId) return <p className="panel-say">{t('ui:panels.pick')}</p>;
  return (
    <PanelRead<TalkFilesResponse> path={`/api/talks/files?id=${encodeURIComponent(talkId)}`} live={talkId} empty={t('ui:made.none')} emptyFoot={<div className="made"><Foot /></div>}>
      {({ rows, temp }) => (rows.length + temp > 0 ? (
        <div className="made">
          {rows.length > 0 && <Files key={talkId} talkId={talkId} rows={rows} />}
          {temp > 0 && <p>{t('ui:made.temp', { n: temp, count: temp })}</p>}
          <Foot hint={rows.length > 0} />
        </div>
      ) : null)}
    </PanelRead>
  );
}

function Files({ talkId, rows }: { talkId: string; rows: TalkFile[] }): ReactElement {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [failed, setFailed] = useState(false);
  const [masked] = usePrivacyMask();
  const dev = useDevPanels();
  const { pathname } = useLocation();
  const [leave, stay] = [useLeave(), useStay()];
  const place = historyPlace(pathname);
  const inside = place?.sessionId === talkId;
  const go = (turn: string | null): void => (inside ? stay : leave)(historyPath(talkId, turn));
  // 위아래 화살표로 줄을 옮긴다.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.made-row')];
    const next = by === 0 ? undefined : all[all.indexOf(document.activeElement as HTMLElement) + by];
    if (!next) return;
    e.preventDefault();
    next.focus();
  };
  return (
    <>
      <ul onKeyDown={onKeyDown}>
        {(all ? rows : rows.slice(0, FIRST)).map((file) => (
          <li key={file.path}>
            <FileRow file={file} talkId={talkId} chosen={inside && file.turnId !== null && place.turn === file.turnId} onGo={() => go(file.turnId)} onOpened={(opened) => setFailed(!opened)} />
            {masked || !dev ? null : <button type="button" className="made-history" aria-label={t('ui:code.history-of', { name: file.name })} data-tip={t('ui:code.title')} onClick={() => leave(codePath(file.path))}><Icon name="code" /></button>}
          </li>
        ))}
      </ul>
      {rows.length > FIRST && !all ? <button type="button" className="panel-do" onClick={() => setAll(true)}>{t('ui:made.all')}</button> : null}
      <p role="status">{failed ? t('ui:made.open-failed') : null}</p>
    </>
  );
}

function Foot({ hint = false }: { hint?: boolean }): ReactElement {
  const { t } = useTranslation();
  const byCommand = t('ui:made.by-command');
  return (
    <footer>
      <small>{hint && hasMacFiles() ? t('ui:made.hint') : null}</small>
      <button type="button" aria-label={byCommand} data-tip={byCommand}>?</button>
    </footer>
  );
}

function FileRow({ file, talkId, chosen, onGo, onOpened }: { file: TalkFile; talkId: string; chosen: boolean; onGo: () => void; onOpened: (opened: boolean) => void }): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const [masked] = usePrivacyMask();
  const icon = useFileIcon(file.path);
  const gone = file.state === 'gone';
  const what = gone ? t('ui:made.gone') : file.made ? t('ui:made.new') : t('ui:made.changed', { n: file.changes, count: file.changes });
  const { 'data-file-path': finder, ...mac } = gone ? {} : macFileProps(file.path, onOpened);
  return (
    <button
      type="button" className="made-row" data-gone={gone || undefined} aria-current={chosen || undefined} data-tip={t('ui:made.to-turn')} onClick={onGo} {...mac}
      data-file-path={masked ? undefined : finder} data-copy-path={masked ? undefined : file.path}
    >
      {icon ? <img src={icon} alt="" draggable={false} /> : <PageIcon name={file.name} />}
      <span>
        <b>{alias.path(file.name)}</b>
        <small>{what} · {whenOf(file.at)}</small>
        {chosen && !gone ? <Saved talkId={talkId} path={file.path} at={file.at} /> : null}
      </span>
    </button>
  );
}

/** 커밋했는지 물을 수 있는 것은 지금 펼친 파일 하나뿐이다. 알 수 없으면 말하지 않는다. */
function Saved({ talkId, path, at }: { talkId: string; path: string; at: number }): ReactElement | null {
  const { t } = useTranslation();
  const { value } = useLiveRead<TalkFileSavedResponse>(`/api/talks/file-saved?${new URLSearchParams({ id: talkId, path })}`, undefined, at);
  return value?.committed === false ? <small>{t('ui:made.not-committed')}</small> : null;
}

const whenOf = (at: number): string => (new Date(at).toDateString() === new Date().toDateString() ? clockName(at) : dayName(at));

/** 맥의 그림이 없을 때 종류를 가리는 띠의 색. 모르는 종류는 회색이다. */
const TINTS: ReadonlyArray<[tint: string, kinds: RegExp]> = [
  ['--t1', /\.(?:md|txt|docx?|pdf|rtf|pages|hwpx?)$/i], ['--t4', /\.(?:csv|tsv|xlsx?|numbers)$/i], ['--t2', /\.(?:html?|css|scss)$/i],
  ['--t3', /\.(?:[cm]?[jt]sx?|json|ya?ml|toml|py|rb|go|rs|java|kt|swift|c|h|cpp|cs|php|sh|sql|vue)$/i], ['--t5', PICTURE],
];

function PageIcon({ name }: { name: string }): ReactElement {
  const picture = PICTURE.test(name);
  const tint = TINTS.find(([, kinds]) => kinds.test(name))?.[0] ?? '--rest';
  return (
    <svg viewBox="0 0 28 34" aria-hidden="true">
      <path d="M3 1.5h15l8 8V31a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 31V3A1.5 1.5 0 0 1 3 1.5Z" /><path d="M18 1.5V8a1.5 1.5 0 0 0 1.5 1.5H26" />
      {!picture && <path className="made-line" d="M5.5 14H19" />}
      <rect x="5" y={picture ? 14 : 20} width="18" height={picture ? 14 : 8} rx="2" style={{ fill: `var(${tint})` }} />
    </svg>
  );
}
