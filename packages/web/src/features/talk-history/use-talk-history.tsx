/**
 * features/talk-history/use-talk-history.tsx — 대화의 「자세히」. 내가 한 부탁, 원본, 대화 길이 가운데 하나를 상세로 준다
 *
 * 왼쪽 목록은 대화 목록 그대로라 화면이 아니라 상세의 값만 준다. 무엇을 보일지는 주소에만 둔다 — 대화를 바꿔도 펼친 부탁이 새지 않는다.
 * 부탁의 글과 펼친 단계를 먼저 읽고, 느린 「한 일」은 그 뒤에 읽는다. 늦게 채워져도 줄의 높이가 같아 움직이지 않는다.
 *
 * 호출 흐름: 대화 화면(features/talks) → useTalkHistory() → PaneScreen 의 detail · back. 대화 상세의 「자세히」 → useOpenHistory(id).
 */
import { useCallback, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import type { TalkAsksResponse, TalkDidResponse, TalkLengthResponse, TalkRawResponse } from '@spyglass/types';
import { sessionPath } from '../../app/browse-route';
import { useBack, useStay } from '../../app/window/use-return';
import { PaneBars, PaneCode } from '../../components/pane/PaneMiddle';
import { PaneRows } from '../../components/pane/PaneRows';
import type { PaneDetail, PaneLink } from '../../components/pane/PaneScreen';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { readRereadingStale } from '../../lib/reread-stale';
import { useScreenEffect } from '../../lib/screen-visible';
import { readView, useKept, viewKey } from '../../stores/view-store';
import { readAsks, readDid, readLength, readRaw, readSteps, type Read, type Steps } from './history-api';
import { askRows, lengthWords, openAsk, rawWords, type T } from './history-words';
import { historyPath, historyPlace, lengthPath, rawPath, type HistoryTab } from './paths';

/** 대화 상세의 「자세히」로 열었다는 표시. 그러면 돌아가는 곳은 떠나온 화면이 아니라 그 대화의 마지막 답이다. */
interface Inside { inside?: boolean }

export function useOpenHistory(sessionId: string): () => void {
  const navigate = useNavigate();
  const { state } = useLocation();
  return useCallback(() => navigate(historyPath(sessionId), { replace: true, state: { ...(state as object | null), inside: true } }), [navigate, state, sessionId]);
}

/** 읽은 값. 아직이면 undefined, 한 번도 읽지 못했으면 null. 다시 읽는 동안과 다시 읽지 못했을 때는 보던 값을 준다. */
function useRead<V>(kind: string, parts: readonly string[] | null, load: () => Read<V>, again: number, wait = false): V | null | undefined {
  const key = viewKey(kind, ...(parts ?? []));
  const [value, put] = useKept<V>(key);
  useScreenEffect(() => {
    if (!parts || wait) return undefined;
    const ctrl = new AbortController();
    const read = load();
    void readRereadingStale((onNote) => read(ctrl.signal, onNote), put, ctrl.signal);
    return () => ctrl.abort();
  }, [key, parts === null || wait, again]);
  return parts ? value : undefined;
}

/** 이 화면의 주소가 아니면 detail 이 null 이고 on 이 false 다. 읽는 중이면 on 이 true 이고 detail 이 null 이다. */
export function useTalkHistory(): { on: boolean; detail: PaneDetail | null; back: PaneLink | undefined } {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const privacy = usePrivacyAlias();
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  const stay = useStay();
  const from = useBack();
  const [again, setAgain] = useState(0);

  const place = historyPlace(pathname);
  const id = place?.sessionId ?? '';
  const on = (tab: HistoryTab): boolean => place?.tab === tab;
  const turn = place?.turn ?? null;
  const asks = useRead<TalkAsksResponse>('history-asks', on('all') ? [id] : null, () => readAsks(id), again);
  const steps = useRead<Steps>('history-steps', turn === null ? null : [id, turn], () => readSteps(id, turn!), again);
  // 한 번 읽은 뒤에는 기다리지 않는다. 기다리면 다른 부탁을 펼칠 때마다 다시 읽는다.
  const didKnown = readView(viewKey('history-did', id)) !== undefined;
  const didWaits = !didKnown && (asks == null || (turn !== null && steps === undefined));
  const did = useRead<TalkDidResponse>('history-did', on('all') ? [id] : null, () => readDid(id), again, didWaits);
  const length = useRead<TalkLengthResponse>('history-length', on('full') ? [id] : null, () => readLength(id), again);
  const raw = useRead<TalkRawResponse>('history-raw', on('raw') ? [id] : null, () => readRaw(id), again);

  if (!place) return { on: false, detail: null, back: undefined };

  const inside = (state as Inside | null)?.inside === true;
  const toAnswer: PaneLink = {
    label: t('ui:history.back'),
    run: () => navigate(sessionPath(id), { replace: true, state: { ...(state as object | null), inside: undefined } }),
  };
  const tabs: readonly [HistoryTab, string, string][] = [['all', 'ui:history.asks.head', historyPath(id)], ['raw', 'ui:history.raw.head', rawPath(id)], ['full', 'ui:history.length.link', lengthPath(id)]];
  const links = tabs.filter(([tab]) => tab !== place.tab).map(([, name, path]) => ({ label: t(name), run: () => stay(path) }));

  const shown = (): PaneDetail | null => {
    const value = { all: asks, raw, full: length }[place.tab];
    if (value === undefined) return null;
    if (value === null) return { head: t('ui:history.down.head'), action: { label: t('ui:history.down.button'), run: () => setAgain((n) => n + 1) }, links };
    const top = <FromTop tab={place.tab} />;
    if (place.tab === 'raw') {
      const { text } = raw!;
      return { ...rawWords(t, raw!), middle: <>{top}{text === null ? null : <PaneCode text={privacy.content(text)} />}</>, links };
    }
    if (place.tab === 'full') {
      const { bars } = length!;
      const chart = bars.length > 1 ? <PaneBars values={bars} label={t('ui:history.length.link')} from={t('ui:history.length.from')} to={t('ui:history.length.to')} /> : null;
      return { ...lengthWords(t, length!), middle: <>{top}{chart}</>, links };
    }
    const { rows } = asks!;
    if (rows.length === 0) return { head: t('ui:history.asks.none'), todo: t('ui:history.asks.none-why'), links };
    const list = askRows({ t, privacy, asks: rows, did: did?.did ?? {}, open: openAsk(rows, turn, steps), steps, go: (ask) => stay(historyPath(id, ask)) });
    return { head: t('ui:history.asks.head'), middle: <>{top}<PaneRows rows={list} /></>, links };
  };
  return { on: true, detail: shown(), back: inside || !from ? toAnswer : from };
}

/** 다른 것을 열면 맨 위에서 시작한다. PaneRows 가 펼친 줄을 데려오는 것보다 먼저 돌아야 해서 그 앞에 놓는다. */
function FromTop({ tab }: { tab: HistoryTab }): ReactElement {
  const at = useRef<HTMLSpanElement>(null);
  const was = useRef<HistoryTab | null>(null);
  useBeforePaint(() => {
    // 숨겼다가 다시 보일 때도 돌므로, 보던 자리를 지키려면 바뀐 때만 옮긴다.
    if (was.current === tab) return;
    was.current = tab;
    const el = at.current?.closest('.pane-detail');
    if (el) el.scrollTop = 0;
  }, [tab]);
  return <span ref={at} hidden />;
}
