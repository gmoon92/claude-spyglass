/**
 * routes/graph.ts — Graph projection API 라우터
 *
 * 책임:
 *   `/api/graph/*` 엔드포인트의 단일 진입점. 모든 응답을 `{nodes, edges, ...}` 형태로
 *   표준화해 프론트엔드가 백엔드 swap 에 영향받지 않게 한다.
 *
 *   본 라우터는 *그래프 DB(Ladybug) 단일 SoT* 정책 (migration-plan §B):
 *   ego 와 sequential 분리 모드는 폐기되고, `/api/graph/unified-flow` 가 두 정보를
 *   단일 응답으로 통합한다. SQLite ego 코드(`getMetaFlowEgo`/`buildEgoFlowGraph`/
 *   `adaptEgoToSequential`) 는 본 PR 에서 모두 제거됨 — graph DB 가 없으면 응답 없음.
 *
 * 의존성:
 *   - @spyglass/storage-graph (LadybugClient, mode/circuit, getUnifiedFlow)
 *   - routes/_shared (jsonResponse)
 *
 * 엔드포인트:
 *   GET /api/graph/sessions/:id/initial   — 초기 hydrate
 *   GET /api/graph/turns/:id/neighbors    — BFS depth hop
 *   GET /api/graph/turns/:id/path         — placeholder
 *   GET /api/graph/unified-flow           — 메타 문서 통합 flow (ancestor+center+descendant+after)
 *   GET /api/graph/status                 — 운영 상태
 *
 * 디자인 결정:
 *   - 모든 핸들러는 graph DB primary path. 회로 OPEN / Ladybug 미설치 시에는 빈 응답
 *     + LadybugUnavailableError 안내. SQLite fallback 0 (마이그레이션 완료 정책).
 *   - shadow 모드는 본 PR 이후 *사용처 없음* — 다음 cleanup PR 에서 mode 자체 단순화.
 *   - 본 파일 안에서만 카드 표현 정책(`enrichUnifiedFlow`) 을 적용 — storage-graph 의
 *     `unified-flow.ts` 는 raw ToolCall 단위 결과만 보장.
 */

import type { Database } from 'bun:sqlite';
import { projectNameIn } from '@spyglass/storage';
import { jsonResponse, pathPart } from './_shared';
import {
  GRAPH_ENABLED,
  getCircuitBreaker,
  getSyncWorkerStatus,
  getLadybugClient,
  getLadybugClientStatus,
  bfsTurnsNear,
  getUnifiedFlow,
  resurrectDeadLetters,
  readDeadLetters,
  LadybugUnavailableError,
  type LadybugClient,
  type FlowBfsResult,
  type UnifiedFlowResult,
  type UnifiedFlowNode,
  type UnifiedFlowEdge,
  type UnifiedFlowColumn,
  type MetaDocKind,
} from '@spyglass/storage-graph';
import { parseMcpToolName } from '../mcp-tool-name';

// =============================================================================
// 카드 표현 정책 상수 (이전 ego 모드 SSoT 동일)
// =============================================================================

/** centerTurns / totalTurns ≥ 0.4 → 'hot' pill 부착. */
const HOT_PILL_THRESHOLD = 0.4;

// =============================================================================
// 라우터 본체
// =============================================================================

export async function graphRouter(req: Request, db: Database): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  if (!path.startsWith('/api/graph/')) return null;

  // DLQ 복구 — POST 전용 (운영자 명시 호출).
  if (path === '/api/graph/dlq/resurrect') {
    if (method !== 'POST') {
      return jsonResponse({ success: false, error: 'Method not allowed — use POST' }, 405);
    }
    return await handleDlqResurrect(req, db);
  }

  // DLQ 목록 조회 — GET.
  if (path === '/api/graph/dlq') {
    if (method !== 'GET') {
      return jsonResponse({ success: false, error: 'Method not allowed — use GET' }, 405);
    }
    return handleDlqList(url, db);
  }

  if (method !== 'GET') {
    return jsonResponse({ success: false, error: `Method ${method} not allowed on graph routes` }, 405);
  }

  if (path === '/api/graph/status') return handleStatus();

  const initialMatch = path.match(/^\/api\/graph\/sessions\/([^/]+)\/initial$/);
  if (initialMatch) {
    const sessionId = pathPart(initialMatch[1]);
    const recentTurns = parseIntParam(url.searchParams.get('recentTurns'), 10);
    return await handleSessionInitial(sessionId, recentTurns, db);
  }

  const neighborsMatch = path.match(/^\/api\/graph\/turns\/([^/]+)\/neighbors$/);
  if (neighborsMatch) {
    const turnId = pathPart(neighborsMatch[1]);
    const depth = parseIntParam(url.searchParams.get('depth'), 3);
    const dirRaw = url.searchParams.get('dir') ?? 'both';
    const dir: 'in' | 'out' | 'both' =
      dirRaw === 'in' || dirRaw === 'out' || dirRaw === 'both' ? dirRaw : 'both';
    return await handleTurnNeighbors(turnId, depth, dir, db);
  }

  const pathMatch = path.match(/^\/api\/graph\/turns\/([^/]+)\/path$/);
  if (pathMatch) {
    const fromTurn = pathPart(pathMatch[1]);
    const toTurn = url.searchParams.get('to') ?? '';
    return await handleTurnPath(fromTurn, toTurn, db);
  }

  // 통합 flow — ego(좌→우 의존성) + sequential(위→아래 인과) 단일 SoT.
  if (path === '/api/graph/unified-flow') {
    return await handleUnifiedFlow(url, db);
  }

  return null;
}

