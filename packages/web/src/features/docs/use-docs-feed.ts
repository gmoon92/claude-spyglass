/**
 * features/docs/use-docs-feed.ts — 「문서」의 묶음이 쓰는 값을 읽는다
 *
 * 보는 묶음의 것만 읽는다. 지난 값이 있으면 첫 그림부터 그것을 주고 새 답이 오면 바꾼다(stores/view-store).
 * 값: 아직 모르면 undefined, 한 번도 못 읽었으면 null.
 *
 * 호출 흐름: DocsScreen → useDocsFeed(묶음, 고른 문서) → /api/docs-health · /api/repeats · /api/instructions/at-start · /api/tool-stats.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { RepeatsResponse } from '@spyglass/types';
import { docRowsById, useDocsHealth, type DocsHealthState } from '../../lib/docs-health-api';
import { fetchDocEffect, fetchDocProjects, useOldDocName, type DocEffect, type ProjectCompareRow } from '../../lib/docs-health-cases-api';
import { noteAnswer, noteBusy, readRereadingStale, type OnNote } from '../../lib/reread-stale';
import { useScreenEffect } from '../../lib/screen-visible';
import { readView, useKept, viewKey } from '../../stores/view-store';
import type { ToolStatRow } from '../dashboard/tool-stats-sort';
import { fetchProjectToolStats } from '../meta-docs/tool-stats-fetcher';
import { ruledDocs, type DocGroup, type RuleAtStart } from './docs-rows';

const TIMEOUT_MS = 20_000;
/** 지난 기록을 담는 동안 되풀이한 부탁을 다시 물을 간격. */
const FILLING_MS = 5_000;
const MONTH_MS = 30 * 24 * 60 * 60_000;

type Read<T> = (signal: AbortSignal, onNote: OnNote) => Promise<T | null>;

async function get<T>(path: string, signal: AbortSignal, onNote: OnNote): Promise<T | null> {
  try {
    const res = await fetch(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) { await noteBusy(res, onNote); return null; }
    const json = (await res.json()) as { success?: boolean; data?: T };
    noteAnswer(json, onNote);
    return json.success && json.data ? json.data : null;
  } catch {
    return null;
  }
}

const readRepeats: Read<RepeatsResponse> = async (signal, onNote) => {
  const data = await get<RepeatsResponse>('/api/repeats', signal, onNote);
  if (data?.filling) onNote({ retryAfterMs: FILLING_MS });
  return data;
};
const readLoaded: Read<RuleAtStart[]> = (signal, onNote) => get('/api/instructions/at-start', signal, onNote);
const readTools: Read<ToolStatRow[]> = (signal) =>
  fetchProjectToolStats({ project: null, from: Date.now() - MONTH_MS, signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });

/** view 가 null 이면 읽지 않는다. */
function useRead<T>(view: string | null, read: Read<T>, asked: number): T | null | undefined {
  const [value, put] = useKept<T>(view ?? '');
  const latest = useRef(read);
  latest.current = read;
  useScreenEffect(() => {
    if (view === null) return undefined;
    const ctrl = new AbortController();
    void readRereadingStale((onNote) => latest.current(ctrl.signal, onNote), put, ctrl.signal);
    return () => ctrl.abort();
  }, [view, asked]);
  return value;
}

/** 주소의 번호가 가리키는 문서의 번호. 목록에 없으면 지워진 사본의 번호일 수 있어 서버에 묻는다. 답을 기다리면 undefined, 모르는 번호면 null. */
function useDocId(asked: string | null, { data }: DocsHealthState): string | null | undefined {
  const docs = data?.overview?.docs;
  const listed = useMemo(() => !asked || !docs || docRowsById(docs).has(Number(asked)), [asked, docs]);
  const old = useOldDocName(listed ? null : Number(asked));
  if (listed) return asked;
  if (!old) return old;
  const doc = docs?.find((d) => d.kind === old.kind && d.name === old.name);
  return doc ? String(doc.id) : null;
}

/** 문서 번호 → 고친 결과. 고친 적이 없으면 null, 못 읽었으면 번호가 없다. */
type DocEffects = Record<number, DocEffect | null>;

export interface DocsFeed {
  health: DocsHealthState;
  /** 번호로 연 문서. useDocId 를 본다. */
  docId: string | null | undefined;
  repeats: RepeatsResponse | null | undefined;
  loaded: RuleAtStart[] | null | undefined;
  tools: ToolStatRow[] | null | undefined;
  effects: DocEffects | null | undefined;
  projects: ProjectCompareRow[] | null | undefined;
  retry: () => void;
}

/**
 * @param openId 주소에 적힌 문서 번호.
 * @param look   문서 건강의 답으로 정한 묶음(아직 모르면 null)과, 고른 잘 불린 문서의 번호.
 */
export function useDocsFeed(openId: string | null, look: (health: DocsHealthState, docId: string | null | undefined) => { group: DocGroup | null; goodDoc: number | null }): DocsFeed {
  const [asked, setAsked] = useState(0);
  // 기간을 주지 않는다 — 서버가 미리 세어 두는 기본 30일을 그대로 쓴다.
  const health = useDocsHealth({}, 'docs');
  const docId = useDocId(openId, health);
  const { group: open, goodDoc } = look(health, docId);
  const ruled = useMemo(() => (open === 'after' && health.data ? ruledDocs(health.data).map((d) => d.id) : []), [open, health.data]);

  const repeats = useRead(open === 'fix' ? viewKey('docs-repeats') : null, readRepeats, asked);
  const loaded = useRead(open === 'load' ? viewKey('docs-loaded') : null, readLoaded, asked);
  const tools = useRead(open === 'tools' ? viewKey('docs-tools') : null, readTools, asked);
  const effectsView = viewKey('docs-effects', ...ruled);
  const effects = useRead<DocEffects>(ruled.length > 0 ? effectsView : null, async (signal) => {
    // 이번에 못 읽은 문서는 지난 결과를 그대로 둔다.
    const found: DocEffects = { ...(readView(effectsView)?.value as DocEffects | undefined) };
    // 문서마다 앞뒤 기록을 세므로 한꺼번에 묻지 않는다.
    for (const id of ruled) {
      const r = await fetchDocEffect(id, null, signal);
      if (signal.aborted) return null;
      if (r.kind === 'ready') found[id] = r.data;
    }
    return Object.keys(found).length > 0 ? found : null;
  }, asked);
  const projects = useRead<ProjectCompareRow[]>(goodDoc === null ? null : viewKey('docs-projects', goodDoc), async (signal) => {
    const r = await fetchDocProjects(goodDoc!, {}, signal);
    return r.kind === 'ready' ? r.data : null;
  }, asked);

  const { refresh } = health;
  const retry = useCallback(() => { refresh(); setAsked((n) => n + 1); }, [refresh]);
  return { health, docId, repeats, loaded, tools, projects, retry, effects: open === 'after' && health.data && ruled.length === 0 ? {} : effects };
}
