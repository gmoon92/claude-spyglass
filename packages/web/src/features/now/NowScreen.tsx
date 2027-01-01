/**
 * features/now/NowScreen.tsx — 첫 화면 「지금」(/). 내가 지금 무엇을 하면 되나
 *
 * 값은 now-store 에서 본다(읽는 것은 AppShell 의 use-now-feed). 줄의 차례는 now-rows, 말은 now-words 가 정한다.
 * 호출 흐름: App.AppRoutes → <NowScreen/> → PaneScreen.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { NowAwayKind, NowLeft } from '@spyglass/types';
import { PaneScreen, type PaneDetail } from '../../components/pane/PaneScreen';
import { usePaneToast } from '../../components/pane/use-pane-toast';
import { useBack, useLeave } from '../../app/window/use-return';
import { historyPath } from '../../app/window/pages';
import { ROUTE_PATHS } from '../../app/app-mode-route';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { copyToClipboard } from '../../lib/clipboard';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { readRereadingStale } from '../../lib/reread-stale';
import { useScreen, useScreenEffect } from '../../lib/screen-visible';
import { useKept, viewKey } from '../../stores/view-store';
import { bringBack, fetchLeft, putAway } from './now-api';
import { foldRows, followRow, freshRows, leaveRows, mergeRows, notAway, settleRows, type FoldRow, type NowRow } from './now-rows';
import { useNowStore, type NowBlank } from './now-store';
import { nowWords } from './now-words';

/** 하다 만 일은 디스크에서 처음 읽을 때 1초 넘게 걸린다. 첫 줄이 다 뜬 뒤에 읽는다. */
const LEFT_AFTER_MS = 1_000;
/** 하다 만 일을 못 읽었을 때 다시 읽는 간격. */
const LEFT_RETRY_MS = 5_000;
const COPIED_MS = 2_200;
const LEFT_VIEW = viewKey('now-left');

const HOOKS_PATH = `${ROUTE_PATHS.settings}#hooks`;
const BLANK_KEYS: Record<NowBlank, { head: string; button?: string }> = {
  first: { head: 'ui:now.first.head', button: 'ui:now.first.button' },
  ready: { head: 'ui:now.first.head-connected' },
  cut: { head: 'ui:now.cut.head', button: 'ui:now.cut.button' },
  down: { head: 'ui:now.down.head', button: 'ui:now.down.button' },
};

