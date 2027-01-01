/**
 * features/docs/docs-rows.ts — 「문서」의 묶음마다 세울 줄(순수)
 *
 * 줄의 id 가 곧 주소의 꼬리다. 카탈로그에 있는 문서는 번호(/docs/12), 번호가 없는 것은 묶음/이름이다(/docs/tools/Bash).
 * 한 문서는 고칠 것·안 불린 문서·잘 불린 문서 가운데 한 곳에만 있어, 번호만으로 묶음이 정해진다. 「고친 뒤」는 겹칠 수 있어 번호로 열지 않는다.
 *
 * 호출 흐름: DocsScreen → placeOf(주소) → ruleRows · askRows · neverRows · copyRows · goodRows · loadRows · afterRows · toolRows → docs-words.
 */
import type { Repeat } from '@spyglass/types';
import { distinctRules, docPathOf, docRowsById, missedRuleHits, type DocHealthRow, type DocsHealth, type RuleHit } from '../../lib/docs-health-api';
import type { DocEffect } from '../../lib/docs-health-cases-api';
import type { ToolStatRow } from '../dashboard/tool-stats-sort';

export const DOC_GROUPS = ['fix', 'never', 'good', 'load', 'after', 'tools'] as const;
export type DocGroup = (typeof DOC_GROUPS)[number];

export interface RuleRow { kind: 'rule'; id: string; doc: string; often: boolean; total: number; missed: number; commands: string[]; file: string | null; sentence: string; last: { sessionId: string; turnId: string } | null }
export interface RepeatRow { kind: 'repeat'; id: string; key: string; asks: string[]; lastAt: number }
export interface UncalledRow { kind: 'uncalled'; id: string; key: string; doc: string; ask: string; sometimes: boolean; path: string | null }
/** 에이전트와 스킬의 이름이 같을 때만 종류를 붙인다. */
export const DOC_KINDS = ['agent', 'skill', 'command'] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export interface NeverRow { kind: 'never'; id: string; doc: string; type: DocKind | null; why: 'differs' | 'blank' | 'unused'; paths: string[]; firstSeenAt: number | null; lastCalledAt: number | null }
export interface GoodRow { kind: 'good'; id: string; doc: string; type: DocKind | null; calls: number; path: string | null }
/** 아직 지켜보는 문서. 목록에는 없고 주소로만 열린다. */
export interface FreshRow { kind: 'fresh'; id: string; doc: string; type: DocKind | null; path: string | null }
/** 작업 복사본에만 있는 문서. 이름만 안다. */
export interface CopyRow { kind: 'copy'; id: string; doc: string }
export interface LoadRow { kind: 'load'; id: string; name: string; path: string; sessions: number; since: number }
export interface AfterRow { kind: 'after'; id: string; doc: string; path: string | null; effect: DocEffect }
/** 결과를 못 읽은 문서. 빼면 견줄 것이 없는 문서와 구별되지 않는다. */
export interface UnreadRow { kind: 'unread'; id: string; doc: string; path: string | null }
export interface ToolRow { kind: 'tool'; id: string; name: string; /** 이름을 줄였을 때의 본디 이름. */ full: string | null; calls: number; failures: number; fails: 'often' | 'sometimes' | 'rarely'; usualMs: number | null }
export type DocsRow = RuleRow | RepeatRow | UncalledRow | NeverRow | GoodRow | FreshRow | CopyRow | LoadRow | AfterRow | UnreadRow | ToolRow;

export interface RuleAtStart { path: string; sessions: number; since: number }

const DAY = 24 * 60 * 60_000;
/** 이만큼은 지켜본 뒤에 안 불린다고 말한다. */
const WATCH_MS = 14 * DAY;
/** 「자주」라고 말하려면 이보다 많이 쓰였고, 셋에 하나 넘게 지나쳤어야 한다. */
const OFTEN_TURNS = 10;
const OFTEN_SHARE = 1 / 3;
const ASKS_SHOWN = 3;

