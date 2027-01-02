/**
 * components/panels/PanelRead.tsx — 패널의 읽기. 켜 있고 보이는 동안에만 읽는다.
 *
 * 패널을 닫거나 화면을 떠나면 읽던 것을 끊는다. 늦거나 실패해도 이 칸만 그렇게 보인다(lib/use-live-read).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchSessionSummary } from '../../lib/session-summary-api';
import { useLate } from '../../lib/use-late';
import { useLiveRead } from '../../lib/use-live-read';
import { LoadFailed } from '../LoadFailed';
import { useAwaited } from '../one-piece';

export interface PanelReadProps<T> {
  path: string;
  /** 새 기록이 오면 다시 읽나. 대화 id 를 주면 그 대화의 기록에만. */
  live?: true | string;
  /** 바뀌지 않는 답이다. 한 번 받으면 다시 읽지 않는다. */
  once?: true;
  /** 바뀌면 다시 읽는다. */
  moves?: number;
  /** 보일 것이 없을 때의 말. */
  empty: string;
  /** 보일 것이 없을 때의 말 아래에 두는 것. 원본이 정리된 대화에는 두지 않는다. */
  emptyFoot?: ReactNode;
  /** 보일 것이 없으면 null 을 준다. */
  children: (value: T) => ReactNode;
}

export function PanelRead<T>({ path, live, once, moves, empty, emptyFoot, children }: PanelReadProps<T>): ReactNode {
  const { t } = useTranslation();
  const [kept, setKept] = useState<{ path: string; value: T } | null>(null);
  const own = once && kept?.path === path ? kept : null;
  const { value: read, waiting, again } = useLiveRead<T>(own ? null : path, live, moves);
  useEffect(() => { if (once && read !== null) setKept({ path, value: read }); }, [once, path, read]);
  const value = own ? own.value : read;
  const late = useLate(waiting ? path : null);
  useAwaited(waiting);
  if (waiting) return <p className="panel-say" role="status">{late ? t('ui:panels.reading') : null}</p>;
  if (value === null) return <div className="panel-say"><LoadFailed onRetry={again} /></div>;
  return children(value) ?? (typeof live === 'string' ? <NoneInTalk key={live} talkId={live} empty={empty} foot={emptyFoot} /> : <><p className="panel-say">{empty}</p>{emptyFoot}</>);
}

/** 원본이 정리된 대화는 기록이 비어 있다. 없었다고 말하면 틀리므로, 비었을 때만 한 번 묻고 답이 올 때까지 말하지 않는다. */
function NoneInTalk({ talkId, empty, foot }: { talkId: string; empty: string; foot: ReactNode }): ReactNode {
  const { t } = useTranslation();
  const [cleaned, setCleaned] = useState<boolean | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    void fetchSessionSummary(talkId, ctrl.signal).then((facts) => { if (!ctrl.signal.aborted) setCleaned(Boolean(facts?.cleaned)); });
    return () => ctrl.abort();
  }, [talkId]);
  return <><p className="panel-say">{cleaned === null ? null : cleaned ? t('ui:talks.cleaned') : empty}</p>{cleaned === false && foot}</>;
}
