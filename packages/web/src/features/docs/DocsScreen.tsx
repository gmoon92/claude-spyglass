/**
 * features/docs/DocsScreen.tsx — 「문서」
 *
 *   /docs                      한눈: 또 나온 일과 문서의 결
 *   /docs?again=<번호>&day=    「또」 하나. day 가 있으면 그날을 밝힌다
 *   /docs/<번호>?day=          문서 하나. day 가 있으면 그날의 부탁만 보인다
 *   /docs?view=trim            두 번째 보기 「다듬기」
 *   /docs?hooks=1              훅·도구별 시간과 토큰을 크게 연 판
 *   그 밖의 /docs/…            옛 묶음의 주소. 한눈으로 보낸다
 *
 * 한눈과 상세들은 한 번 읽은 목록을 함께 쓴다. 돌아오면 보던 자리다.
 * 호출 흐름: App.AppRoutes → <DocsScreen/> → DocsHome · AgainDetail · DocDetail · HookToolsBoard.
 */
import { useRef, type ReactElement } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { againPath } from '../../app/browse-route';
import { useLeave, useReturn, useStay } from '../../app/window/use-return';
import { HookToolsBoard } from '../../components/panels/hook-tools/HookToolsBoard';
import { usePaneToast } from '../../components/pane/use-pane-toast';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { useTheme } from '../../themes/theme-store';
import { AgainDetail } from './again/AgainDetail';
import { useAgain, useAgainActs } from './again/use-again';
import { DocDetail } from './DocDetail';
import { DocsHome } from './DocsHome';
import { TrimScreen } from './trim/TrimScreen';
import { DOCS_BASE, docsPath, docsView } from '../../lib/docs-path';
import './docs.css';

const docPath = (id: number, day?: string | null): string => `${docsPath(id)}${day ? `?${new URLSearchParams({ day })}` : ''}`;

export function DocsScreen(): ReactElement {
  const { pathname, search } = useLocation();
  const leave = useLeave();
  if (docsView(pathname, search) === 'trim') return <TrimScreen go={leave} />;
  const doc = /^\/docs\/(\d+)\/?$/.exec(pathname)?.[1];
  return doc !== undefined || pathname.replace(/\/$/, '') === DOCS_BASE ? <DocsScene doc={doc === undefined ? null : Number(doc)} /> : <Navigate to={DOCS_BASE} replace />;
}

function DocsScene({ doc }: { doc: number | null }): ReactElement {
  const { search } = useLocation();
  const { attributes } = useTheme();
  const leave = useLeave();
  const stay = useStay();
  const from = useReturn();
  const [toast, notify] = usePaneToast();
  const feed = useAgain();
  const acts = useAgainActs(notify);

  const query = new URLSearchParams(search);
  const id = doc === null ? query.get('again') : null;
  const hooks = doc === null && id === null && query.has('hooks');
  const home = doc === null && id === null && !hooks;
  const day = query.get('day');

  const body = useRef<HTMLDivElement>(null);
  const top = useRef(0);
  useBeforePaint(() => { if (body.current) body.current.scrollTop = home ? top.current : 0; }, [id, doc, hooks]);

  const close = (): void => (from ? from.back() : stay(DOCS_BASE));
  return (
    <div ref={body} className="docs kit" onScroll={(e) => { if (home) top.current = e.currentTarget.scrollTop; }} {...attributes}>
      {doc !== null
        ? <DocDetail key={doc} id={doc} day={day} recorded={feed.value?.recorded_from ?? null} notify={notify} onDay={(on) => stay(docPath(doc, on))} onDoc={(to) => leave(docPath(to))} onMoved={(to) => stay(docPath(to))} onClose={close} />
        : hooks
        ? <HookToolsBoard onClose={close} />
        : id === null
        ? <DocsHome feed={feed} acts={acts} onAgain={(row, on) => leave(againPath(row.id, on))} onDoc={(to, on) => leave(docPath(to, on))} />
        : <AgainDetail key={id} id={id} day={day} feed={feed} acts={acts} onDay={(on) => stay(againPath(id, on))} onClose={close} />}
      {toast}
    </div>
  );
}