// ── 주소 ──────────────────────────────────────────────────────────────────────
export const DOCS_BASE = '/docs';
export const docsPath = (id: string): string => {
  const [group, ...rest] = id.split('/');
  return `${DOCS_BASE}/${group}${rest.length > 0 ? `/${encodeURIComponent(rest.join('/'))}` : ''}`;
};

/** group 이 null 이면 문서가 정한다(groupOfDoc). id 가 null 이면 첫 줄이다. */
export function placeOf(pathname: string): { group: DocGroup | null; id: string | null } {
  const [head = '', ...rest] = pathname.slice(DOCS_BASE.length + 1).split('/').filter(Boolean);
  if (/^\d+$/.test(head)) return { group: null, id: head };
  const group = DOC_GROUPS.find((g) => g === head);
  if (!group || rest.length === 0) return { group: group ?? 'fix', id: null };
  const tail = rest.join('/');
  try {
    return { group, id: `${group}/${decodeURIComponent(tail)}` };
  } catch {
    return { group, id: null };
  }
}

// ── 카탈로그 문서 ─────────────────────────────────────────────────────────────
const keyOf = (x: { kind: string; name: string }): string => `${x.kind}:${x.name}`;

/** 고칠 수 있는 것만 — 명령이 한 단어인 규칙은 다른 일까지 세고, 스스로 부를 수 없는 문서는 안 불린 것이 잘못이 아니다. */
const fixable = (data: DocsHealth): RuleHit[] =>
  missedRuleHits(data).filter((h) => !h.broad && h.auto_invocable).sort((a, b) => b.manual_turns - a.manual_turns || (a.doc < b.doc ? -1 : 1));

/** 복사하고 견줄 자리. 작업 복사본은 고쳐도 남지 않는다. */
const realPaths = (d: DocHealthRow): string[] =>
  [...new Set(d.locations.filter((l) => !l.work_copy).map((l) => l.file_path).filter((p) => p !== null))];

export function ruleRows(data: DocsHealth): RuleRow[] {
  const docs = new Map((data.overview?.docs ?? []).map((d) => [keyOf(d), d]));
  const rules = distinctRules(data.rules);
  return fixable(data).map((h) => {
    const row = docs.get(`${h.kind}:${h.doc}`);
    // 같은 규칙이 작업 복사본마다 한 줄씩 온다. 복사본의 경로가 늘 더 길다.
    const rule = rules.filter((r) => r.doc === h.doc && r.kind === h.kind).sort((a, b) => a.source_file.length - b.source_file.length)[0];
    const last = h.evidence.reduce<RuleHit['evidence'][number] | null>((a, e) => (a && a.at >= e.at ? a : e), null);
    const total = h.called_turns + h.manual_turns;
    return {
      kind: 'rule', id: row ? String(row.id) : `fix/rule:${h.doc}`, doc: h.doc, total, missed: h.manual_turns,
      often: total > OFTEN_TURNS && h.manual_turns / total > OFTEN_SHARE,
      commands: rule?.signatures ?? h.signatures, file: rule?.source_file || null, sentence: rule?.sentence ?? '',
      last: last && { sessionId: last.session_id, turnId: last.turn_id },
    };
  });
}

/** 되풀이한 부탁. 이미 잘 불리는 문서가 있으면 할 일이 없고, 카탈로그에 없거나 스스로 부를 수 없는 문서는 설명을 고쳐도 소용없다. */
export function askRows(repeats: readonly Repeat[], data: DocsHealth | null, dropped: ReadonlySet<string>): Array<RepeatRow | UncalledRow> {
  const docs = new Map((data?.overview?.docs ?? []).map((d) => [keyOf(d), d]));
  return repeats.flatMap((r): Array<RepeatRow | UncalledRow> => {
    if (dropped.has(r.key) || r.asks.length === 0) return [];
    const id = `fix/${r.key}`;
    if (!r.doc) return [{ kind: 'repeat', id, key: r.key, asks: [...new Set(r.asks.map((a) => a.text))].slice(0, ASKS_SHOWN), lastAt: r.asks[0].at }];
    const missed = r.asks.find((a) => !a.called);
    const doc = docs.get(keyOf(r.doc));
    if (!missed || !doc || doc.auto_invocable === false) return [];
    return [{ kind: 'uncalled', id, key: r.key, doc: doc.name, ask: missed.text, sometimes: r.asks.some((a) => a.called), path: docPathOf(doc) }];
  });
}