// =============================================================================
// 기존 핸들러 (변경 없음 — sequential-flow 시기와 동일)
// =============================================================================

async function handleSessionInitial(sessionId: string, _recentTurns: number, _db: Database): Promise<Response> {
  if (!getCircuitBreaker().allowsTraffic()) {
    return jsonResponse({ success: true, data: emptyGraphResponse('circuit open') });
  }
  try {
    const client = await getLadybugClient();
    const result = await bfsTurnsNear(client, { centerTurnId: '__session__:' + sessionId, depth: 1, direction: 'both' });
    getCircuitBreaker().recordSuccess();
    return jsonResponse({ success: true, data: summarizeBfs(result) });
  } catch (err) {
    if (!(err instanceof LadybugUnavailableError)) getCircuitBreaker().recordFailure(err);
    return jsonResponse({ success: true, data: emptyGraphResponse(`primary failed: ${err}`) });
  }
}

async function handleTurnNeighbors(turnId: string, depth: number, dir: 'in' | 'out' | 'both', _db: Database): Promise<Response> {
  if (!getCircuitBreaker().allowsTraffic()) {
    return jsonResponse({ success: true, data: emptyGraphResponse('circuit open') });
  }
  try {
    const client = await getLadybugClient();
    const result = await bfsTurnsNear(client, { centerTurnId: turnId, depth, direction: dir });
    getCircuitBreaker().recordSuccess();
    return jsonResponse({ success: true, data: summarizeBfs(result) });
  } catch (err) {
    if (!(err instanceof LadybugUnavailableError)) getCircuitBreaker().recordFailure(err);
    return jsonResponse({ success: true, data: emptyGraphResponse(`primary failed: ${err}`) });
  }
}

async function handleTurnPath(_fromTurn: string, _toTurn: string, _db: Database): Promise<Response> {
  return jsonResponse({
    success: true,
    data: emptyGraphResponse('endpoint planned — implementation in follow-up PR'),
  });
}

// =============================================================================
// /api/graph/unified-flow — 통합 메타 문서 흐름
// =============================================================================

const ALLOWED_KINDS: ReadonlyArray<MetaDocKind> = ['command', 'skill', 'agent', 'mcp', 'tool'];

/**
 * GET /api/graph/unified-flow — ego + sequential 통합 응답.
 *
 * 입력 (query param):
 *   center_kind, center_name (필수)
 *   depth     : 1~30 (선택, 기본 30) — Ladybug 가변 path 상한 30 과 동일.
 *               (과거 1~7 제한은 SQLite ego BFS 잔재. 그래프 DB 이관 후 무제한 정책.)
 *   fromTs, toTs : unix ms (선택)
 *   project   : 선택 — 그 프로젝트(별칭 포함) 세션의 호출만 센다. SQLite sessions 에서 세션 ID 를 풀어
 *               그래프 쿼리(시드·코호트 턴 수·중심 지표)에 넘긴다. 예전엔 무시해 카탈로그 숫자와
 *               어긋났다(ux-clarity 점검 M-10). '__global__' 이거나 없으면 전체.
 *
 * 응답:
 *   { success: true, data: { nodes, edges, columns, meta } }
 *   center 미지정 / kind 미지원 / graph DB 미가용 시 빈 응답 + note.
 */
/**
 * 프로젝트 이름(별칭 포함) → 세션 ID 목록. 전체 보기면 null(거르지 않음).
 * 그래프 Session 노드에는 개명 전 이름(별칭)이 반영되지 않아 SQLite 를 단일 출처로 쓴다.
 */
export function resolveProjectSessionIds(db: Database, project: string | null): string[] | null {
  if (!project || project === '__global__' || project === '__all__') return null;
  const m = projectNameIn(db, 'project_name', project);
  const rows = db.query(`SELECT id FROM sessions WHERE ${m.sql}`).all(...m.params) as Array<{ id: string }>;
  return rows.map((r) => r.id);
}

