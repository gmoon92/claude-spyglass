/**
 * features/docs/panels/LoadedPanel.tsx — 대화를 열 때마다 Claude 가 읽는 규칙 파일과 그 크기
 *
 * 크기가 기록된 것만, 큰 것부터. 하나도 없으면 처음 켜 둔 패널은 세우지 않고, 직접 고른 사람에게만 그렇다고 적는다.
 * 누르면 파일의 자리와 그 파일을 읽은 요즘 대화가 펴진다.
 * 호출 흐름: components/panels/list → <LoadedPanel/> → /api/instructions/at-start.
 */
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { LoadedFile } from '@spyglass/types';
import { sessionPath } from '../../../app/browse-route';
import { PanelFold } from '../../../components/panels/PanelFold';
import { PanelRead } from '../../../components/panels/PanelRead';
import { usePanelsStore } from '../../../components/panels/panels-store';
import { textSize } from '../../../lib/formatters';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { clockWords, dayWords } from '../again/again-words';
import { cutAt } from '../cut-at';
import { shortNames } from '../../../lib/docs-path';

const SHOWN = 6;
const COPIED_MS = 1600;
/** 이보다 크면 표시한다(바이트). */
export const LONG = 40_000;

export function LoadedPanel(): ReactElement {
  const { t } = useTranslation();
  // 열 때 한 번만 본다. 옆 패널을 닫았다고 비어 있던 이 패널이 나타나면 안 된다.
  const [chosen] = useState(() => usePanelsStore.getState().on.docs !== undefined);
  return (
    <PanelRead<LoadedFile[]> path="/api/instructions/at-start" empty={t('ui:panels.load-none')}>
      {(files) => {
        const sized = files.filter((f): f is Sized => f.bytes !== null);
        return sized.length > 0 ? <Files files={sized} /> : chosen ? null : <i hidden data-nothing />;
      }}
    </PanelRead>
  );
}

type Sized = LoadedFile & { bytes: number };

function Files({ files }: { files: Sized[] }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const [all, setAll] = useState(false);
  const names = new Map(shortNames(files.map((f) => f.path)).map((name, i) => [files[i].path, name]));
  const rows = [...files].sort((a, b) => b.bytes - a.bytes || b.sessions - a.sessions);
  const shown = all ? rows.length : cutAt(rows.length, SHOWN);
  const most = Math.max(1, rows[0].bytes);
  return (
    <>
      {rows.slice(0, shown).map((f) => (
        <PanelFold
          key={f.path}
          name={<>{hide.path(names.get(f.path)!)}<span className="meter" data-long={f.bytes > LONG || undefined}><b style={{ width: `${f.bytes / most * 100}%` }} /></span></>}
          value={textSize(f.bytes)}
        >
          <File file={f} />
        </PanelFold>
      ))}
      {rows.length > shown ? <button type="button" className="panel-do" onClick={() => setAll(true)}>{t('ui:again.hits-more', { n: rows.length - shown })}</button> : null}
    </>
  );
}

function File({ file: { path, bytes, sessions, recent } }: { file: Sized }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (said === null) return undefined;
    const timer = setTimeout(() => setSaid(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const copy = (): void => { navigator.clipboard.writeText(path).then(() => setSaid('ui:panels.load-copied'), () => setSaid('ui:panels.load-not-copied')); };
  return (
    <>
      {bytes > LONG ? <small>{t('ui:docs-panels.loaded-long', { n: textSize(LONG) })}</small> : null}
      <p className="panel-path"><code>{hide.path(path)}</code></p>
      {hide.masked ? null : <button type="button" className="panel-more" data-tip={t('ui:panels.load-copy')} onClick={copy}>{t('ui:docs-panels.copy-path')}</button>}
      <small role="status">{said && t(said)}</small>
      <small>{t('ui:panels.load-talks', { n: sessions, count: sessions })}</small>
      <ul className="panel-turns">
        {recent.map((r) => <li key={r.sessionId}><Link to={sessionPath(r.sessionId)}>{dayWords(r.at)} {clockWords(r.at)}</Link></li>)}
      </ul>
    </>
  );
}
