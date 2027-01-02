/**
 * features/docs/trim/TodoList.tsx — 「다듬을 것」: 고른 하나는 펴지고 나머지는 한 줄씩
 *
 * 넓은 창에서는 패널에, 좁은 창에서는 그림 아래에 선다. 그림이 없어도 같은 후보가 같은 차례로 있다.
 */
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { Trim, TrimItem } from '@spyglass/types';
import { Icon } from '../../../components/kit/Icon';
import { LoadFailed } from '../../../components/LoadFailed';
import { useRowsSlide } from '../../../hooks/use-settling';
import { DOCS_BASE, docsPath } from '../../../lib/docs-path';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { sessionPath } from '../../../lib/scene-path';
import { useTalkApp } from '../../../lib/talk-app';
import { keepSift, keptSift } from '../docs-sift';
import { CopyAsk } from './CopyAsk';
import { askOf, dateOf, gainOf, kindOf, nameOf, twigWords, whyOf } from './trim-words';
import { standing } from './tree-spec';
import { leaveOut, pickTrim, recount, useTrimStore } from './use-trim';

/** 한 번에 보이는 후보. */
export const SHOWN = 5;

/** go 로 연 화면은 닫으면 여기로 돌아온다. */
export type Go = (path: string) => void;

/** under 는 머리 바로 아래에 서는 좁은 창. 머리가 세지 못했다고 말했으므로 여기서는 되풀이하지 않는다. */
export function TodoList({ trim, go, under = false }: { trim: Trim; go: Go; under?: boolean }): ReactElement {
  const { t } = useTranslation();
  const { pick, all, failed } = useTrimStore();
  const { items, excluded, left_out: out } = trim;
  const shown = all ? items : items.slice(0, SHOWN);
  const open = pick ?? items[0]?.key;
  // 그림에서 다섯 밖의 것을 골랐으면 그것도 보인다.
  const far = items.find((i) => i.key === open && !shown.includes(i));
  const rows = far ? [...shown, far] : shown;
  const rest = items.length - rows.length;
  const list = useRef<HTMLDivElement>(null);
  // key 에는 이름이 들어 있어 가리기를 켜도 남는다. 제외해도 둘을 더한 것은 같으므로 그 안의 차례로 부른다.
  const keys = [...items, ...excluded].map((i) => i.key).sort();
  useRowsSlide(list, excluded.map((i) => i.key).sort().join('\n'));
  return (
    <div ref={list} className="kit trim-list kit-num">
      {items.length > 0 ? null : trim.gap ? under ? null : <Gap of={trim.gap} /> : <p>{t(trim.waiting ? 'ui:docs-home.filling' : trim.unused_from !== null ? 'ui:trim.young' : 'ui:trim.none')}</p>}
      {rows.map((item) => <Card key={item.key} slides={keys.indexOf(item.key)} item={item} since={trim.since} open={item.key === open} go={go} />)}
      {rest > 0 ? <button type="button" className="kit-btn plain trim-more" data-slides="rest" onClick={() => useTrimStore.setState({ all: true })}>{t('ui:trim.rest', { n: rest, count: rest })}</button> : null}
      <div className="trim-foot" data-slides="foot">
        {out !== null && out.total > 0 ? <LeftOut n={out.total} /> : null}
        {excluded.length > 0 ? <Fold name={t('ui:trim.excluded', { n: excluded.length })} open={excluded.some((i) => i.key === failed)}>{excluded.map((item) => <Excluded key={item.key} item={item} />)}</Fold> : null}
        <Fold name={t('ui:trim.show-words')}><Twigs trim={trim} /></Fold>
        {trim.unused_from !== null ? <p>{t('ui:trim.young-note', { from: dateOf(trim.since), date: dateOf(trim.unused_from) })}</p> : null}
        <p>{t('ui:trim.no-change')}</p>
      </div>
    </div>
  );
}

/** 문서에서 세지 못한 것. 읽지 못한 문서가 있을 때는 서버가 스스로 다시 세므로 단추가 없다. */
export function Gap({ of }: { of: NonNullable<Trim['gap']> }): ReactElement {
  const { t } = useTranslation();
  return of === 'failed' ? <LoadFailed onRetry={recount} /> : <p role="status">{t('ui:trim.gap-unread-note')}</p>;
}

/** open: 처음에만 본다. 하나뿐이던 것을 되돌리다 저장하지 못하면 칸이 사라졌다 다시 서므로, 그때 연 채로 선다. */
function Fold({ name, open = false, children }: { name: string; open?: boolean; children: ReactNode }): ReactElement {
  const [start] = useState(open);
  return <details open={start}><summary>{name}</summary>{children}</details>;
}

function Card({ slides, item, since, open, go }: { slides: number; item: TrimItem; since: string; open: boolean; go: Go }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const gain = gainOf(t, item);
  const name = nameOf(hide, item);
  return (
    <section className="trim-card" data-slides={slides} data-open={open || undefined}>
      <button type="button" className="trim-row" aria-expanded={open} onClick={() => pickTrim(open ? '' : item.key)}>
        <b data-tip={name} data-tip-cut="">{name}</b>{gain && !open ? <b>{gain.value}</b> : null}
        <span>{t('ui:trim.kind-why', { kind: kindOf(t, item), why: whyOf(t, hide, item, since) })}</span>
      </button>
      {open ? <Opened item={item} gain={gain} go={go} /> : null}
    </section>
  );
}

