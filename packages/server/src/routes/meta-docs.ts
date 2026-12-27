/**
 * /api/meta-docs/* 라우트 — Behavior Definitions 카탈로그 + 동기화 백도어
 *
 * 책임:
 *  - 클라이언트(웹 UI)가 카탈로그+사용 집계를 한 표로 받아볼 수 있게 LEFT JOIN 결과를 노출.
 *  - 명시적 refresh 요청을 받아 동기화를 다시 돌릴 수 있는 백도어 제공.
 *
 * 라우트:
 *  - GET  /api/meta-docs                     — 카탈로그 + 사용 집계 목록
 *      ?type=agent|skill|command (선택)
 *      ?source_root=<absolute path|null>     ('null'이면 글로벌만)
 *      ?includeDeleted=1                     (기본 false)
 *      ?fromTs=<unixMs>                      (선택 — 사용 집계 시간 윈도우 시작)
 *      ?toTs=<unixMs>                        (선택 — 사용 집계 시간 윈도우 끝)
 *      ?project=<name>                       (선택 — sessions JOIN 으로 좁힘)
 *      ?group=name                           (선택 — (type,name) 당 1행. 같은 스킬이 source_root 별
 *                                             여러 행으로 나와 호출 수를 더하면 부풀던 문제 회피.
 *                                             카탈로그 위치는 source_roots[]·sources[] 로 접는다.
 *                                             기본 응답은 그대로)
 *      ?shape=packed                         (선택, group=name 과 함께 — 화면용. sources 를 줄이고 글 표를
 *                                             meta.strings 에 한 번만 싣는다(types/packed-strings.ts). 화면이 쓰지 않는
 *                                             source_roots 는 뺀다. 900KB → 150KB)
 *  - GET  /api/meta-docs/usage/daily         — 스킬·에이전트·명령 일자별 호출/실패 (허브 요약 #1)
 *      ?from=&to=(ms) ?tz=<IANA> ?project= ?kind=skill|agent|command ?name=
 *      원천 stats_meta_usage_hourly(365일 보존). 실패율 = failures / (calls + failures).
 *  - POST /api/meta-docs/refresh             — 동기화 재실행
 *      body: {
 *        scope?: 'global'|'project'|'all',
 *        cwd?: string,                  // 단일 cwd (project 동기화)
 *        includeKnownCwds?: boolean,    // 알려진 모든 cwd 일괄 동기화 (모집단 확장)
 *        force?: boolean,               // throttle 우회
 *      }
 *
 * 호출자: api.ts → routes/read-routes.ts
 *
 * 변경 이력 (migration-plan §B):
 *   `/api/meta-docs/flow` (SQLite ego BFS) 는 폐기되었고 `/api/graph/unified-flow` (Ladybug)
 *   로 단일화됨. 카탈로그 라우트만 본 파일에 남는다. `buildEgoFlowGraph` / `EGO_LAYOUT`
 *   / `buildColumnEntities` / `pctToStrength` / `emitSpokeEntity` 등 ego 보조는 모두 제거.
 *
 * 의존성: storage 카탈로그 함수, meta-docs/synchronizer.
 */