async function handleUnifiedFlow(url: URL, db: Database): Promise<Response> {
  const centerKindRaw = url.searchParams.get('center_kind');
  const centerName = url.searchParams.get('center_name');
  const depthRaw = url.searchParams.get('depth');
  const fromTs = parseTs(url.searchParams.get('fromTs'));
  const toTs = parseTs(url.searchParams.get('toTs'));

  if (!centerKindRaw || !(ALLOWED_KINDS as readonly string[]).includes(centerKindRaw) || !centerName) {
    return jsonResponse({
      success: true,
      data: emptyUnifiedFlow(centerKindRaw as MetaDocKind | null, centerName, 'center_kind/name required'),
    });
  }
  const centerKind = centerKindRaw as MetaDocKind;
  // depth 정책: unified-flow.ts 의 DEFAULT_DEPTH=MAX_DEPTH=30 과 일치시킨다.
  //   - depthRaw 누락 → 30 (사실상 무제한, Ladybug 가변 path 상한)
  //   - depthRaw 존재 → [1, 30] clamp.
  const depth = depthRaw ? Math.max(1, Math.min(30, parseInt(depthRaw, 10) || 30)) : 30;

  if (!GRAPH_ENABLED) {
    return jsonResponse({ success: true, data: emptyUnifiedFlow(centerKind, centerName, 'graph is not used in this build', true) });
  }
  const breaker = getCircuitBreaker();
  if (!breaker.allowsTraffic()) {
    return jsonResponse({
      success: true,
      data: emptyUnifiedFlow(centerKind, centerName, 'circuit open', true),
    });
  }

  try {
    const client = await getLadybugClient();
    const projectSessionIds = resolveProjectSessionIds(db, url.searchParams.get('project'));
    const raw = await getUnifiedFlow(client, { centerKind, centerName, depth, fromTs, toTs, projectSessionIds });
    const enriched = await enrichUnifiedFlow(raw, client, centerKind, centerName, fromTs, toTs, projectSessionIds);
    breaker.recordSuccess();
    return jsonResponse({ success: true, data: enriched });
  } catch (err) {
    if (!(err instanceof LadybugUnavailableError)) breaker.recordFailure(err);
    console.warn(`[graph-route] unified-flow failed: ${err}`);
    return jsonResponse({
      success: true,
      data: emptyUnifiedFlow(centerKind, centerName, `graph DB unavailable: ${err instanceof Error ? err.message : String(err)}`, true),
    });
  }
}

/**
 * 빈 응답. unavailable=true 는 "그래프를 읽지 못함"(회로 열림·클라이언트 실패) — 화면은 "호출 이력이 아직 없습니다" 가 아니라
 * "관계 그래프를 읽지 못했습니다" 를 보인다(P2, CON-019: 데이터 없음과 읽지 못함을 같은 문구로 보이지 않는다).
 * 표(/api/meta-docs)는 SQLite 라 같은 시각에 호출 수가 보일 수 있다 — 출처가 다르다.
 */
function emptyUnifiedFlow(
  centerKind: MetaDocKind | null,
  centerName: string | null,
  note: string,
  unavailable = false,
): UnifiedFlowResult & { note: string; unavailable?: true } {
  return {
    ...(unavailable ? { unavailable: true as const } : {}),
    nodes: [],
    edges: [],
    columns: [],
    meta: {
      centerKind: centerKind ?? 'tool',
      centerName: centerName ?? '',
      depth: 30,
      seedCount: 0,
      cycleDetected: false,
      durationMs: 0,
    },
    note,
  };
}

// =============================================================================
// enrichUnifiedFlow — raw ToolCall 단위 → (kind, name) 카드 단위 응답
// =============================================================================

/**
 * UnifiedFlowResult 의 raw ToolCall 단위 노드를 (kind, name) 단위 카드로 합성.
 *
 * 처리 단계:
 *   1) cohort 의 (kind, name) 단위 distinct turn count 집계 (Cypher 1회)
 *   2) centerTurns / centerInvocations / totalTurns 집계 (Cypher 1회)
 *   3) 같은 (kind, name) 의 raw 노드들을 합성 id `${kind}::${name}` 로 dedup
 *   4) 컬럼별 MCP 그룹핑 (같은 server 의 mcp 도구 2+ → group 카드 1개 + subRows)
 *   5) center 카드 HOT pill (centerTurns/totalTurns ≥ 0.4)
 *   6) 엣지 (멤버 → group) 재라우팅 + dedup + strength 결정 (pct 기반)
 *
 * 카드 표면 SSoT (이전 ego/sequential 양쪽과 동일):
 *   - count : 중심 문서와 같은 턴에 함께 쓰인 distinct turn count(동시 등장)
 *   - pct   : count / centerTurns (0~1 — 동시 등장이라 100% 를 넘지 않는다)
 *   - invocations : center 만, COUNT(*)
 *   - subRows : MCP 그룹 카드의 도구 리스트
 *   - pills : ['hot'] (center 한정)
 */
