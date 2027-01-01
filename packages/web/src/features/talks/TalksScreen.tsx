/**
 * features/talks/TalksScreen.tsx — 「대화」(/sessions, /sessions/<대화>[/all|raw|full])와 찾기(/find?q=&row=)
 *
 * 찾는 칸은 대화 목록 위에 있어 한 화면이 둘을 맡는다 — 따로 두면 글을 치는 사이에 칸을 잃는다.
 * 읽는 것은 use-talks, 줄은 talks-rows, 말은 talks-words, 「자세히」는 features/talk-history 가 정한다.
 * 호출 흐름: App.AppRoutes → <TalksScreen/> → PaneScreen.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { PaneScreen, type PaneDetail } from '../../components/pane/PaneScreen';
import { usePaneToast } from '../../components/pane/use-pane-toast';
import { SESSIONS_PATH, sessionPath } from '../../app/browse-route';
import { useBack, useLeave, useStay } from '../../app/window/use-return';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { copyToClipboard } from '../../lib/clipboard';
import { useDocsHealth, type DocsHealth } from '../../lib/docs-health-api';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useScreen, useScreenEffect } from '../../lib/screen-visible';
import { useAppStore } from '../../stores/app-store';
import { viewKey } from '../../stores/view-store';
import { docsPath } from '../docs/docs-rows';
import { historyPath } from '../talk-history/paths';
import { useOpenHistory, useTalkHistory } from '../talk-history/use-talk-history';
import { readFileHistory, readFoundOne } from './talks-api';
import { namesOf } from './talks-rows';
import { dayText, foundDetail, foundName, talkWords, type T } from './talks-words';
import { useFound, useRead, useTalks } from './use-talks';

export const FIND_PATH = '/find';
/** 글자마다 묻지 않고 잠깐 멈추면 찾는다. */
const TYPING_MS = 250;
const COPIED_MS = 2_200;
const NEAR_MAX = 5;

const findPath = (q: string, row?: string): string => `${FIND_PATH}?${new URLSearchParams(row === undefined ? { q } : { q, row }).toString()}`;

/** 주소의 대화. 「자세히」의 주소도 그 대화다. */
function talkIdOf(pathname: string): string | null {
  const m = /^\/sessions\/([^/]+)/.exec(pathname);
  try { return m ? decodeURIComponent(m[1]) : null; } catch { return null; }
}