export function NowScreen(): ReactElement {
  const { t, i18n } = useTranslation();
  const privacy = usePrivacyAlias();
  const navigate = useNavigate();
  const leave = useLeave();
  const back = useBack();
  const { visit, visible } = useScreen();
  const [toast, notify] = usePaneToast();
  const { data, blank, away, refresh } = useNowStore();
  const [left, putLeft] = useKept<NowLeft[]>(LEFT_VIEW);

  const [rows, setRows] = useState<NowRow[]>(() => (data ? freshRows(data.waiting.filter(notAway(away))) : []));
  const [all, setAll] = useState(false);
  const [fold, setFold] = useState<FoldRow[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filled, setFilled] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<{ key: string; note: string; just: boolean } | null>(null);

  const seenVisit = useRef<number | null>(null);
  useBeforePaint(() => {
    if (!data || !visible) return;
    const waiting = data.waiting.filter(notAway(away));
    const opened = seenVisit.current !== visit;
    seenVisit.current = visit;
    // 다시 연 화면은 서버의 차례로 세운다. 보던 줄은 이어졌더라도 남긴다.
    const kept = rows.filter((r) => r.item.key === selected && !waiting.some((w) => w.sessionId === r.item.sessionId));
    const next = mergeRows(opened ? [...freshRows(waiting, all), ...kept] : rows, waiting, data, away);
    setRows(next);
    setSelected(followRow(rows, next, selected));
  }, [data, away, visit, visible]);

  // 목록에서 빠진 물음은 답한 것일 수도, 30분이 지나 하다 만 일로 옮겨 간 것일 수도 있다. 물어보고 정한다.
  const checking = rows.filter((r) => r.state === 'checking').map((r) => r.item.key).join();
  useScreenEffect(() => {
    if (!checking) return undefined;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (): Promise<void> => {
      const found = await fetchLeft(ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (!found) { timer = setTimeout(() => void ask(), LEFT_RETRY_MS); return; }
      putLeft(found);
      setRows((was) => settleRows(was, found));
    };
    void ask();
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [checking]);

  useScreenEffect(() => {
    if (!data || blank) return undefined;
    const ctrl = new AbortController();
    const timer = setTimeout(() => void readRereadingStale((onNote) => fetchLeft(ctrl.signal, onNote), putLeft, ctrl.signal), LEFT_AFTER_MS);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [data === null, blank, visit]);

  // 펼쳐 둔 줄은 그대로 두고, 늦게 온 하다 만 일만 아래에 붙인다.
  const folded = data ? foldRows(data, left ?? [], away, rows) : [];
  useEffect(() => {
    if (!left) return;
    setFold((open) => open && [...open, ...folded.filter((f) => !open.some((o) => o.sessionId === f.sessionId))]);
  }, [left, rows]);

  useEffect(() => {
    if (!copied?.just) return undefined;
    const timer = setTimeout(() => setCopied({ ...copied, just: false }), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  if (blank === undefined || (!data && !blank)) return <div className="pane pane--alone" data-now="loading" />;
  if (blank) {
    const { head, button } = BLANK_KEYS[blank];
    const action = button ? { label: t(button), run: blank === 'down' ? refresh : () => navigate(HOOKS_PATH) } : undefined;
    return <PaneScreen items={[]} selected={null} onSelect={() => undefined} detail={null} empty={{ head: t(head), action, alone: true }} />;
  }

  const shown = rows.filter((r) => !r.hidden);
  const open = fold?.filter(notAway(away)).filter((f) => !rows.some((r) => r.item.sessionId === f.sessionId)) ?? null;
  const lines = [...shown.map((r) => r.item), ...(open ?? [])];
  const current = lines.find((x) => x.key === selected) ?? lines[0] ?? null;

  const select = (key: string | null): void => {
    setRows((was) => leaveRows(was, key));
    setSelected(key);
    setCopied(null);
  };
  const remove = ({ kind, key, at }: { kind: NowAwayKind; key: string; at: number }): void => {
    const i = lines.findIndex((x) => x.key === key || x === current);
    const was = rows;
    const hide = (): void => {
      select((lines[i + 1] ?? lines[i - 1])?.key ?? null);
      useNowStore.setState((s) => ({ away: { ...s.away, [key]: at } }));
    };
    hide();
    const undo = (): void => {
      useNowStore.setState((s) => ({ away: Object.fromEntries(Object.entries(s.away).filter(([k]) => k !== key)) }));
      // 있던 자리로 되돌린다.
      setRows(was);
      setSelected(selected);
    };
    void putAway(kind, key, at).then((ok) => {
      if (!ok) { undo(); notify(t('ui:now.away-failed')); }
    });
    notify(t('ui:now.away-done'), () => {
      undo();
      void bringBack(kind, key).then((ok) => {
        if (ok) refresh();
        else { hide(); notify(t('ui:now.back-failed')); }
      });
    });
  };

  const words = nowWords({
    t, lang: i18n.language, privacy, now: Date.now(), filled, copied,
    act: {
      read: (sessionId, turnId) => leave(historyPath(sessionId, turnId)),
      putAway: remove,
      fill: (key, value) => setFilled((was) => ({ ...was, [key]: value })),
      copy: (key, text, note) => {
        const done = t('ui:now.copied');
        void copyToClipboard(text, (label) => (label === done ? setCopied({ key, note, just: true }) : notify(t('ui:now.copy-failed'))), done);
      },
    },
  });
  // 가리면 이름이 모두 같은 글이 되어 줄을 가려낼 수 없다. 프로젝트 번호로 대신한다.
  const nameOf = (x: { name: string | null; project: string; projectAliasNo: number | null }): string =>
    (x.name && !privacy.masked ? x.name : privacy.project(x.projectAliasNo, x.project));
  const nextUp = shown.find((r) => r.state === 'live' && r.item.key !== current?.key)?.item.key ?? null;
  const wordsOf = ({ item, state, left: asked }: NowRow): { why: string; detail: PaneDetail } => {
    if (state === 'again') return { why: t('ui:now.again'), detail: { head: t('ui:now.again'), action: { label: t(nextUp ? 'ui:now.next' : 'ui:now.close'), run: () => select(nextUp) } } };
    if (state === 'gone') return { why: t('ui:now.gone'), detail: { head: t('ui:now.gone') } };
    return asked ? words.folded(asked) : words.waiting(item);
  };
  const currentRow = shown.find((r) => r.item === current);
  const detail = !current ? null : currentRow ? wordsOf(currentRow).detail : words.folded(current as FoldRow).detail;
  const putAwayCurrent = (): void => {
    if (currentRow?.state === 'again' || currentRow?.state === 'gone') select(nextUp);
    else if (current) remove(currentRow?.left ?? current);
  };

  return (
    <>
      <PaneScreen
        items={shown.map((r) => ({ id: r.item.key, name: nameOf(r.item), why: wordsOf(r).why, copy: { id: r.item.sessionId } }))}
        selected={current?.key ?? null}
        onSelect={select}
        detail={detail}
        onRemove={putAwayCurrent}
        rest={rows.length > shown.length ? { label: t('ui:now.rest', { n: rows.length - shown.length }), run: () => { setAll(true); setRows(rows.map((r) => ({ ...r, hidden: false }))); } } : undefined}
        fold={folded.length > 0 || open ? {
          label: t('ui:now.fold'),
          open: open !== null,
          onToggle: () => setFold(open ? null : folded),
          items: (open ?? []).map((f) => ({ id: f.key, name: nameOf(f), why: words.folded(f).why, copy: { id: f.sessionId } })),
        } : undefined}
        empty={{ head: t('ui:now.none'), alone: true }}
        back={back}
      />
      {toast}
    </>
  );
}