export async function enrichUnifiedFlow(
  raw: UnifiedFlowResult,
  client: LadybugClient,
  centerKind: MetaDocKind,
  centerName: string,
  fromTs: number | undefined,
  toTs: number | undefined,
  sessionIds: string[] | null = null,
): Promise<UnifiedFlowResult> {
  if (raw.nodes.length === 0) return raw;

  // ── 1) cohort (kind, name) 단위 distinct turn count ──────────────────────
  const cohortPairs = collectCohortPairs(raw.nodes, centerKind, centerName);
  const statsByKey = await fetchCohortTurnCounts(
    client, cohortPairs, fromTs, toTs, sessionIds, { kind: centerKind, name: centerName },
  );

  // ── 2) centerTurns / centerInvocations / totalTurns ─────────────────────
  //   프로젝트가 선택되면 카드 숫자·백분율도 그 프로젝트 세션으로 센다(시드와 같은 범위, M-10).
  const { centerTurns, centerInvocations, totalTurns } = await fetchCenterMetrics(
    client,
    centerKind,
    centerName,
    fromTs,
    toTs,
    sessionIds,
  );

  // ── 3) (kind, name) 합성 — raw ToolCall 단위 → 카드 단위 ────────────────
  const synth = synthesizeByKindName(raw, centerKind, centerName, statsByKey, centerTurns, centerInvocations);

  // ── 4) MCP 그룹핑 — column 별 같은 server 2+ → group ────────────────────
  const grouped = applyMcpGrouping(synth.nodes, synth.columns, centerTurns, statsByKey);

  // ── 5) center HOT pill ───────────────────────────────────────────────────
  const centerPills: ('hot')[] | undefined =
    totalTurns > 0 && centerTurns / totalTurns >= HOT_PILL_THRESHOLD ? ['hot'] : undefined;
  const finalNodes = grouped.nodes.map((n) =>
    n.type === 'center'
      ? { ...n, data: { ...n.data, pills: centerPills } }
      : n,
  );

  // ── 6) 엣지 재라우팅 + dedup (strength 는 unified-flow 의 인접쌍 빈도 보존) ───
  const finalEdges = reroutedEdges(raw.edges, synth.memberToCardId, grouped.memberToGroupId);

  return {
    nodes: finalNodes,
    edges: finalEdges,
    columns: grouped.columns,
    meta: raw.meta,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// enrichUnifiedFlow 내부 헬퍼
// ─────────────────────────────────────────────────────────────────────────────

interface KindNamePair {
  kind: MetaDocKind;
  name: string;
}

function collectCohortPairs(
  nodes: UnifiedFlowNode[],
  centerKind: MetaDocKind,
  centerName: string,
): KindNamePair[] {
  const seen = new Set<string>();
  const out: KindNamePair[] = [];
  for (const n of nodes) {
    if (n.type === 'center') continue;
    if (n.data.kind === centerKind && n.data.name === centerName) continue;
    const key = `${n.data.kind}::${n.data.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: n.data.kind, name: n.data.name });
  }
  return out;
}

interface CohortStat {
  count: number;
  pct: number;
  /** count 를 이룬 턴 id(중심과 같은 턴) — MCP 묶음 카드가 멤버 턴을 겹치지 않게 합칠 때 쓴다. 응답에는 싣지 않는다. */
  turnIds?: string[];
}

/**
 * cohort 의 각 (kind, name) 가 **중심 문서와 같은 턴에** 함께 쓰인 distinct turn 수(동시 등장).
 *
 * 카드 라벨 `n 턴 · p%` 의 p = n / 중심 턴 수다. 예전에는 n 을 기간 전체에서 그 문서가 쓰인 턴으로 세어
 * 이웃을 중심보다 자주 쓰면 100% 를 넘었다(검증: '29 턴 116%'). 그래서 중심 문서의 턴 id 를 먼저 읽고
 * `tc.turn_id IN $centerTurnIds` 로 거른다(시간·프로젝트 범위는 중심 턴 수 fetchCenterMetrics 와 같다).
 *
 * Cypher 패턴 (Ladybug walk semantic — 가변 IN list):
 *   UNWIND $pairs AS p
 *   MATCH (md:MetaDocument {kind: p.kind, name: p.name}) <-[:USES]- (tc:ToolCall)
 *   WHERE [시간 필터]
 *   RETURN md.kind, md.name, count(DISTINCT tc.turn_id) AS turnCount
 *
 * Ladybug 가 UNWIND 를 미지원하는 경우, kind+name 별 OR 조건으로 풀어 1쿼리에 처리:
 *   WHERE (md.kind = $k0 AND md.name = $n0) OR (md.kind = $k1 AND md.name = $n1) ...
 */
async function fetchCohortTurnCounts(
  client: LadybugClient,
  pairs: KindNamePair[],
  fromTs: number | undefined,
  toTs: number | undefined,
  sessionIds: string[] | null = null,
  center: KindNamePair | null = null,
): Promise<Map<string, CohortStat>> {
  const map = new Map<string, CohortStat>();
  if (pairs.length === 0) return map;
  const centerTurnIds = center ? await fetchCenterTurnIds(client, center, fromTs, toTs, sessionIds) : null;
  if (centerTurnIds !== null && centerTurnIds.length === 0) return map;

  // OR 분기로 풀어내기 — UNWIND 대신 안전한 표현.
  const conds: string[] = [];
  const params: Record<string, unknown> = {};
  pairs.forEach((p, i) => {
    conds.push(`(md.kind = $k${i} AND md.name = $n${i})`);
    params[`k${i}`] = p.kind;
    params[`n${i}`] = p.name;
  });

  const timeConds: string[] = [];
  if (fromTs !== undefined) { timeConds.push('tc.started_at >= $fromTs'); params.fromTs = fromTs; }
  if (toTs !== undefined) { timeConds.push('tc.started_at <= $toTs'); params.toTs = toTs; }
  if (sessionIds !== null) { timeConds.push('tc.session_id IN $sessionIds'); params.sessionIds = sessionIds; }
  if (centerTurnIds !== null) { timeConds.push('tc.turn_id IN $centerTurnIds'); params.centerTurnIds = centerTurnIds; }
  const timeClause = timeConds.length > 0 ? ` AND ${timeConds.join(' AND ')}` : '';

  const cypher =
    `MATCH (md:MetaDocument) <-[:USES]- (tc:ToolCall) ` +
    `WHERE (${conds.join(' OR ')})${timeClause} ` +
    `RETURN md.kind AS kind, md.name AS name, collect(DISTINCT tc.turn_id) AS turnIds`;

  try {
    const result = await client.query(cypher, params);
    // centerTurns 가 0 이면 pct 계산 불가 — 호출자가 0 처리.
    for (const r of result.rows) {
      const key = `${String(r.kind)}::${String(r.name)}`;
      const turnIds = Array.isArray(r.turnIds) ? (r.turnIds as unknown[]).map(String) : [];
      map.set(key, { count: turnIds.length, pct: 0, turnIds }); // pct 는 centerTurns 알아낸 후 채움
    }
  } catch (err) {
    console.warn(`[graph-route] fetchCohortTurnCounts failed: ${err}`);
  }
  return map;
}

/** 중심 문서가 쓰인 턴 id(시간·프로젝트 범위는 fetchCenterMetrics 의 centerTurns 와 같다). */
async function fetchCenterTurnIds(
  client: LadybugClient,
  center: KindNamePair,
  fromTs: number | undefined,
  toTs: number | undefined,
  sessionIds: string[] | null,
): Promise<string[]> {
  const params: Record<string, unknown> = { centerKind: center.kind, centerName: center.name };
  const conds: string[] = [];
  if (fromTs !== undefined) { conds.push('tc.started_at >= $fromTs'); params.fromTs = fromTs; }
  if (toTs !== undefined) { conds.push('tc.started_at <= $toTs'); params.toTs = toTs; }
  if (sessionIds !== null) { conds.push('tc.session_id IN $sessionIds'); params.sessionIds = sessionIds; }
  const where = conds.length > 0 ? ` WHERE ${conds.join(' AND ')}` : '';
  try {
    const r = await client.query(
      `MATCH (md:MetaDocument {kind: $centerKind, name: $centerName}) <-[:USES]- (tc:ToolCall)${where} ` +
        `RETURN collect(DISTINCT tc.turn_id) AS turnIds`,
      params,
    );
    const ids = r.rows[0]?.turnIds;
    return Array.isArray(ids) ? (ids as unknown[]).map(String) : [];
  } catch (err) {
    console.warn(`[graph-route] fetchCenterTurnIds failed: ${err}`);
    return [];
  }
}

async function fetchCenterMetrics(
  client: LadybugClient,
  centerKind: MetaDocKind,
  centerName: string,
  fromTs: number | undefined,
  toTs: number | undefined,
  sessionIds: string[] | null = null,
): Promise<{ centerTurns: number; centerInvocations: number; totalTurns: number }> {
  const params: Record<string, unknown> = { centerKind, centerName };
  const timeConds: string[] = [];
  if (fromTs !== undefined) { timeConds.push('tc.started_at >= $fromTs'); params.fromTs = fromTs; }
  if (toTs !== undefined) { timeConds.push('tc.started_at <= $toTs'); params.toTs = toTs; }
  if (sessionIds !== null) { timeConds.push('tc.session_id IN $sessionIds'); params.sessionIds = sessionIds; }
  const timeClause = timeConds.length > 0 ? ` WHERE ${timeConds.join(' AND ')}` : '';

  let centerTurns = 0;
  let centerInvocations = 0;
  try {
    const r = await client.query(
      `MATCH (md:MetaDocument {kind: $centerKind, name: $centerName}) <-[:USES]- (tc:ToolCall)` +
        timeClause +
        ` RETURN count(DISTINCT tc.turn_id) AS centerTurns, count(tc) AS centerInvocations`,
      params,
    );
    if (r.rows.length > 0) {
      centerTurns = Number(r.rows[0].centerTurns) || 0;
      centerInvocations = Number(r.rows[0].centerInvocations) || 0;
    }
  } catch (err) {
    console.warn(`[graph-route] fetchCenterMetrics (center) failed: ${err}`);
  }

  // totalTurns — HOT pill 분모. 전체 Turn 수 (시간 필터 적용).
  let totalTurns = 0;
  try {
    const turnParams: Record<string, unknown> = {};
    const turnConds: string[] = [];
    if (fromTs !== undefined) { turnConds.push('t.started_at >= $fromTs'); turnParams.fromTs = fromTs; }
    if (toTs !== undefined) { turnConds.push('t.started_at <= $toTs'); turnParams.toTs = toTs; }
    if (sessionIds !== null) { turnConds.push('t.session_id IN $sessionIds'); turnParams.sessionIds = sessionIds; }
    const turnWhere = turnConds.length > 0 ? ` WHERE ${turnConds.join(' AND ')}` : '';
    const r2 = await client.query(`MATCH (t:Turn)${turnWhere} RETURN count(DISTINCT t.id) AS totalTurns`, turnParams);
    if (r2.rows.length > 0) totalTurns = Number(r2.rows[0].totalTurns) || 0;
  } catch (err) {
    console.warn(`[graph-route] fetchCenterMetrics (total) failed: ${err}`);
  }

  return { centerTurns, centerInvocations, totalTurns };
}

interface SynthResult {
  nodes: UnifiedFlowNode[];
  columns: UnifiedFlowColumn[];
  /** raw ToolCall id → 합성 카드 id 매핑 (엣지 재라우팅 용). */
  memberToCardId: Map<string, string>;
}

/**
 * raw ToolCall 단위 노드 → (kind, name) 단위 합성 카드.
 *   - 같은 (kind, name) 의 노드들 중 *가장 작은 column 인덱스* 의 노드를 대표로 채택
 *   - count/pct/invocations 는 statsByKey 에서 부착
 *   - column.nodeIds 도 합성 id 로 재구성 (dedup)
 */
function synthesizeByKindName(
  raw: UnifiedFlowResult,
  centerKind: MetaDocKind,
  centerName: string,
  statsByKey: Map<string, CohortStat>,
  centerTurns: number,
  centerInvocations: number,
): SynthResult {
  const cardIdFor = (kind: MetaDocKind, name: string): string => `${kind}::${name}`;
  const CENTER_ID = 'center';

  const memberToCardId = new Map<string, string>();
  const cardsByKey = new Map<string, UnifiedFlowNode>();

  for (const n of raw.nodes) {
    if (n.type === 'center') {
      cardsByKey.set(CENTER_ID, {
        ...n,
        id: CENTER_ID,
        data: {
          ...n.data,
          count: centerTurns,
          pct: 1,
          invocations: centerInvocations,
        },
      });
      memberToCardId.set(n.id, CENTER_ID);
      continue;
    }
    // seed (center kind == 자기 자신) → center 카드로 흡수.
    if (n.data.kind === centerKind && n.data.name === centerName) {
      memberToCardId.set(n.id, CENTER_ID);
      continue;
    }

    const cardId = cardIdFor(n.data.kind, n.data.name);
    memberToCardId.set(n.id, cardId);

    const stat = statsByKey.get(cardId);
    const count = stat?.count ?? 0;
    const pct = centerTurns > 0 ? count / centerTurns : 0;
    statsByKey.set(cardId, { count, pct, turnIds: stat?.turnIds }); // pct 채움 (다른 호출자도 참조 가능)

    const existing = cardsByKey.get(cardId);
    if (!existing) {
      cardsByKey.set(cardId, {
        ...n,
        id: cardId,
        data: {
          ...n.data,
          count,
          pct,
        },
      });
    } else {
      // 더 가까운 column (center 에 가까운 쪽) 우선 — 이미 정한 카드 위치를 유지.
      // started_at 은 가장 이른 값으로 갱신.
      if (n.data.started_at < existing.data.started_at) {
        existing.data.started_at = n.data.started_at;
      }
      if (Math.abs(n.data.depth) < Math.abs(existing.data.depth)) {
        existing.data.depth = n.data.depth;
        existing.data.column = n.data.column;
        existing.data.layerTone = n.data.layerTone;
        if (n.data.timeline !== undefined) existing.data.timeline = n.data.timeline;
      }
    }
  }

  // columns 재구성 — 멤버 id 들을 합성 카드 id 로 dedup.
  const columns: UnifiedFlowColumn[] = raw.columns.map((col) => {
    const seen = new Set<string>();
    const newIds: string[] = [];
    for (const memberId of col.nodeIds) {
      const cardId = memberToCardId.get(memberId);
      if (!cardId) continue;
      if (seen.has(cardId)) continue;
      seen.add(cardId);
      newIds.push(cardId);
    }
    return { ...col, nodeIds: newIds };
  });

  return {
    nodes: [...cardsByKey.values()],
    columns,
    memberToCardId,
  };
}

/**
 * 컬럼별 MCP 그룹핑 — 같은 server 의 mcp 도구가 2+ 인 경우 group 카드 1개로 합성.
 *   - server 단위 group id `mcp-group::<server>::col<column>` 부여
 *   - 멤버는 column.nodeIds 에서 제거, group 카드 1개로 대체
 *   - 단일 멤버 server 는 group 화 하지 않음
 */
function applyMcpGrouping(
  cards: UnifiedFlowNode[],
  columns: UnifiedFlowColumn[],
  centerTurns: number,
  statsByKey: Map<string, CohortStat> = new Map(),
): {
  nodes: UnifiedFlowNode[];
  columns: UnifiedFlowColumn[];
  memberToGroupId: Map<string, string>;
} {
  const cardById = new Map(cards.map((c) => [c.id, c]));
  const memberToGroupId = new Map<string, string>();
  const newCards: UnifiedFlowNode[] = [];

  const newColumns: UnifiedFlowColumn[] = columns.map((col) => {
    // 이 컬럼 안의 mcp 카드 → server 별 grouping.
    const serverGroups = new Map<string, UnifiedFlowNode[]>();
    const orderedIds: string[] = [];
    for (const id of col.nodeIds) {
      const card = cardById.get(id);
      if (!card) continue;
      if (card.data.kind !== 'mcp') {
        orderedIds.push(id);
        continue;
      }
      const parsed = parseMcpToolName(card.data.name);
      if (!parsed) {
        orderedIds.push(id);
        continue;
      }
      const acc = serverGroups.get(parsed.server);
      if (acc) {
        acc.push(card);
      } else {
        serverGroups.set(parsed.server, [card]);
        // 그룹 placeholder 위치 보존 — server 첫 등장 위치에 group id 또는 single id 가 들어감.
        orderedIds.push(`__mcp_placeholder__::${parsed.server}`);
      }
    }

    // server 별 single/group 결정.
    const placeholderToFinalId = new Map<string, string>();
    for (const [server, members] of serverGroups.entries()) {
      const placeholder = `__mcp_placeholder__::${server}`;
      if (members.length === 1) {
        placeholderToFinalId.set(placeholder, members[0].id);
      } else {
        const groupId = `mcp-group::${server}::col${col.depth}`;
        placeholderToFinalId.set(placeholder, groupId);
        for (const m of members) memberToGroupId.set(m.id, groupId);

        // group 카드 합성.
        // 묶음 턴 수 = 멤버 중 아무 도구나 중심과 함께 쓰인 **고유** 턴 수. 멤버 수를 그냥 더하면 한 턴에 두 도구를
        //   쓴 턴을 두 번 세어 100% 를 넘는다. 턴 id 를 모르면(통계 없음) 예전처럼 더한다.
        const memberTurns = members.map((m) => statsByKey.get(m.id)?.turnIds);
        const totalCount = memberTurns.every((t) => t !== undefined)
          ? new Set(memberTurns.flatMap((t) => t!)).size
          : members.reduce((s, m) => s + (m.data.count ?? 0), 0);
        const pct = centerTurns > 0 ? totalCount / centerTurns : 0;
        const earliest = members.reduce(
          (mn, m) => Math.min(mn, m.data.started_at),
          Number.POSITIVE_INFINITY,
        );
        const tone = members.reduce((mn, m) => Math.min(mn, m.data.layerTone), 4);
        newCards.push({
          id: groupId,
          type: 'mcp',
          data: {
            kind: 'mcp',
            name: server,
            started_at: Number.isFinite(earliest) ? earliest : 0,
            depth: members[0].data.depth,
            layer: members[0].data.layer,
            column: members[0].data.column,
            layerTone: tone,
            count: totalCount,
            pct,
            subRows: members.map((m) => {
              const parsed = parseMcpToolName(m.data.name);
              return {
                fullName: m.data.name,
                toolName: parsed?.tool ?? m.data.name,
                count: m.data.count ?? 0,
                pct: Math.round(((m.data.pct ?? 0) * 1000)) / 10, // 0~100 정수
              };
            }),
          },
          _hydrated: true,
        });
      }
    }

    // placeholder → 최종 id 치환.
    const finalIds = orderedIds.map((id) => placeholderToFinalId.get(id) ?? id);

    return { ...col, nodeIds: finalIds };
  });

  // 살아남은 멤버 카드들 (group 으로 흡수되지 않은). center 카드도 포함.
  for (const card of cards) {
    if (memberToGroupId.has(card.id)) continue;
    newCards.push(card);
  }

  return { nodes: newCards, columns: newColumns, memberToGroupId };
}

/**
 * 엣지 재라우팅 + dedup. strength 는 unified-flow 가 부여한 *인접쌍 빈도* 를 보존한다
 * ("X 다음 Y" 가 cohort turn 들에서 얼마나 자주 관찰됐는지). 노드 pct 로 재계산하지
 * 않는다 — 그래야 시퀀스 빈도 의미가 소거되지 않는다.
 *   - raw 엣지의 source/target ((kind,name) 카드 id) → (있다면) MCP group id 로 remap
 *   - source == target (self-loop) 제거
 *   - 동일 (source, target, type) 중복 시 *더 강한* strength 유지 (MCP 그룹핑 병합 대비)
 */
function reroutedEdges(
  rawEdges: UnifiedFlowEdge[],
  memberToCardId: Map<string, string>,
  memberToGroupId: Map<string, string>,
): UnifiedFlowEdge[] {
  const remap = (id: string): string => {
    const cardId = memberToCardId.get(id) ?? id;
    return memberToGroupId.get(cardId) ?? cardId;
  };
  const rank: Record<string, number> = { sparse: 0, weak: 1, medium: 2, strong: 3 };

  const seen = new Map<string, UnifiedFlowEdge>();
  for (const e of rawEdges) {
    const source = remap(e.source);
    const target = remap(e.target);
    if (source === target) continue;
    const key = `${source}->${target}::${e.type}`;
    const strength = e.type === 'AFTER' ? 'sparse' : (e.strength ?? 'sparse');
    const candidate: UnifiedFlowEdge = {
      id: `${source}->${target}`,
      source,
      target,
      type: e.type,
      strength,
      data: e.data,
    };
    const prev = seen.get(key);
    if (!prev || rank[strength] > rank[prev.strength ?? 'sparse']) {
      seen.set(key, candidate);
    }
  }
  return [...seen.values()];
}

// =============================================================================
// /api/graph/dlq — DLQ 목록 조회 + 수동 복구
// =============================================================================

/**
 * GET /api/graph/dlq?limit=N
 *
 * dead=1 로 격리된 outbox row 목록 반환. status 진단용.
 * query param:
 *   limit: 최대 반환 건수 (기본 50, 상한 500).
 */
function handleDlqList(url: URL, db: Database): Response {
  const limit = Math.min(parseIntParam(url.searchParams.get('limit'), 50), 500);
  const letters = readDeadLetters(db, limit);
  return jsonResponse({ success: true, data: { deadLetters: letters, count: letters.length } });
}

/**
 * POST /api/graph/dlq/resurrect
 *
 * dead=1 row 를 dead=0 으로 reset 해 다음 tick 에서 재처리되도록 한다.
 * **운영자 명시 호출 전용** — 자동 스케줄러에서 호출하지 말 것.
 *
 * body (optional JSON):
 *   { ids: number[] }  — 생략 시 전체 dead=1 복구.
 *
 * cold rebuild 로는 복구 불가(throwAwayAndRebuild 제거됨) — 이 엔드포인트가 유일한
 * dead=1 → dead=0 복구 경로다.
 */
async function handleDlqResurrect(req: Request, db: Database): Promise<Response> {
  let ids: number[] | undefined;
  try {
    const text = await req.text();
    if (text.trim().length > 0) {
      const body = JSON.parse(text) as unknown;
      if (
        typeof body === 'object' &&
        body !== null &&
        'ids' in body &&
        Array.isArray((body as { ids: unknown }).ids)
      ) {
        ids = ((body as { ids: unknown[] }).ids).filter((x): x is number => typeof x === 'number');
      }
    }
  } catch {
    return jsonResponse({ success: false, error: 'Invalid JSON body' }, 400);
  }

  const resurrected = resurrectDeadLetters(db, ids);
  return jsonResponse({
    success: true,
    data: { resurrected, message: `${resurrected} row(s) reset to dead=0 — will be retried on next tick` },
  });
}

// =============================================================================
// /api/graph/status — 운영 진단
// =============================================================================

function handleStatus(): Response {
  const circuit = getCircuitBreaker();
  const worker = getSyncWorkerStatus();
  return jsonResponse({
    success: true,
    data: {
      circuit: {
        state: circuit.getState(),
        consecutiveFailures: circuit.getConsecutiveFailures(),
        fallbackRate: Number(circuit.getFallbackRate().toFixed(3)),
      },
      sync: worker,
      // 클라이언트를 열지 못하면(failed) 회로·동기화가 정상이어도 그래프를 읽을 수 없다(P2).
      client: getLadybugClientStatus(),
    },
  });
}

// =============================================================================
// 유틸
// =============================================================================

function parseTs(v: string | null): number | undefined {
  if (v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function summarizeBfs(result: FlowBfsResult): { nodes: unknown[]; edges: unknown[] } {
  return { nodes: result.nodes, edges: result.edges };
}

function emptyGraphResponse(reason: string): { nodes: unknown[]; edges: unknown[]; note: string } {
  return { nodes: [], edges: [], note: reason };
}

function parseIntParam(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return n;
}