import { packSources } from '@spyglass/types';
import { existsSync, lstatSync, readlinkSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { Database } from 'bun:sqlite';
import { getMetaUsageDaily, isValidTimeZone, listMetaDocsWithUsage, type MetaDocType, type MetaUsageKind } from '@spyglass/storage';
import { jsonResponse } from './_shared';
import { refreshCwd, refreshGlobal, refreshAllKnownCwds, pruneDeadSourceRoots } from '@spyglass/meta-docs';

/** source_root 경로 존재 여부 캐시 — 같은 요청 안에서 반복 stat 호출 방지. */
export function buildSourceRootExistsCache(rows: { source_root?: string | null }[]): Map<string, boolean> {
  const cache = new Map<string, boolean>();
  for (const r of rows) {
    const root = r.source_root;
    if (!root || cache.has(root)) continue;
    cache.set(root, existsSync(root));
  }
  return cache;
}

/**
 * 파일의 실제 경로(심볼릭 링크를 푼 경로) — 같은 요청 안에서 캐시한다. 파일이 없으면 받은 경로 그대로.
 * 프로젝트가 다른 프로젝트의 `.claude/skills` 를 링크해 쓰면 같은 SKILL.md 가 source_root 마다 다른
 * file_path 로 저장된다. 실제 경로로 비교해야 같은 파일인지 안다.
 */
export function makeRealpathOf(): (p: string) => string {
  const cache = new Map<string, string>();
  return (p) => {
    try { return resolveLinks(p, cache, MAX_LINK_HOPS); } catch { return p; }
  };
}

/** 링크가 돌고 돌 때 멈추는 횟수(운영체제의 ELOOP 한도와 비슷한 값). */
const MAX_LINK_HOPS = 40;

/**
 * 경로의 마디마다 링크인지 확인해 실제 경로를 만든다. 없는 경로면 던진다.
 * realpathSync 는 파일을 열어 확인해 파일당 1ms(문서 442개에 0.4초)가 들었다 — lstat 만 쓰고 폴더 결과를 함께 쓴다.
 */
function resolveLinks(p: string, cache: Map<string, string>, hops: number): string {
  const known = cache.get(p);
  if (known !== undefined) return known;
  const parent = dirname(p);
  if (parent === p) return p;
  let real = join(resolveLinks(parent, cache, hops), basename(p));
  if (lstatSync(real).isSymbolicLink()) {
    if (hops <= 0) throw new Error(`too many symbolic links: ${p}`);
    real = resolveLinks(resolve(dirname(real), readlinkSync(real)), cache, hops - 1);
  }
  cache.set(p, real);
  return real;
}

const ALLOWED_TYPES: MetaDocType[] = ['agent', 'skill', 'command'];

/**
 * Unix ms 타임스탬프 쿼리 파라미터 파서.
 * - null/빈 문자열 → undefined (기간 미지정으로 해석)
 * - Number.isFinite 실패 → undefined (기존 폴백 유지)
 */
function parseTs(v: string | null): number | undefined {
  if (v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export async function metaDocsRouter(req: Request, db: Database): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  // GET /api/meta-docs — 카탈로그 + 사용 집계
  if (path === '/api/meta-docs' && method === 'GET') {
    const typeParam = url.searchParams.get('type');
    const sourceRootParam = url.searchParams.get('source_root');
    const projectParam = url.searchParams.get('project');
    const includeDeleted = url.searchParams.get('includeDeleted') === '1';
    const fromTs = parseTs(url.searchParams.get('fromTs'));
    const toTs = parseTs(url.searchParams.get('toTs'));

    const type =
      typeParam && (ALLOWED_TYPES as string[]).includes(typeParam)
        ? (typeParam as MetaDocType)
        : undefined;

    let source_root: string | null | undefined;
    if (sourceRootParam === null) source_root = undefined;
    else if (sourceRootParam === 'null' || sourceRootParam === '') source_root = null;
    else source_root = sourceRootParam;

    const project =
      projectParam && projectParam !== '' && projectParam !== 'null' ? projectParam : undefined;

    const data = listMetaDocsWithUsage(db, { type, source_root, includeDeleted, fromTs, toTs, project });

    // source_root_exists: 클라이언트가 ghost 경로와 실제 경로를 구분해
    // 프로젝트 매칭 시 실제 존재하는 경로를 우선 선택할 수 있도록 제공.
    const existsCache = buildSourceRootExistsCache(data);
    const dataWithExists = data.map(r => ({
      ...r,
      source_root_exists: r.source_root != null ? (existsCache.get(r.source_root) ?? false) : null,
    }));

    const group = url.searchParams.get('group');
    if (group && group !== 'name') {
      return jsonResponse({ success: false, error: 'group must be "name"' }, 400);
    }
    const realpathOf = makeRealpathOf();
    if (group === 'name') {
      const grouped = groupMetaDocsByName(dataWithExists, realpathOf);
      const meta = { total: grouped.length };
      if (url.searchParams.get('shape') === 'packed') {
        const { strings, rows } = packSources(grouped.map(({ source_roots: _roots, ...r }) => r));
        return jsonResponse({ success: true, data: rows, meta: { ...meta, strings } });
      }
      return jsonResponse({ success: true, data: grouped, meta });
    }

    // source_root 로 좁힌 요청은 그 프로젝트의 카탈로그라 행을 그대로 준다. 전체 목록은 링크로 같은
    //   파일을 가리키는 행을 1행으로 접는다(보이는 프로젝트는 source_roots·sources 로 남는다).
    const data2 = source_root === undefined ? collapseLinkedCopies(dataWithExists, realpathOf) : dataWithExists;
    return jsonResponse({ success: true, data: data2, meta: { total: data2.length } });
  }

  // GET /api/meta-docs/usage/daily
  if (path === '/api/meta-docs/usage/daily' && method === 'GET') {
    const ms = (v: string | null): number | null | undefined =>
      v == null || v === '' ? null : /^\d+$/.test(v) ? Number(v) : undefined;
    const from = ms(url.searchParams.get('from'));
    const to = ms(url.searchParams.get('to'));
    if (from === undefined || to === undefined) {
      return jsonResponse({ success: false, error: 'from/to must be ms epoch integers' }, 400);
    }
    const tz = url.searchParams.get('tz') || null;
    if (tz && !isValidTimeZone(tz)) return jsonResponse({ success: false, error: `invalid tz: ${tz}` }, 400);
    const kind = url.searchParams.get('kind') || null;
    if (kind && !['skill', 'agent', 'command'].includes(kind)) {
      return jsonResponse({ success: false, error: 'kind must be one of skill|agent|command' }, 400);
    }
    const data = getMetaUsageDaily(db, {
      from, to, tz,
      project: url.searchParams.get('project') || null,
      kind: kind as MetaUsageKind | null,
      name: url.searchParams.get('name') || null,
    });
    return jsonResponse({ success: true, data, meta: { total: data.length } });
  }

  // POST /api/meta-docs/refresh
  if (path === '/api/meta-docs/refresh' && method === 'POST') {
    return refreshHandler(req, db).catch((e: unknown) =>
      jsonResponse({ success: false, error: e instanceof Error ? e.message : String(e) }, 500));
  }

  return null;
}

async function refreshHandler(req: Request, db: Database): Promise<Response> {
  let body: {
    scope?: string;
    cwd?: string;
    includeKnownCwds?: boolean;
    force?: boolean;
  } = {};
  try {
    if (req.headers.get('content-type')?.includes('application/json')) {
      body = await req.json();
    }
  } catch {
    return jsonResponse({ success: false, error: 'Invalid JSON body' }, 400);
  }

  const scope = body.scope ?? 'all';
  const force = body.force === true;
  const includeKnownCwds = body.includeKnownCwds === true;

  const result: Record<string, unknown> = {};

  // refresh 시마다 ghost source_root 정리 — 이동/삭제된 프로젝트 경로가
  // 프로젝트 매칭에서 우선 선택되는 문제를 해소.
  result.prunedSourceRoots = pruneDeadSourceRoots(db);

  if (scope === 'global' || scope === 'all') {
    result.global = await refreshGlobal(db, { force });
  }

  if (scope === 'project' || scope === 'all') {
    if (!body.cwd) {
      if (scope === 'project') {
        return jsonResponse(
          {
            success: false,
            error: 'cwd is required for scope=project',
          },
          400,
        );
      }
      // scope=all 이고 cwd 미지정이면 project 단일 동기화는 skip — 대신 includeKnownCwds로 처리.
    } else {
      result.project = await refreshCwd(db, body.cwd, { force });
    }
  }

  // 모집단 확장: 알려진 모든 cwd 를 일괄 동기화 (orphan Behavior Definitions 카탈로그 등록).
  if (includeKnownCwds && (scope === 'project' || scope === 'all')) {
    const all = await refreshAllKnownCwds(db, { force });
    result.cwds = all.cwds;
  }

  return jsonResponse({ success: true, data: result });
}

// =============================================================================
// 행 접기 — group=name((type, name) 당 1행, 허브 API 함정 2)·링크 복사본(같은 실제 파일 1행)
// =============================================================================

export type MetaDocRowWithExists = ReturnType<typeof listMetaDocsWithUsage>[number] & { source_root_exists: boolean | null };

/**
 * 같은 (type, name) 의 카탈로그 행들을 하나로 접는다.
 *
 * 사용 집계(invocations·tokens·duration·used_at)는 이름·프로젝트 기준이라 각 행에 **같은 값이 복사**돼
 * 있다 — 더하지 않고 하나만 쓴다(행마다 다를 수 없지만 안전하게 최댓값/최솟값).
 * 대표 행(id·description·file_path 등)은 삭제 안 된 행 → 실제 존재하는 source_root → 먼저 나온 행 순.
 */
export function groupMetaDocsByName(rows: MetaDocRowWithExists[], realpathOf: (p: string) => string = (p) => p) {
  return foldBy(rows, (r) => `${r.type}\u0000${r.name}`, realpathOf);
}

/**
 * 링크로 같은 실제 파일을 가리키는 행(같은 type·name·실제 경로)을 1행으로 접는다.
 * 이름만 같은 서로 다른 파일과 file_path 가 없는 행(호출만 있는 orphan)은 따로 남는다.
 */
export function collapseLinkedCopies(rows: MetaDocRowWithExists[], realpathOf: (p: string) => string) {
  let orphan = 0;
  return foldBy(
    rows,
    (r) => (r.file_path == null ? `\u0001${orphan++}` : `${r.type}\u0000${r.name}\u0000${realpathOf(r.file_path)}`),
    realpathOf,
  );
}

function foldBy(rows: MetaDocRowWithExists[], keyOf: (r: MetaDocRowWithExists) => string, realpathOf: (p: string) => string) {
  const groups = new Map<string, MetaDocRowWithExists[]>();
  for (const r of rows) {
    const k = keyOf(r);
    const g = groups.get(k);
    if (g) g.push(r); else groups.set(k, [r]);
  }
  return [...groups.values()].map((g) => foldRows(g, realpathOf));
}

/**
 * 같은 정의로 볼 행 묶음을 1행으로 접는다(group=name·링크 복사본 접기 공용).
 * 대표 행은 삭제 안 된 행 → 실제 존재하는 source_root → 원본 파일(링크가 아닌 경로) → 먼저 나온 행 순.
 * 사용 집계는 행마다 같은 값이 복사돼 있어 더하지 않는다(최댓값/최솟값).
 */
function foldRows(g: MetaDocRowWithExists[], realpathOf: (p: string) => string) {
  const isLink = (r: MetaDocRowWithExists) => r.file_path != null && realpathOf(r.file_path) !== r.file_path;
  const rank = (r: MetaDocRowWithExists) =>
    (r.deleted_at == null ? 0 : 4) + (r.source_root_exists === false ? 2 : 0) + (isLink(r) ? 1 : 0);
  const maxOf = (vs: Array<number | null>) => vs.reduce<number | null>((a, v) => (v == null ? a : a == null ? v : Math.max(a, v)), null);
  const minOf = (vs: Array<number | null>) => vs.reduce<number | null>((a, v) => (v == null ? a : a == null ? v : Math.min(a, v)), null);

  const rep = [...g].sort((a, b) => rank(a) - rank(b))[0];
  const roots = [...new Set(g.map((r) => r.source_root).filter((v): v is string => v != null))];
  return {
    id: rep.id,
    type: rep.type,
    name: rep.name,
    // 대표 위치 — 카탈로그 경로 열·프로젝트 판정에 쓴다. 다른 위치는 sources[] 에 있다.
    source: rep.source,
    source_root: rep.source_root,
    source_root_exists: rep.source_root_exists,
    description: rep.description,
    user_invocable: rep.user_invocable,
    auto_invocable: rep.auto_invocable,
    file_path: rep.file_path,
    invocations: Math.max(...g.map((r) => r.invocations)),
    failures: Math.max(...g.map((r) => r.failures)),
    total_tokens: Math.max(...g.map((r) => r.total_tokens)),
    total_duration_ms: Math.max(...g.map((r) => r.total_duration_ms)),
    last_used_at: maxOf(g.map((r) => r.last_used_at)),
    first_used_at: minOf(g.map((r) => r.first_used_at)),
    first_seen_at: minOf(g.map((r) => r.first_seen_at)),
    deleted_at: g.some((r) => r.deleted_at == null) ? null : maxOf(g.map((r) => r.deleted_at)),
    source_roots: roots,
    sources: g.map((r) => ({
      id: r.id, source: r.source, source_root: r.source_root, file_path: r.file_path,
      deleted_at: r.deleted_at, source_root_exists: r.source_root_exists,
    })),
  };
}