const NEVER_ORDER = ['differs', 'blank', 'unused'] as const;

function neverWhy(d: DocHealthRow, now: number): NeverRow['why'] | null {
  if (d.calls > 0) return null;
  if (!d.has_description) return 'blank';
  if (d.first_seen_at === null || now - d.first_seen_at < WATCH_MS) return null;
  return (d.content_variants ?? 1) > 1 ? 'differs' : 'unused';
}

/** 카탈로그의 문서마다 한 줄. 어느 묶음의 줄인지는 kind 가 말한다. 규칙을 지나친 문서는 「고칠 것」에만 있다. */
function catalogRows(data: DocsHealth, now: number): Array<NeverRow | GoodRow | FreshRow> {
  const fix = new Set(fixable(data).map((h) => `${h.kind}:${h.doc}`));
  const docs = data.overview?.docs ?? [];
  const seen = new Set<string>(), shared = new Set<string>();
  for (const { name } of docs) (seen.has(name) ? shared : seen).add(name);
  return docs.filter((d) => !fix.has(keyOf(d))).map((d) => {
    const type = (shared.has(d.name) && DOC_KINDS.find((k) => k === d.kind)) || null;
    const base = { id: String(d.id), doc: d.name, type };
    const why = neverWhy(d, now);
    if (why) return { ...base, kind: 'never', why, paths: realPaths(d), firstSeenAt: d.first_seen_at, lastCalledAt: d.last_called_at };
    return d.calls > 0 ? { ...base, kind: 'good', calls: d.calls, path: docPathOf(d) } : { ...base, kind: 'fresh', path: docPathOf(d) };
  });
}

/** 바로 손댈 수 있는 것부터, 그 안에서는 오래된 것부터. */
export const neverRows = (data: DocsHealth, now: number): NeverRow[] =>
  catalogRows(data, now).filter((r) => r.kind === 'never')
    .sort((a, b) => NEVER_ORDER.indexOf(a.why) - NEVER_ORDER.indexOf(b.why) || (a.firstSeenAt ?? now) - (b.firstSeenAt ?? now));

export const copyRows = (data: DocsHealth): CopyRow[] =>
  (data.overview?.copy_only_docs ?? []).map((d) => ({ kind: 'copy', id: `never/${keyOf(d)}`, doc: d.name }));

export const goodRows = (data: DocsHealth, now: number): GoodRow[] =>
  catalogRows(data, now).filter((r) => r.kind === 'good').sort((a, b) => b.calls - a.calls);

/** 번호로 연 문서. 접힌 사본의 번호도 같은 문서로 찾는다. 없으면 null. 지워진 사본의 번호는 use-docs-feed 가 바꿔 준다. */
export function docOf(data: DocsHealth, id: string, now: number): RuleRow | NeverRow | GoodRow | FreshRow | null {
  const doc = docRowsById(data.overview?.docs ?? []).get(Number(id));
  if (!doc) return null;
  const same = (r: { id: string }): boolean => r.id === String(doc.id);
  return ruleRows(data).find(same) ?? catalogRows(data, now).find(same) ?? null;
}

const GROUP_OF: Record<(RuleRow | NeverRow | GoodRow | FreshRow)['kind'], DocGroup> = { rule: 'fix', never: 'never', good: 'good', fresh: 'never' };
export const groupOfDoc = (row: RuleRow | NeverRow | GoodRow | FreshRow | null): DocGroup => (row ? GROUP_OF[row.kind] : 'fix');

