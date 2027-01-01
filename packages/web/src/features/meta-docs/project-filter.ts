/**
 * features/meta-docs/project-filter.ts — 메타 문서 카탈로그 프로젝트 필터·프로젝트별 항목 수 (순수)
 *
 * 입력 행: 서버 /api/meta-docs?group=name — 이름(type,name)당 1행이고, 정의가 있는 경로들은 sources[] 에 접혀 온다.
 *   호출 수(invocations·failures)는 서버가 project 로 좁혀 집계한 값이다(경로와 무관한 이름 기준).
 *   예전 형태(경로마다 1행, sources 없음)도 받는다 — 그때는 같은 이름 행을 한 행으로 줄인다.
 *
 * 규칙(특정 프로젝트 선택 시):
 *  - 정의 위치 중 선택 프로젝트(source_root basename)가 있으면 남기고, 그 위치를 대표 경로로 보여 준다.
 *  - 그 밖의 정의(전역·다른 프로젝트 경로)는 이 프로젝트에서 호출(완료 또는 실패)됐을 때만 남긴다.
 *    예전엔 다른 프로젝트 경로의 정의를 호출과 관계없이 지워, spyglass 세션에서 쓴 허브 스킬(commit·push)이
 *    도구 탭에는 보이는데 카탈로그에서는 사라졌다(ux-clarity 점검 M-11).
 *  - 미등록 호출(id==null)도 호출이 있을 때만 남는다.
 *  전체/전역키(globalKey)·미선택(null) 이면 필터 없이 통과.
 *
 * isGlobalMetaDoc·metaDocProjectKey 는 좌측 프로젝트 항목 수(countMetaDocsByProject)와 같은 판정이다 —
 *   좌측 카운트와 우측 노출 행이 어긋나지 않게 본 모듈이 단일 출처.
 *
 * @module features/meta-docs/project-filter
 */
import type { MetaDocLocation, MetaDocRow } from './meta-docs-sort';

type LocationLike = Pick<MetaDocRow, 'source' | 'source_root'>;

/** 전역 문서(userSettings/built-in) 여부 — source==='userSettings' || source_root==null. */
export function isGlobalMetaDoc(row: LocationLike): boolean {
  return row.source === 'userSettings' || row.source_root == null;
}

/** 행(또는 정의 위치)의 프로젝트 키(source_root basename). 전역 문서면 null. */
export function metaDocProjectKey(row: LocationLike): string | null {
  if (isGlobalMetaDoc(row)) return null;
  const base = String(row.source_root).split('/').filter(Boolean).pop();
  return base || null;
}

/** 정의 위치 목록 — group=name 응답이면 sources[], 아니면 행 자신. 미등록 호출(id==null)은 위치가 없다. */
export function metaDocLocations(row: MetaDocRow): MetaDocLocation[] {
  if (row.id == null) return [];
  if (Array.isArray(row.sources) && row.sources.length > 0) return row.sources;
  return [{
    id: row.id, source: row.source ?? null, source_root: row.source_root ?? null,
    file_path: row.file_path ?? null, deleted_at: row.deleted_at ?? null,
  }];
}

/** 이 범위에서 호출 흔적(완료 또는 실패)이 있는가. */
function hasCalls(row: MetaDocRow): boolean {
  return (row.invocations ?? 0) > 0 || (row.failures ?? 0) > 0;
}

/** 대표 위치를 바꾼 행 — 선택 프로젝트에 있는 정의를 경로 열·행 클릭에 쓴다. */
function withLocation(row: MetaDocRow, loc: MetaDocLocation): MetaDocRow {
  if (row.source_root === loc.source_root && row.file_path === loc.file_path) return row;
  return { ...row, id: loc.id ?? row.id, source: loc.source, source_root: loc.source_root, file_path: loc.file_path };
}

/**
 * 선택 프로젝트로 카탈로그 행을 좁힌다. 전체/전역키/미선택이면 원본 그대로(복사본).
 * @param rows 서버 응답 카탈로그 행.
 * @param selectedProject 좌측에서 선택한 프로젝트 basename(전체 보기면 globalKey/null).
 * @param globalKey 전체 보기를 뜻하는 키(GLOBAL_PROJECT_KEY).
 */
export function filterMetaDocsByProject(
  rows: ReadonlyArray<MetaDocRow>,
  selectedProject: string | null | undefined,
  globalKey: string,
): MetaDocRow[] {
  if (!selectedProject || selectedProject === globalKey) return rows.slice();
  const out: MetaDocRow[] = [];
  // 이름당 한 행 — 예전 형태(경로마다 1행)에서 같은 이름이 둘 이상 남지 않게. 선택 프로젝트 위치가 이긴다.
  const byName = new Map<string, { index: number; inProject: boolean }>();
  for (const r of rows) {
    const loc = metaDocLocations(r).find((l) => metaDocProjectKey(l) === selectedProject);
    if (!loc && !hasCalls(r)) continue;
    const row = loc ? withLocation(r, loc) : r;
    if (r.id == null) {
      out.push(row);
      continue;
    }
    const key = `${String(r.type ?? '')}\u0000${String(r.name ?? '')}`;
    const seen = byName.get(key);
    if (!seen) {
      byName.set(key, { index: out.length, inProject: !!loc });
      out.push(row);
    } else if (loc && !seen.inProject) {
      out[seen.index] = row;
      seen.inProject = true;
    }
  }
  return out;
}

/**
 * 작업 복사본에만 있는 문서의 줄을 뺀다. 어느 문서인지는 서버(/api/docs-health copy_only_docs)가 정한다 —
 * 아직 안 왔거나 옛 서버면 모두 남는다.
 */
export function withoutCopyOnly(rows: MetaDocRow[], copyOnly: ReadonlyArray<{ kind: string; name: string }> | undefined): MetaDocRow[] {
  if (!copyOnly?.length) return rows;
  const keys = new Set(copyOnly.map((d) => `${d.kind}\u0000${d.name}`));
  return rows.filter((r) => r.id == null || !keys.has(`${String(r.type ?? '')}\u0000${String(r.name ?? '')}`));
}

/** 좌측 프로젝트 표의 항목 수. */
export interface MetaDocProjectCounts {
  /** 프로젝트 basename → 그 경로에 정의된 문서 수. */
  projects: Record<string, number>;
  /** 전역(~/.claude 등)에 정의된 문서 수. */
  global: number;
  /** 전체 보기 행 수(미등록 호출 포함 — '전체' 선택 시 오른쪽 표의 행 수). */
  total: number;
}

/**
 * 좌측 프로젝트별 항목 수 — 정의가 있는 경로마다 1씩 센다(이름당 1행이어도 허브·toy 에 있으면 둘 다 +1).
 * 미등록 호출은 정의 위치가 없어 어느 프로젝트에도 세지 않고 total 에만 들어간다.
 */
export function countMetaDocsByProject(rows: ReadonlyArray<MetaDocRow>): MetaDocProjectCounts {
  const projects: Record<string, number> = Object.create(null);
  let global = 0;
  for (const r of rows) {
    const keys = new Set<string | null>();
    for (const loc of metaDocLocations(r)) keys.add(metaDocProjectKey(loc));
    for (const k of keys) {
      if (k == null) global += 1;
      else projects[k] = (projects[k] ?? 0) + 1;
    }
  }
  return { projects: { ...projects }, global, total: rows.length };
}
