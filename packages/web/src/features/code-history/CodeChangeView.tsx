/**
 * features/code-history/CodeChangeView.tsx — 고침 하나: 그때의 요청, 앞뒤의 답, 바뀐 줄, 모델과 사용량(K25)
 *
 * 사람이 보낸 요청만 「내 요청」이다. 커밋은 지금 그 줄이 든 것까지만 말한다. 어느 대화가 커밋했는지는 모른다.
 * 호출 흐름: TalksScreen(찾은 줄) · CodeBoard(고른 줄) → <CodeChangeView key={기록 줄}/>.
 */
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CodeChange, CodeHit } from '@spyglass/types';
import { sessionPath } from '../../app/browse-route';
import { useLeave } from '../../app/window/use-return';
import { momentName, usedName } from '../../components/picture/words';
import { viewKey } from '../../stores/view-store';
import { historyPath } from '../talk-history/paths';
import { CopyButton } from '../talks/talk-parts';
import { fileName, modelName, tookText } from '../talks/talks-words';
import { useRead } from '../talks/use-talks';
import { readCodeChange, readCodeCommit } from './code-api';
import { codePath, diffText } from './code-words';
import './code.css';

const SHORT_ID = 7;

export interface CodeChangeProps {
  hit: CodeHit;
  /** 찾은 줄. */
  line: string;
  /** 파일에서 몇째 줄인가. 찾기에서 왔으면 없고, 그때는 파일의 이름을 적는다. */
  n?: number;
}

export function CodeChangeView({ hit, line, n }: CodeChangeProps): ReactElement {
  const { t } = useTranslation();
  const leave = useLeave();
  const change = useRead(viewKey('code-change', hit.id, line), readCodeChange(hit.id, line));
  const head = (
    <p className="kit-sub kit-small kit-num">
      {n !== undefined ? `${t('ui:code.line', { n })} · `
        : hit.path && <><button type="button" className="code-link" data-tip={hit.path} onClick={() => leave(codePath(hit.path!, { line }))}>{fileName(hit.path)}</button> · </>}
      {momentName(hit.at)}
    </p>
  );
  if (change === undefined) return <div className="code-change">{head}</div>;
  if (change === null || change === 'gone') return <div className="code-change">{head}<p>{t(change === null ? 'ui:now.down.head' : 'ui:talks.turn.gone')}</p></div>;
  return (
    <div className="code-change">
      {head}
      <Ask change={change} />
      <Said change={change} />
      {hit.made && <p className="kit-sub kit-small">{t('ui:code.created')}</p>}
      {hit.kind === 'command' && <p className="kit-sub kit-small" data-tip={t('ui:code.in-command-tip')}>{t('ui:code.in-command')}{hit.failed && <em> · {t('ui:help.glossary.stuck.term')}</em>}</p>}
      <Diff change={change} />
      <dl className="code-facts kit-num">
        <Fact name={t('ui:code.talk')}><button type="button" className="code-link" onClick={() => leave(sessionPath(hit.sessionId))}>{hit.name ?? t('ui:talks.file.no-ask')}</button></Fact>
        {hit.path && <Commit path={hit.path} line={line} />}
        {change.model !== null && <Fact name={t('ui:talks.fact.model')}>{modelName(change.model)}</Fact>}
        {change.weight !== null && <Fact name={t('ui:window.usage')}>{usedName(change.weight)}</Fact>}
        {change.ms !== null && <Fact name={t('ui:code.took')}>{tookText(change.ms)}</Fact>}
      </dl>
      <div className="code-acts">
        <button type="button" className="kit-btn main" data-primary onClick={() => leave(hit.turnId === null ? sessionPath(hit.sessionId) : historyPath(hit.sessionId, hit.turnId))}>{t('ui:code.open')}</button>
        <CopyButton text={diffText(change)} label={t('ui:code.copy-change')} tone="plain" />
      </div>
    </div>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }): ReactElement => <div><dt>{name}</dt><dd>{children}</dd></div>;

function Ask({ change: { ask, askBy } }: { change: CodeChange }): ReactElement | null {
  const { t } = useTranslation();
  if (askBy === null) return null;
  const mine = askBy === 'me' ? 'ui:talks.found.kind.mine' : askBy === 'auto' ? 'ui:code.auto-before' : null;
  return (
    <>
      {askBy !== 'me' && <p className="kit-sub kit-small">{t('ui:code.auto')}</p>}
      {ask && mine && <p className="kit-sub kit-small">{t(mine)}</p>}
      {ask && <h2 className="code-ask">{ask}</h2>}
    </>
  );
}

function Said({ change: { said } }: { change: CodeChange }): ReactElement | null {
  const { t } = useTranslation();
  const texts = [said.before, said.after].filter((s) => s !== null);
  return texts.length === 0 ? null : <div className="code-said"><p className="kit-sub kit-small">{t('ui:code.said')}</p>{texts.map((s, i) => <p key={i}>{s}</p>)}</div>;
}

const KINDS = { '+': 'add', '-': 'del', ' ': undefined } as const;
function Diff({ change: { diff, cut } }: { change: CodeChange }): ReactElement {
  return (
    <pre className="code-diff" data-cut={cut || undefined}>
      {diff.map((l, i) => <span key={i} data-mark={KINDS[l.mark]} data-hit={l.hit || undefined}><i aria-hidden="true">{l.mark}</i>{l.text}{'\n'}</span>)}
    </pre>
  );
}

/** git 을 쓸 수 없거나 아직 커밋하지 않은 줄이면 자리를 두지 않는다. */
function Commit({ path, line }: { path: string; line: string }): ReactElement | null {
  const { t } = useTranslation();
  const commit = useRead(viewKey('code-commit', path, line), readCodeCommit(path, line))?.commit;
  return commit ? <Fact name={t('ui:code.commit-name')}><code>{commit.id.slice(0, SHORT_ID)}</code> {commit.subject}<small className="kit-sub">{t('ui:code.commit')}</small></Fact> : null;
}
