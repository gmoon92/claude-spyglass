/**
 * features/docs/DocsScreen.tsx — 「문서」(/docs, /docs/<번호>, /docs/<묶음>, /docs/<묶음>/<줄>)
 *
 * 읽는 것은 use-docs-feed, 세울 줄은 docs-rows, 말은 docs-words 가 정한다. 여기서는 주소와 고른 줄을 잇는다.
 * 호출 흐름: App.AppRoutes → <DocsScreen/> → PaneScreen.
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { PaneItem } from '../../components/pane/PaneList';
import { PaneScreen } from '../../components/pane/PaneScreen';
import { usePaneToast } from '../../components/pane/use-pane-toast';
import { useBack, useLeave, useStay } from '../../app/window/use-return';
import { historyPath } from '../../app/window/pages';
import { copyToClipboard } from '../../lib/clipboard';
import type { DocsHealthState } from '../../lib/docs-health-api';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { readView, useKept, viewKey } from '../../stores/view-store';
import { bringBack, putAway } from '../now/now-api';
import { USAGE_FAILED_PATH } from '../usage/usage-rows';
import { afterRows, askRows, copyRows, DOC_GROUPS, docOf, docsPath, goodRows, groupOfDoc, loadRows, neverRows, placeOf, ruledDocs, ruleRows, toolRows, type DocGroup, type DocsRow } from './docs-rows';
import { docsWords } from './docs-words';
import { useDocsFeed, type DocsFeed } from './use-docs-feed';

const COPIED_MS = 2_200;
/** 뺀 부탁. 서버의 다음 답에도 잠시 남아 있을 수 있어, 되돌리기 전까지 이 창에서 숨긴다. */
const DROPPED = viewKey('docs-dropped');
const droppedNow = (): string[] => (readView(DROPPED)?.value as string[] | undefined) ?? [];

/** 묶음의 줄. ready 는 다 읽었다는 뜻이다 — 그 전에는 「없음」이라고 하지 않는다. */
function rowsOf(group: DocGroup, { health, repeats, loaded, tools, effects }: DocsFeed, dropped: readonly string[], now: number): { rows: DocsRow[]; ready: boolean; failed: boolean } {
  const { data, status } = health;
  const done = (rows: DocsRow[], ...values: unknown[]): { rows: DocsRow[]; ready: boolean; failed: boolean } =>
    ({ rows, ready: !values.includes(undefined), failed: values.includes(null) });
  const docs = status === 'loading' ? undefined : data;
  switch (group) {
    case 'fix': {
      // 부탁이 먼저 와도 규칙을 기다린다 — 나중에 위에 끼어들면 줄이 밀린다.
      if (docs === undefined) return done([], undefined);
      const asks = repeats?.filling ? undefined : repeats;
      return done([...(docs ? ruleRows(docs) : []), ...askRows(asks?.rows ?? [], docs, new Set(dropped))], docs, asks);
    }
    case 'never': return done(docs ? neverRows(docs, now) : [], docs);
    case 'good': return done(docs ? goodRows(docs, now) : [], docs);
    case 'after': return done(docs && effects ? afterRows(ruledDocs(docs), effects) : [], docs, docs === null ? null : effects);
    case 'load': return done(loaded ? loadRows(loaded) : [], loaded);
    case 'tools': return done(tools ? toolRows(tools) : [], tools);
  }
}

/** 그 줄의 파일. 사본이 여럿이면 첫째다. */
const pathOf = (r: DocsRow): string | null => ('path' in r ? r.path : 'file' in r ? r.file : 'paths' in r ? r.paths[0] ?? null : null);