function Opened({ item, gain, go }: { item: TrimItem; gain: ReturnType<typeof gainOf>; go: Go }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const failed = useTrimStore((s) => s.failed === item.key);
  const [copied, setCopied] = useState(false);
  const ask = askOf(t, item);
  const moves = item.kind === 'unused-doc';
  return (
    <>
      {gain ? <p className="trim-gain"><b>{gain.value}</b>{gain.what}</p> : null}
      <div className="trim-do">
        {item.session_id !== null ? <OpenTalk id={item.session_id} go={go} /> : ask !== null && !hide.masked ? <CopyAsk look="main" text={ask} name={t('ui:talks.turn.copy-ask')} onCopied={() => setCopied(true)} /> : null}
        <button type="button" className="kit-btn text" onClick={() => void leaveOut(item.key, true)}>{t('ui:trim.leave-out')}</button>
      </div>
      {failed ? <p role="status">{t('ui:again.failed')}</p> : null}
      {copied ? <p role="status">{t(moves ? 'ui:trim.copied-note' : 'ui:trim.copied-wait')}</p> : null}
      {item.kind === 'repeated-rule' ? <Fold name={t('ui:trim.show-same')}><ul>{item.why.sentences.map((s, i) => <li key={i}>{hide.content(s)}</li>)}</ul></Fold> : null}
      {ask === null ? null : hide.masked ? <p>{t('ui:again.masked-copy')}</p> : <Fold name={t('ui:trim.show-text')}><pre>{ask}</pre></Fold>}
      {moves && item.doc !== null ? <button type="button" className="trim-link" onClick={() => go(docsPath(item.doc!.id))}>{t('ui:docs-panels.open-doc', { name: nameOf(hide, item) })}</button> : null}
    </>
  );
}

/** 그 대화가 도는 창으로 간다. 앱을 모르면 여기에서 대화를 보인다. 대화를 끄지 않는다. */
function OpenTalk({ id, go }: { id: string; go: Go }): ReactElement {
  const { t } = useTranslation();
  const app = useTalkApp({ key: `trim ${id}`, at: 0, sessionId: id, folder: null });
  return app.name !== null
    ? <button type="button" className="kit-btn main" onClick={app.open}><Icon name="shell" />{t('ui:menubar.open-app', { app: app.name })}</button>
    : <button type="button" className="kit-btn main" onClick={() => go(sessionPath(id))}>{t('ui:frame.open-talk')}</button>;
}

/** 다듬을 것이 「목록」의 「사용되지 않음」보다 적은 까닭. 누르면 그 거르기로 연다. */
function LeftOut({ n }: { n: number }): ReactElement {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const open = (): void => { keepSift({ ...keptSift(), kind: 'all', show: 'unused' }); navigate(DOCS_BASE); };
  return <p>{t('ui:trim.left-out', { n, count: n })} <button type="button" className="trim-link" onClick={open}>{t('ui:trim.open-list')}</button></p>;
}

function Excluded({ item }: { item: TrimItem }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const failed = useTrimStore((s) => s.failed === item.key);
  const name = nameOf(hide, item);
  return <p className="trim-pair"><span data-tip={name} data-tip-cut="">{name}</span>{failed ? <span role="status">{t('ui:again.failed')}</span> : null}<button type="button" className="trim-link" aria-label={`${name}: ${t('ui:pane.undo')}`} onClick={() => void leaveOut(item.key, false)}>{t('ui:pane.undo')}</button></p>;
}

const BRANCHES = { rule: 'ui:trim.branch-rule', skill: 'ui:trim.branch-skill', tool: 'ui:trim.branch-tool', problem: 'ui:trim.branch-problem' } as const;
export const branchName = (kind: Trim['branches'][number]['kind']): string => BRANCHES[kind];

/** 그림에서 읽는 것을 글로. */
function Twigs({ trim }: { trim: Trim }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  return (
    <>
      {trim.branches.map((b) => ({ kind: b.kind, docs: standing(trim, b) })).filter((b) => b.docs.length > 0).map((b) => (
        <div key={b.kind} className="trim-twigs">
          <b>{t(branchName(b.kind))} {b.docs.length}</b>
          {b.docs.map((d) => <p key={d.key} className="trim-pair"><span data-tip={hide.path(d.name)} data-tip-cut="">{hide.path(d.name)}</span><span>{twigWords(t, b.kind, d)}</span></p>)}
        </div>
      ))}
      {trim.talks.length > 0 ? (
        <div className="trim-twigs">
          <b>{t('ui:trim.key-talk')} {trim.talks.length}</b>
          {trim.talks.map(({ session_id: id, name }) => <p key={id} className="trim-pair">{name === null ? <span>{t('ui:trim.kind-talk')}</span> : <span data-tip={hide.input(name)} data-tip-cut="">{hide.input(name)}</span>}</p>)}
        </div>
      ) : null}
    </>
  );
}
