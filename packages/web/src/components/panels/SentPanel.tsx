/**
 * components/panels/SentPanel.tsx — Claude 가 받은 글(K19). 고른 요청에, 고르지 않았으면 마지막 요청에 딸려 간 글과 그 크기
 *
 * 요청 하나에 여러 번 부르지만 첫 호출만 본다. 그 뒤의 호출은 여기에 제 도구 응답이 쌓인 것이다.
 * 이름과 크기를 먼저 읽고 전문은 펼 때 하나씩 읽는다. 비밀번호와 키는 서버가 가려 보낸다.
 * 가리기가 켜지면 이름을 가리고 크기만 둔다. 펴기와 복사는 없다.
 * 호출 흐름: list.tsx → <SentPanel/> → GET /api/proxy-requests/first · /:id/sent(types talk-sent.ts).
 */
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { FirstCall, SentGroup, SentKind, SentPart, SentResponse, SentText } from '@spyglass/types';
import { shortNames } from '../../lib/docs-path';
import { textSize } from '../../lib/formatters';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { PanelFold } from './PanelFold';
import { PanelRead } from './PanelRead';
import type { PanelPlace } from './types';

const ROWS = 6;
const COPIED_MS = 1600;

const GROUPS: Record<SentGroup['group'], string> = { always: 'ui:sent.always', asks: 'ui:talks.asks', results: 'ui:sent.results', rest: 'ui:sent.rest' };
const KINDS: Partial<Record<SentKind, string>> = {
  guide: 'ui:sent.guide', tools: 'ui:load.desc', skills: 'ui:sent.skills', result: 'ui:sent.results',
  answers: 'ui:sent.answers', thinking: 'ui:llm-input.chat.thinking-label', inputs: 'ui:sent.inputs', others: 'ui:sent.others',
};

interface Props { place: PanelPlace; go: (path: string) => void }

export function SentPanel({ place, go }: Props): ReactElement {
  const { t } = useTranslation();
  const { talkId, turnId } = place;
  if (!talkId) return <p className="panel-say">{t('ui:panels.pick')}</p>;
  const query = new URLSearchParams({ session_id: talkId, ...(turnId && { turn_id: turnId }) });
  return (
    <PanelRead<FirstCall> path={`/api/proxy-requests/first?${query}`} live={talkId} empty={t('ui:talks.turn.gone')}>
      {({ turn, callId }) => (turn === null ? null : callId === null ? (
        <>
          <Head nth={turn.nth} onGo={() => go(place.turnPath?.(turn.id) ?? '')} />
          <p>{t('ui:sent.none')}</p>
          <button type="button" className="panel-more" onClick={() => go('/settings#link')}>{t('ui:sent.link')}</button>
        </>
      ) : (
        <PanelRead<SentResponse> key={callId} path={sentPath(callId)} once empty="">
          {(sent) => (
            <>
              <Head nth={turn.nth} bytes={sent.groups.length > 0 ? sent.bytes : undefined} onGo={() => go(place.turnPath?.(turn.id) ?? '')} />
              {sent.groups.length === 0 && <p>{t('ui:talks.turn.gone')}</p>}
              {sent.groups.filter((g) => g.parts.length > 0).map((g) => (
                <PanelFold key={g.group} name={t(GROUPS[g.group])} value={textSize(g.bytes)}><Parts callId={callId} parts={g.parts} /></PanelFold>
              ))}
              {sent.images > 0 && <p>{t('ui:sent.images', { n: sent.images.toLocaleString() })}</p>}
            </>
          )}
        </PanelRead>
      ))}
    </PanelRead>
  );
}

const sentPath = (callId: string): string => `/api/proxy-requests/${encodeURIComponent(callId)}/sent`;

function Head({ nth, bytes, onGo }: { nth: number; bytes?: number; onGo: () => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="panel-pair">
      <button type="button" className="panel-more" onClick={onGo}>{t('ui:talks.turn.nth', { n: nth.toLocaleString() })}</button>
      {bytes !== undefined && <b>{textSize(bytes)}</b>}
    </div>
  );
}

function Parts({ callId, parts }: { callId: string; parts: SentPart[] }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const [all, setAll] = useState(false);
  const files = parts.filter((p) => p.kind === 'file');
  const fileNames = new Map(shortNames(files.map((p) => p.name ?? '')).map((name, i) => [files[i].id, name]));
  const nameOf = ({ id, kind, name, step }: SentPart): string => {
    if (kind === 'file') return hide.path(fileNames.get(id));
    if (kind === 'ask') return hide.input(name);
    if (step !== null) return `${t(`ui:talks.step.${step}`)} · ${hide.content(name)}`;
    return t(KINDS[kind]!);
  };
  // 남는 것이 하나면 「1개 더」 대신 그것을 보인다.
  const shown = all || parts.length <= ROWS + 1 ? parts : parts.slice(0, ROWS);
  return (
    <>
      {shown.map((part) => (hide.masked
        ? <div key={part.id} className="panel-fold"><div className="panel-pair"><span>{nameOf(part)}</span><small>{textSize(part.bytes)}</small></div></div>
        : <PanelFold key={part.id} name={nameOf(part)} value={textSize(part.bytes)}><Text path={`${sentPath(callId)}?part=${part.id}`} /></PanelFold>))}
      {parts.length > shown.length && <button type="button" className="panel-more" onClick={() => setAll(true)}>{t('ui:panels.more', { n: (parts.length - shown.length).toLocaleString() })}</button>}
    </>
  );
}

function Text({ path }: { path: string }): ReactElement {
  const { t } = useTranslation();
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (said === null) return undefined;
    const timer = setTimeout(() => setSaid(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const copy = (text: string): void => { navigator.clipboard.writeText(text).then(() => setSaid('ui:now.copied'), () => setSaid('ui:now.copy-failed')); };
  return (
    <PanelRead<SentText> path={path} once empty="">
      {({ text, more }) => (
        <>
          <code className="panel-text" tabIndex={0}>{text}</code>
          {more > 0 && <small>{t('ui:talks.step-body.cut', { n: more.toLocaleString(), count: more })}</small>}
          <button type="button" className="panel-more" onClick={() => copy(text)}>{t(said ?? 'ui:main.expand.copy')}</button>
        </>
      )}
    </PanelRead>
  );
}