export function DocsScreen(): ReactElement {
  const { t, i18n } = useTranslation();
  const { pathname } = useLocation();
  const privacy = usePrivacyAlias();
  const keep = useStay();
  const leave = useLeave();
  const back = useBack();
  const [toast, notify] = usePaneToast();
  const [folding, setFolding] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [dropped = [], putDropped] = useKept<string[]>(DROPPED);

  const place = placeOf(pathname);
  const now = Date.now();
  type DocId = DocsFeed['docId'];
  const opened = (health: DocsHealthState, id: DocId): ReturnType<typeof docOf> => (id && health.data ? docOf(health.data, id, now) : null);
  const groupOf = (health: DocsHealthState, id: DocId): DocGroup | null => place.group ?? (health.status === 'loading' || id === undefined ? null : groupOfDoc(opened(health, id)));
  const feed = useDocsFeed(place.group === null ? place.id : null, (health, id) => {
    const group = groupOf(health, id);
    if (group !== 'good' || !health.data) return { group, goodDoc: null };
    return { group, goodDoc: Number(opened(health, id)?.id ?? goodRows(health.data, now)[0]?.id ?? NaN) || null };
  });
  const { health, docId, repeats, loaded, tools, effects, projects } = feed;
  const group = groupOf(health, docId);
  const { rows, ready, failed } = useMemo(
    () => (group ? rowsOf(group, feed, dropped ?? [], now) : { rows: [], ready: false, failed: false }),
    [group, health.data, health.status, repeats, loaded, tools, effects, dropped],
  );
  const copies = useMemo(() => (group === 'never' && health.data ? copyRows(health.data) : []), [group, health.data]);

  const asked = place.group === null ? opened(health, docId) : [...rows, ...copies].find((r) => r.id === place.id) ?? null;
  // 주소의 줄을 아직 못 찾았으면 다 읽을 때까지 다른 줄을 고르지 않는다 — 골랐다가 바뀌면 깜빡인다.
  const current = asked ?? (place.id === null || ready ? rows[0] ?? null : null);

  useEffect(() => {
    if (copied === null) return undefined;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const drop = (key: string): void => {
    const i = rows.findIndex((r) => 'key' in r && r.key === key);
    const at = repeats?.rows.find((r) => r.key === key)?.asks[0]?.at;
    if (i < 0 || at === undefined) return;
    const show = (): void => putDropped(droppedNow().filter((k) => k !== key));
    const hide = (): void => putDropped([...droppedNow(), key]);
    hide();
    const next = rows[i + 1] ?? rows[i - 1];
    keep(docsPath(next?.id ?? 'fix'));
    void putAway('repeat', key, at).then((ok) => {
      if (!ok) { show(); notify(t('ui:docs-view.drop-failed')); }
    });
    notify(t('ui:docs-view.drop-done'), () => {
      show();
      keep(docsPath(rows[i].id));
      void bringBack('repeat', key).then((ok) => {
        if (!ok) { hide(); notify(t('ui:now.back-failed')); }
      });
    });
  };

  const called = (projects ?? []).filter((p) => p.called > 0).sort((a, b) => b.called - a.called);
  const words = docsWords({
    t, lang: i18n.language, privacy, now, copied,
    topProject: called.length > 1 ? privacy.project(health.data?.project_alias_no?.[called[0].project], called[0].project) : null,
    act: {
      read: (sessionId, turnId) => leave(historyPath(sessionId, turnId)),
      drop,
      requests: () => leave(USAGE_FAILED_PATH),
      retry: feed.retry,
      copy: (id, text) => {
        const done = t('ui:docs-view.copied');
        void copyToClipboard(text, (label) => (label === done ? setCopied(id) : notify(t('ui:docs-view.copy-failed'))), done);
      },
    },
  });
  const itemOf = (r: DocsRow): PaneItem => { const { name, why } = words(r); return { id: r.id, name, why, copy: { path: pathOf(r) } }; };

  return (
    <>
      <PaneScreen
        groups={{
          value: group ?? 'fix',
          label: t('ui:docs-view.group-label'),
          options: DOC_GROUPS.map((value) => ({ value, label: t(`ui:docs-view.group.${value}`) })),
          onChange: (value) => keep(docsPath(value)),
        }}
        items={rows.map(itemOf)}
        selected={current?.id ?? null}
        onSelect={(id) => keep(docsPath(id))}
        detail={current && words(current).detail}
        onRemove={current && 'key' in current ? () => drop(current.key) : undefined}
        fold={copies.length > 0 ? {
          label: t('ui:docs-view.fold'),
          open: folding,
          onToggle: () => {
            setFolding(!folding);
            if (folding && current?.kind === 'copy') keep(docsPath('never'));
          },
          items: folding ? copies.map(itemOf) : [],
        } : undefined}
        empty={!ready || current ? undefined : failed
          ? { head: t('ui:docs-view.down.head'), action: { label: t('ui:docs-view.down.button'), run: feed.retry } }
          : { head: t(`ui:docs-view.empty.${group ?? 'fix'}`) }}
        back={back}
      />
      {toast}
    </>
  );
}
