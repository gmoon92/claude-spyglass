/**
 * 같은 글이 수천 번 되풀이되는 문서 목록을 줄여 보내는 모양 — 글은 표에 한 번만 적고 행은 번호로 가리킨다. 풀면 원래 값과 같다
 * (문서 건강에서 다른 행에만 있는 칸은 null 로 온다 — 없음과 null 을 가르지 않는다).
 *
 * 문서 하나가 워크트리 수십 곳에 복사돼 있으면 경로·칸 이름이 응답의 대부분이었다(카탈로그 위치 2천 곳 0.8MB, 문서 건강 2천 행 1.4MB).
 * 서버(routes/meta-docs.ts·docs-health.ts, ?shape=packed)가 싸고 웹(api/fetchers.ts·lib/docs-health-api.ts)이 푼다.
 * 웹이 이 파일을 바로 가져가므로 의존성을 두지 않는다(external-docs.ts 와 같은 까닭).
 */

/** 글이 없음(null). */
const NONE = -1;
/** 경로를 나누는 자리 — 앞은 저장소마다, 뒤는 문서마다 되풀이된다. */
const SPLIT = '/.claude/';

class StringTable {
  readonly strings: string[] = [];
  private readonly index = new Map<string, number>();

  put(value: string | null): number {
    if (value === null) return NONE;
    let i = this.index.get(value);
    if (i === undefined) {
      i = this.strings.push(value) - 1;
      this.index.set(value, i);
    }
    return i;
  }

  putPath(path: string | null): [head: number, tail: number] {
    const at = path === null ? -1 : path.lastIndexOf(SPLIT);
    return at < 0 ? [NONE, this.put(path)] : [this.put(path!.slice(0, at)), this.put(path!.slice(at))];
  }
}

const textAt = (strings: readonly string[], i: number): string | null => strings[i] ?? null;
function pathAt(strings: readonly string[], head: number, tail: number): string | null {
  const rest = textAt(strings, tail);
  return rest === null ? null : (textAt(strings, head) ?? '') + rest;
}

// ── 카탈로그 정의 위치(/api/meta-docs?group=name) ────────────────────────────────
export interface DocSource {
  id: number | null;
  source: string | null;
  source_root: string | null;
  file_path: string | null;
  deleted_at: number | null;
}
type PackedSource = [id: number | null, source: number, root: number, head: number, tail: number, deletedAt: number | null];

/** 행마다 sources 를 줄인다. 표(strings)는 응답에 한 번만 싣는다. */
export function packSources<T extends { sources: DocSource[] }>(rows: readonly T[]): { strings: string[]; rows: Array<Omit<T, 'sources'> & { sources: PackedSource[] }> } {
  const t = new StringTable();
  const packed = rows.map((r) => ({
    ...r,
    sources: r.sources.map((s): PackedSource => [s.id, t.put(s.source), t.put(s.source_root), ...t.putPath(s.file_path), s.deleted_at]),
  }));
  return { strings: t.strings, rows: packed };
}

export function unpackSources(strings: readonly string[], sources: readonly PackedSource[]): DocSource[] {
  return sources.map(([id, source, root, head, tail, deleted_at]) => ({
    id, source: textAt(strings, source), source_root: textAt(strings, root), file_path: pathAt(strings, head, tail), deleted_at,
  }));
}

// ── 문서 건강 행(/api/docs-health docs) ──────────────────────────────────────────
interface HealthDoc {
  real_path: string | null;
  locations: Array<{ project: string | null; source: string | null; file_path: string | null; id?: number; work_copy?: boolean }>;
}
/** 숫자·참거짓·null 은 그대로, 글·목록·객체는 [표 번호](JSON 글로 적는다). */
type Cell = number | boolean | null | [number];
/** 뒤의 두 칸은 나중에 더했다 — 옛 화면은 앞 네 칸만 읽고, 옛 서버 응답에는 없다. 그래서 늘 맨 뒤에만 더한다. */
type PackedLocation = [project: number, source: number, head: number, tail: number, id?: number, workCopy?: boolean];
export interface PackedDocs {
  strings: string[];
  /** cells 의 칸 이름. */
  keys: string[];
  rows: Array<[cells: Cell[], realHead: number, realTail: number, locations: PackedLocation[]]>;
}

export function packHealthDocs<T extends HealthDoc>(docs: readonly T[]): PackedDocs {
  const t = new StringTable();
  const keys = [...new Set(docs.flatMap((d) => Object.keys(d)))].filter((k) => k !== 'real_path' && k !== 'locations');
  const cell = (v: unknown): Cell => (typeof v === 'number' || typeof v === 'boolean' || v == null ? v ?? null : [t.put(JSON.stringify(v))]);
  return {
    strings: t.strings,
    keys,
    rows: docs.map((d) => [
      keys.map((k) => cell((d as Record<string, unknown>)[k])),
      ...t.putPath(d.real_path),
      d.locations.map((l): PackedLocation => {
        const where: [number, number, number, number] = [t.put(l.project), t.put(l.source), ...t.putPath(l.file_path)];
        return l.id === undefined ? where : [...where, l.id, l.work_copy === true];
      }),
    ]),
  };
}

export function unpackHealthDocs({ strings, keys, rows }: PackedDocs): Array<Record<string, unknown> & HealthDoc> {
  // 같은 글은 한 번만 푼다 — 행끼리 같은 목록·객체를 나눠 가지므로 받는 쪽은 고치지 않는다.
  const parsed = new Map<number, unknown>();
  const valueOf = (c: Cell): unknown => {
    if (!Array.isArray(c)) return c;
    if (!parsed.has(c[0])) parsed.set(c[0], JSON.parse(strings[c[0]]!));
    return parsed.get(c[0]);
  };
  return rows.map(([cells, head, tail, locations]) => ({
    ...Object.fromEntries(keys.map((k, i) => [k, valueOf(cells[i]!)])),
    real_path: pathAt(strings, head, tail),
    locations: locations.map(([project, source, h, l, id, workCopy]) => ({
      project: textAt(strings, project), source: textAt(strings, source), file_path: pathAt(strings, h, l),
      ...(id === undefined ? {} : { id, work_copy: workCopy === true }),
    })),
  }));
}
