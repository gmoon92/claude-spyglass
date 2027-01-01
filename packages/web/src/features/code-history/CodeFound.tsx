/**
 * features/code-history/CodeFound.tsx — 찾기에 코드 한 줄을 넣었을 때의 왼쪽 줄(K25)
 *
 * 추가한 요청이 먼저, 그 줄이 든 명령은 따로 묶는다. 명령이 그 줄을 넣었는지 지웠는지는 기록으로 알 수 없어 섞지 않는다.
 * 파일이 둘이 넘으면 하나를 고르지 않고 줄마다 경로를 보인다. 같은 줄이 모두에 있으므로 줄의 글은 다시 적지 않는다.
 *
 * 호출 흐름: TalksScreen → <CodeFound/>.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { CodeHit, CodeLineResponse } from '@spyglass/types';
import { copyTarget } from '../../lib/copy-target';
import { whenName } from '../../lib/when';
import { dayText, fileName } from '../talks/talks-words';

export const codeHits = (found: CodeLineResponse): CodeHit[] => [...found.edits, ...found.commands];

export function CodeFound({ found, selected, onSelect }: { found: CodeLineResponse; selected: string | null; onSelect: (id: string) => void }): ReactElement {
  const { t, i18n } = useTranslation();
  const now = Date.now();
  const since = (key: string): string | null => (found.from === null ? null : t(key, { date: dayText(found.from, now, i18n.language) }));
  if (found.short) return <div className="talks-none"><b>{t('ui:code.short')}</b></div>;
  const files = new Set(found.edits.map((h) => h.path)).size;
  const row = (h: CodeHit): ReactElement => (
    <button
      key={h.id} type="button" className="talks-found code-found" data-list-row={h.id} {...copyTarget(h.path ? { path: h.path } : { id: h.sessionId }, false)}
      aria-current={h.id === selected ? 'true' : undefined} onClick={() => onSelect(h.id)}
    >
      <b>{h.path ? fileName(h.path) : h.did ?? h.name ?? t('ui:talks.file.no-ask')}</b>
      {h.path && <small data-tip={h.path}><bdi>{h.path}</bdi></small>}
      <small className="talks-tail"><span>{h.failed && <em>{t('ui:help.glossary.stuck.term')} · </em>}{(h.name ?? t('ui:talks.file.no-ask')).replace(/\s+/g, ' ')}</span><span> · {whenName(h.at, now, i18n.language)}</span></small>
    </button>
  );
  const group = (key: string, rows: CodeHit[], total: number, tip?: string): ReactElement | null => (rows.length === 0 ? null : (
    <section>
      <h3 className="code-group" data-tip={tip}>{t(key)} <span className="kit-num">{total.toLocaleString()}</span></h3>
      {rows.map(row)}
      {total > rows.length && <p className="code-note kit-num">{t('ui:docs-detail.near-more', { n: (total - rows.length).toLocaleString() })}</p>}
    </section>
  ));
  const none = found.edits.length + found.commands.length === 0;
  return (
    <>
      {/* 아직 다 찾지 못했으면 없다고 하지 않는다. */}
      {none && !found.filling && <div className="talks-none"><b>{t('ui:code.none')}</b><p className="kit-sub">{since('ui:dev.since')}<br />{t('ui:code.none-why')}</p></div>}
      {files > 1 && <p className="code-note kit-num">{t('ui:code.files', { n: files, count: files })}</p>}
      {group('ui:code.wrote', found.edits, found.total.edits)}
      {group('ui:code.in-command', found.commands, found.total.commands, t('ui:code.in-command-tip'))}
      {found.filling && <p className="code-note" role="status">{since('ui:code.partial') ?? t('ui:talks.filling')}</p>}
    </>
  );
}