// ── 늘 실리는 규칙 · 고친 뒤 · 도구 ───────────────────────────────────────────
/** 서로 갈릴 때까지 위 폴더를 붙인다. CLAUDE.md 는 프로젝트마다 있다. */
function shortNames(paths: readonly string[]): string[] {
  const parts = paths.map((p) => p.split('/').filter(Boolean));
  return parts.map((own, i) => {
    for (let n = 1; n < own.length; n += 1) {
      const name = own.slice(-n).join('/');
      if (!parts.some((other, j) => j !== i && other.slice(-n).join('/') === name)) return name;
    }
    return own.join('/');
  });
}

export function loadRows(files: readonly RuleAtStart[]): LoadRow[] {
  const names = shortNames(files.map((f) => f.path));
  return files.map((f, i) => ({ kind: 'load', id: `load/${names[i]}`, name: names[i], ...f }));
}

/** 고친 결과를 물을 문서 — 지나쳤는지 셀 수 있는 것은 규칙이 있는 문서뿐이다. */
export function ruledDocs(data: DocsHealth): DocHealthRow[] {
  const ruled = new Set(data.rules.filter((r) => !r.broad && r.auto_invocable).map((r) => `${r.kind}:${r.doc}`));
  return (data.overview?.docs ?? []).filter((d) => ruled.has(keyOf(d)));
}

/** 고친 적이 없거나(null) 앞의 기록이 지워져(trimmed) 영영 견줄 수 없는 문서는 뺀다. effects 에 번호가 없으면 못 읽은 것이고, 맨 뒤에 둔다. */
export function afterRows(docs: readonly DocHealthRow[], effects: Readonly<Record<number, DocEffect | null>>): Array<AfterRow | UnreadRow> {
  const order = (e: DocEffect): number => (e.status !== 'ready' ? (e.status === 'waiting' ? 2 : 3) : (e.after.miss ?? 0) > 0 ? 0 : 1);
  const unread = docs.filter((d) => effects[d.id] === undefined).map((d): UnreadRow => ({ kind: 'unread', id: `after/${d.name}`, doc: d.name, path: docPathOf(d) }));
  const read = docs.flatMap((d): AfterRow[] => {
    const effect = effects[d.id];
    if (!effect || effect.status === 'trimmed' || (effect.status === 'ready' && (effect.before.miss === null || effect.after.miss === null))) return [];
    return [{ kind: 'after', id: `after/${d.name}`, doc: d.name, path: docPathOf(d), effect }];
  }).sort((a, b) => order(a.effect) - order(b.effect) || b.effect.changed_at - a.effect.changed_at);
  return [...read, ...unread];
}

/** 스킬과 에이전트는 문서 묶음에 있다. */
const IS_DOC = /^(Skill|Agent)\(/;
/** 이보다 짧으면 얼마나 걸리는지 말할 것이 없다. */
const FELT_MS = 50;

export function toolRows(stats: readonly ToolStatRow[]): ToolRow[] {
  return stats.flatMap((s): ToolRow[] => {
    const calls = s.call_count ?? 0, failures = s.error_count ?? 0;
    if (!s.tool_name || calls === 0 || IS_DOC.test(s.tool_name)) return [];
    const name = s.tool_name.startsWith('mcp__') ? s.tool_name.split('__').slice(2).join('__') || s.tool_name : s.tool_name;
    const usual = s.p50_duration_ms ?? 0;
    const share = failures / calls;
    return [{ kind: 'tool', id: `tools/${s.tool_name}`, name, full: name === s.tool_name ? null : s.tool_name, calls, failures, fails: share > 0.1 ? 'often' : share > 0.01 ? 'sometimes' : 'rarely', usualMs: usual >= FELT_MS ? usual : null }];
  }).sort((a, b) => b.calls - a.calls);
}