export function TalksScreen(): ReactElement {
  const { t: translate, i18n } = useTranslation();
  const t = translate as T;
  const { pathname, search, key } = useLocation();
  const { visit } = useScreen();
  const privacy = usePrivacyAlias();
  const keep = useStay();
  const leave = useLeave();
  const back = useBack();
  const history = useTalkHistory();
  const [toast, notify] = usePaneToast();
  const focusSignal = useAppStore((s) => s.searchFocusSignal);
  const [copied, setCopied] = useState<string | null>(null);

  const params = new URLSearchParams(pathname === FIND_PATH ? search : '');
  const q = privacy.masked ? '' : (params.get('q') ?? '').trim();
  const openId = talkIdOf(pathname);
  const { found, more: moreFound, retry: retryFind } = useFound(q);
  const talks = useTalks(openId, q === '');
  // 찾은 것이 처음 올 때까지는 대화 목록을 그대로 둔다.
  const finding = q !== '' && found !== undefined;

  // 치는 중의 글. 주소에는 멈춘 뒤에 적는다.
  const [typed, setTyped] = useState<string | null>(null);
  const before = useRef(SESSIONS_PATH);
  if (pathname !== FIND_PATH) before.current = pathname;
  // 줄이나 메뉴를 눌러 옮겼으면 치던 말을 버린다. 남겨 두면 누른 것을 찾기가 덮는다.
  const finds = useRef(false);
  useBeforePaint(() => {
    if (!finds.current) setTyped(null);
    finds.current = false;
  }, [key, visit]);
  useScreenEffect(() => {
    if (typed === null) return undefined;
    const timer = setTimeout(() => {
      const next = typed.trim();
      if (next !== q) {
        finds.current = true;
        keep(next === '' ? before.current : findPath(next));
      }
      setTyped(next === typed ? null : typed);
    }, TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    if (copied === null) return undefined;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const [near, setNear] = useState<DocsHealth | null>(null);
  const none = finding && found !== null && found.rows.length === 0 && !found.filling;
  const nearDocs = none ? (near?.overview?.docs ?? []).filter((d) => d.name.toLowerCase().includes(q.toLowerCase())).slice(0, NEAR_MAX) : [];

  const row = finding ? found?.rows.find((r) => r.id === params.get('row')) ?? found?.rows[0] ?? null : null;
  const [again, setAgain] = useState(0);
  const one = useRead(row && row.kind !== 'file' ? viewKey('found', row.id) : null, readFoundOne(row?.id ?? ''), again);
  const fileHistory = useRead(row?.kind === 'file' ? viewKey('file-history', row.path) : null, readFileHistory(row?.path ?? ''), again);

  // 주소에 대화가 없으면 첫 줄이다. 새 대화가 위에 붙어도 보던 것을 그대로 둔다.
  const first = useRef<string | null>(null);
  const rows = talks.rows ?? [];
  if (openId) first.current = null;
  else if (!rows.some((r) => r.sessionId === first.current)) first.current = rows[0]?.sessionId ?? null;
  const talk = rows.find((r) => r.sessionId === (openId ?? first.current)) ?? null;
  const openHistory = useOpenHistory(talk?.sessionId ?? '');

  const input = {
    t, lang: i18n.language, now: Date.now(), copied,
    act: {
      read: (sessionId: string, turnId: string | null) => leave(historyPath(sessionId, turnId)),
      more: openHistory,
      copy: (key: string, text: string) => {
        const done = t('ui:now.copied');
        void copyToClipboard(text, (label) => (label === done ? setCopied(key) : notify(t('ui:now.copy-failed'))), done);
      },
    },
  };
  const searching = privacy.masked ? undefined : { value: typed ?? q, placeholder: t('ui:talks.search'), onChange: setTyped, focusSignal };
  const down = (run: () => void): { head: string; action: PaneDetail['action'] } => ({ head: t('ui:now.down.head'), action: { label: t('ui:now.down.button'), run } });

  if (finding) {
    const doc = nearDocs.find((d) => `doc:${d.id}` === params.get('row')) ?? nearDocs[0];
    const detail = row ? foundDetail(input, row, one, fileHistory, () => setAgain((n) => n + 1))
      : doc ? { head: doc.name, action: { label: t('ui:talks.near.button'), run: () => leave(docsPath(String(doc.id))) } } : null;
    return (
      <>
        <PaneScreen
          search={searching}
          items={nearDocs.length > 0 ? nearDocs.map((d) => ({ id: `doc:${d.id}`, name: d.name, why: t('ui:talks.near.why') }))
            : (found?.rows ?? []).map((r) => ({ id: r.id, name: foundName(r), why: t(`ui:talks.found.kind.${r.kind}`), copy: r.kind === 'file' ? { path: r.path } : { id: r.sessionId } }))}
          selected={row?.id ?? (doc ? `doc:${doc.id}` : null)}
          onSelect={(id) => keep(findPath(q, id))}
          detail={detail}
          rest={moreFound ? { label: t('ui:talks.more'), run: moreFound } : found?.filling && found.rows.length > 0 ? { label: t('ui:talks.filling'), run: retryFind } : undefined}
          empty={found === null ? down(retryFind) : found.filling ? { head: t('ui:talks.filling') }
            : { head: t('ui:talks.none.head'), todo: found.from === null ? undefined : t('ui:talks.none.todo', { day: dayText(found.from, input.now, i18n.language) }) }}
          back={back}
        />
        {toast}
        {none ? <NearDocs onRead={setNear} /> : null}
      </>
    );
  }

  const names = namesOf(rows);
  // 다른 대화를 대신 보이면 그 답을 이 대화의 답으로 읽는다.
  const absent = talks.absent === 'down' ? down(talks.retry) : talks.absent === 'gone' ? { head: t('ui:talks.gone.head') } : null;
  const words = talkWords({ ...input, privacy, left: talks.left });
  return (
    <>
      <PaneScreen
        search={searching}
        items={rows.map((r) => ({ id: r.sessionId, name: privacy.masked ? (r.aliasNo === null ? privacy.project(r.projectAliasNo, r.project) : privacy.session(r.aliasNo, r.name)) : names.get(r.sessionId)!.trim().replace(/\s+/g, ' '), why: words(r).why, copy: { id: r.sessionId } }))}
        selected={talk?.sessionId ?? null}
        onSelect={(id) => keep(sessionPath(id))}
        detail={history.on ? history.detail : talk ? words(talk).detail : absent}
        rest={talks.more ? { label: t('ui:talks.more'), run: talks.more } : talks.filling ? { label: t('ui:talks.filling'), run: talks.retry } : undefined}
        empty={history.on || talks.rows === undefined ? undefined : talks.rows === null ? down(talks.retry) : talks.filling ? { head: t('ui:talks.filling') } : { head: t('ui:talks.empty.head'), todo: t('ui:talks.empty.todo') }}
        back={history.on ? history.back : back}
      />
      {toast}
    </>
  );
}

/** 찾은 것이 없을 때만 문서의 이름을 읽는다. */
function NearDocs({ onRead }: { onRead: (data: DocsHealth | null) => void }): null {
  const { data } = useDocsHealth({}, 'docs');
  useEffect(() => onRead(data), [data]);
  return null;
}
