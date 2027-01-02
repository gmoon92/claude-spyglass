/**
 * Request Turn 집계 — 세션별 turn 단위 데이터 조립.
 *
 * @description
 *   srp-redesign Phase 1A: storage/queries/request.ts(1165줄)를 변경 이유별로 분해한 결과.
 *   이 파일의 변경 이유: "Turn 인터리빙·집계 정책 변경"
 *   (turn_id 기반 prompt + tool_calls + responses 조합 방식, 캐시 합산, system_hash cross-link 등).
 *
 *   같은 모듈로 응집해야 할 동기:
 *   - TurnToolCall / TurnResponse / TurnItem 인터페이스가 getTurnsBySession 출력 contract
 *   - 4단계 쿼리(turnSummaries + promptRows + toolRows + responseRows + systemRows)가
 *     동일 규칙으로 조합되어야 일관성 보장
 *
 *   read.ts와 분리한 이유:
 *   - 단순 read는 SELECT 결과를 그대로 반환하지만, turn은 4쿼리 합성 + 캐시 누적 + 인터리빙 등
 *     도메인 변환 로직이 무거움 → 변경 이유가 read 정책과 명백히 다름
 *
 *   ACTIVE_REQUEST_FILTER_SQL은 read.ts에서 정의된 정책을 그대로 사용 (단일 SSoT).
 *
 * 외부 시그니처(`@spyglass/storage` barrel)는 그대로 유지 — 이 파일을 통해 re-export.
 */

import type { Database } from 'bun:sqlite';
import type { ContextWhy } from '@spyglass/types';
import { resolveSystemReminders } from '../system-reminder';
import type { Request } from '../../schema';
import { refreshMcpDetails } from './mcp-detail';
import { ACTIVE_REQUEST_FILTER_SQL } from './read';
import { claudeVersion } from '../../domain/context-basis';
import { getMainThreadContextByTurn } from '../proxy';
import { decodeText } from '../../payload-codec';
import { getActiveKey } from '../../runtime/encryption';

// =============================================================================
// 턴 집계 (Turn View)
// =============================================================================

/** 턴 내 tool_call 항목 */
export interface TurnToolCall {
  id: string;
  type: 'tool_call';
  timestamp: number;
  tool_name: string | null;
  tool_detail: string | null;
  tokens_input: number;
  tokens_output: number;
  tokens_total: number;
  duration_ms: number;
  payload: string | null;
  /** Skill/Agent 의 실제 지시문(args/description) — 피드 MESSAGE 가 tool_detail(이름) 대신 표시.
   *  hook(extractPreview) 신규 수집 + Migration 064 백필. 그 외 도구는 보통 null.
   *  optional — getTurnsBySession 주 경로가 채우고, orphan 병합 등 일부 생성처는 생략(미표시 폴백). */
  preview?: string | null;
  event_type: string | null;
  model: string | null;
  /** data-honesty-ui: 자식 도구 호출 추적 (sub-agent transcript) */
  parent_tool_use_id: string | null;
  /**
   * 이 호출의 tool_use_id. Agent 호출이면 서브에이전트 실행(GET /api/sessions/:id/subagent-usage 의 agent_tool_use_id)과
   * 잇는 칩 키다(4.17 F26 — 빠지면 실행이 있어도 칩이 '—'). optional — orphan 병합 등 일부 생성처는 생략.
   */
  tool_use_id?: string | null;
  /** data-honesty-ui: 'high'|'low'|'error' (UI에서 신뢰도 표지에 사용) */
  tokens_confidence: string | null;
  /** 이 호출을 만든 API 응답의 캐시 읽기·쓰기 토큰. optional — orphan 병합 등 일부 생성처는 생략(ux-clarity A5). */
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
}

/**
 * 턴 내 assistant 응답.
 * v22 이후 한 turn 안에 여러 건 존재 가능 (도구 호출 사이사이의 중간 텍스트 응답).
 * - source='claude-code-hook'  : Stop 훅의 last_assistant_message (턴 종료 시 1건)
 * - source='transcript-assistant-text' : transcript에서 추출한 중간 응답 (PostToolUse마다 보강)
 */
export interface TurnResponse {
  id: string;
  timestamp: number;
  preview: string | null;
  payload: string | null;
  tokens_input: number;
  tokens_output: number;
  tokens_total: number;
  model: string | null;
  /** data-honesty-ui: 응답 메타 신뢰도 ('high'|'low'|'error') */
  tokens_confidence: string | null;
  /** 캐시 읽기·쓰기 토큰(ux-clarity A5 — 예전엔 prompt 에만 실려 세션 캐시 집계가 0% 로 보였다). */
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
}

/** 턴 항목 */
export interface TurnItem {
  turn_id: string;
  turn_index: number;
  started_at: number;
  prompt: {
    id: string;
    timestamp: number;
    /**
     * turn-prompt-preview-regression ADR-001: prompt 본문 미리보기.
     * requests.preview 컬럼(v7+) SSoT. hook(server/src/hook/preview.ts)이 prompt 행에도 정상 저장.
     * 클라이언트 카드 헤더 Row 2(.turn-card-prompt-row)가 이 값을 1급 시각 요소로 노출 —
     * undefined가 되면 선행 라운드 turn-header-prompt-prominence ADR-002의 의도가 무효화된다.
     * null은 명시적 — 클라이언트는 turn.prompt?.preview 분기로 처리 가능.
     */
    preview: string | null;
    /** requests.prompt_origin(human|auto|unknown, 옛 행 NULL) — 서버 turns 라우트가 턴 origin 으로 정한다(5.2 S21). */
    prompt_origin?: string | null;
    tokens_input: number;
    tokens_output: number;
    tokens_total: number;
    duration_ms: number;
    model: string | null;
    payload: string | null;
    cache_read_tokens: number;
    cache_creation_tokens: number;
    context_tokens: number;
    /** context_tokens 를 잰 호출의 때와 그때의 Claude Code 버전. 모르면 null. */
    context_at: number | null;
    claude_version: string | null;
    /** data-honesty-ui: prompt 메타 신뢰도 ('high'|'low'|'error') */
    tokens_confidence: string | null;
    /**
     * context-window-derivation: 이 턴 prompt 요청의 anthropic-beta 헤더 (proxy_requests join).
     * (예: `context-1m-2025-08-07` 포함 → 1M; Opus 4.7은 GA 1M이므로 beta 무관).
     */
    anthropic_beta: string | null;
    /**
     * context_tokens 를 나눌 값과 그 까닭. 화면은 스스로 어림하지 않고 이것만 보인다.
     * routes/sessions.ts 가 응답을 만들 때 채운다. getTurnsBySession 은 채우지 않는다.
     */
    window_max?: number;
    window_why?: ContextWhy;
  } | null;
  /**
   * v22 (system-prompt-exposure) — 이 turn에 흐른 첫 proxy 요청의 system_hash.
   * 같은 turn에 여러 LLM 호출이 있어도 페르소나는 보통 동일하므로 첫 hash로 대표.
   * UI는 이전 turn과 비교해 system 변경 표지(▲)를 그릴 때 사용.
   */
  system_hash: string | null;
  system_byte_size: number | null;
  /**
   * v21 (system-reminder-badge): turn 안에서 등장한 모든 user 메시지의
   * `<system-reminder>` 블록 raw 누적 텍스트. proxy_requests.system_reminder를
   * turn 단위로 PARTITION timestamp DESC rn=1 (가장 풍부하게 누적된 마지막 행) 채택.
   *
   * 클라이언트(turn-views)는 정규식으로 reminder 블록을 분해해 set으로 만들고,
   * 직전 turn 대비 diff(=new_reminders)만 칩으로 노출한다.
   * raw 문자열을 그대로 노출하는 이유:
   *  - dedup/diff 정책을 UI 레이어 한 곳에서만 결정 (서버는 raw 전달자 책임만).
   *  - 향후 popover 원문 표시에 동일 문자열을 재사용 가능.
   */
  system_reminder: string | null;
  tool_calls: TurnToolCall[];
  /**
   * 턴 내 모든 assistant 응답 (timestamp 오름차순).
   * 빈 배열이면 tool-only turn. v22 이전엔 단수 `response`였으나 중간 응답 보존을 위해 배열로 확장.
   */
  responses: TurnResponse[];
  summary: {
    tool_call_count: number;
    tokens_input: number;
    tokens_output: number;
    total_tokens: number;
    duration_ms: number;
  };
}

/**
 * 세션의 distinct turn_id 개수만 빠르게 반환.
 *
 * 책임:
 *  - GET /api/sessions/:id 응답 메타(turn_count)와 anomaly 가이드용 보조 신호.
 *  - getTurnsBySession은 4단계 join을 수행해 무거우니, 카운트만 필요할 때는 본 함수 사용.
 *
 * 정책:
 *  - turn_id IS NULL(orphan) 행은 카운트 제외 — UI가 표기하는 "턴 수"와 동일한 정의.
 *  - ACTIVE_REQUEST_FILTER_SQL 동일 적용 — 다른 turn 집계와 일관.
 */
export function countTurnsForSession(db: Database, sessionId: string): number {
  const row = db.query<{ cnt: number }, [string]>(
    `SELECT COUNT(DISTINCT turn_id) AS cnt
       FROM requests
      WHERE session_id = ? AND turn_id IS NOT NULL
        AND ${ACTIVE_REQUEST_FILTER_SQL}`,
  ).get(sessionId);
  return row?.cnt ?? 0;
}

/** 턴의 자리 — 번호는 세션 전체에서 시작한 차례다. */
export interface TurnRef {
  turn_id: string;
  turn_index: number;
}

/**
 * 세션의 모든 턴과 시작한 때(앞선 것부터). getTurnsBySession 의 턴·차례와 같다.
 * 색인만 읽는다 — 큰 세션의 행을 모두 읽으면 디스크에서 1초가 넘는다.
 */
export function turnStarts(db: Database, sessionId: string): Array<{ turn_id: string; at: number }> {
  const firsts = db.query<{ tool: number; turn_id: string; at: number }, [string]>(`
    SELECT type = 'tool_call' AS tool, turn_id, MIN(timestamp) AS at
    FROM requests INDEXED BY idx_requests_session_type_turn_ts
    WHERE session_id = ? AND type IN ('prompt', 'tool_call', 'response') AND turn_id IS NOT NULL
    GROUP BY type, turn_id
  `).all(sessionId);
  const startedAt = new Map<string, number>();
  for (const { tool, turn_id, at } of firsts) if (!tool) startedAt.set(turn_id, Math.min(at, startedAt.get(turn_id) ?? at));
  // 목록에서 빼는 행(ACTIVE_REQUEST_FILTER_SQL)은 도구 행뿐이고 색인으로는 가리지 못한다 — 도구 행이 맨 앞인 턴만 행을 읽는다.
  const exact = db.query<{ at: number | null }, [string, string]>(`
    SELECT MIN(timestamp) AS at FROM requests
    WHERE session_id = ? AND turn_id = ? AND type IN ('prompt', 'tool_call', 'response') AND ${ACTIVE_REQUEST_FILTER_SQL}
  `);
  for (const { tool, turn_id, at } of firsts) {
    if (!tool || at >= (startedAt.get(turn_id) ?? Infinity)) continue;
    const real = exact.get(sessionId, turn_id)?.at;
    if (real != null) startedAt.set(turn_id, real);
  }
  return [...startedAt]
    .sort(([a, x], [b, y]) => x - y || (a < b ? -1 : 1))
    .map(([turn_id, at]) => ({ turn_id, at }));
}

/** 세션의 모든 턴과 번호(최신 먼저). */
export function listSessionTurns(db: Database, sessionId: string): TurnRef[] {
  return turnStarts(db, sessionId).map(({ turn_id }, i) => ({ turn_id, turn_index: i + 1 })).reverse();
}

/** 턴마다 입력 출처를 정하는 값(getTurnsBySession 의 prompt 와 같은 행). preview 는 출처가 저장되지 않은 옛 행에만 싣는다. */
export function getTurnPromptOrigins(db: Database, sessionId: string): Map<string, { prompt_origin: string | null; preview: string | null }> {
  const rows = db.query<{ turn_id: string; prompt_origin: string | null; preview: string | null; preview_algo: string | null }, [string]>(`
    SELECT turn_id, prompt_origin, CASE WHEN prompt_origin IS NULL THEN preview END AS preview, preview_algo
    FROM requests INDEXED BY idx_requests_session_type_turn_ts
    WHERE session_id = ? AND type = 'prompt' AND turn_id IS NOT NULL AND ${ACTIVE_REQUEST_FILTER_SQL}
    ORDER BY turn_id, timestamp
  `).all(sessionId);
  const key = getActiveKey();
  return new Map(rows.map((r) => [r.turn_id, {
    prompt_origin: r.prompt_origin,
    preview: r.preview === null ? null : decodeText(r.preview, r.preview_algo, key) ?? r.preview,
  }]));
}

/**
 * 턴마다 마지막 system_reminder. 마지막 요청의 것이 그 턴에 쌓인 것을 모두 담는다.
 * 턴의 뒤에서부터 찾아 첫 행에서 멈춘다 — 행이 커서 모두 읽으면 느리다.
 */
function lastReminders(db: Database, sessionId: string, turnIds?: readonly string[]) {
  const turns = turnIds
    ? 'SELECT value AS turn_id FROM json_each(?2)'
    : 'SELECT DISTINCT turn_id FROM proxy_requests INDEXED BY idx_proxy_requests_session_turn_ts WHERE session_id = ?1 AND turn_id IS NOT NULL';
  return db.query(`
    SELECT t.turn_id, pr.system_reminder, pr.system_reminder_ref
    FROM (${turns}) t
    CROSS JOIN proxy_requests pr ON pr.rowid = (
      SELECT rowid FROM proxy_requests INDEXED BY idx_proxy_requests_session_turn_ts
      WHERE session_id = ?1 AND turn_id = t.turn_id AND (system_reminder IS NOT NULL OR system_reminder_ref IS NOT NULL)
      ORDER BY timestamp DESC LIMIT 1)
  `).all(...(turnIds ? [sessionId, JSON.stringify(turnIds)] : [sessionId])) as Array<{
    turn_id: string;
    system_reminder: string | null;
    system_reminder_ref: number | null;
  }>;
}

/** 이 턴들에 실렸던 system_reminder 원문. 같은 글은 한 번만 준다. */
export function getReminderTexts(db: Database, sessionId: string, turnIds: readonly string[]): string[] {
  const rows = lastReminders(db, sessionId, turnIds);
  const once = new Map(rows.map((r) => [r.system_reminder_ref ?? r.system_reminder, r]));
  return resolveSystemReminders(db, [...once.values()]).flatMap((r) => r.system_reminder ?? []);
}

/**
 * 세션별 턴 목록 조회 — turn_id 기준 prompt + tool_calls + responses 그룹화.
 *
 * read-perf sprint 1 (Migration 047 동행):
 *  - 이전: requests 테이블을 4번 별도 SELECT (summary GROUP BY + prompt + tool_call + response).
 *  - 현재: 단일 SELECT 1번으로 (prompt|tool_call|response) 모두 회수, 메모리 1-pass 로 summary 계산.
 *  - 효과: 5062 requests 세션 p95 229ms → 측정 후 갱신.
 *
 * proxy_requests 의 system_hash / system_reminder / anthropic_beta 3쿼리는 그대로 유지
 * (각각 ORDER 방향이 달라 단일 윈도우로 합치기 어려워 별 sprint 에서 처리).
 *
 * @param opts.turns 이 턴들의 기록만 읽는다(listSessionTurns 에서 고른 것). 답은 전체를 읽어 그 턴만 남긴 것과 같다.
 */
export function getTurnsBySession(
  db: Database,
  sessionId: string,
  opts: { includePayload?: boolean; turns?: readonly TurnRef[] } = {}
): TurnItem[] {
  // turns-payload-lazy-load: includePayload=false 면 request_payloads JOIN 자체를 생략한다.
  //   세션 전환 체감 병목의 실제 주범은 비활성 turn payload BLOB 의 cold 디스크 I/O 라,
  //   payload 를 안 읽으면 cold 2s → 수 ms 로 떨어진다(preview 는 requests 본체라 그대로 회수).
  //   기본값 true — 기존 호출자(SSE 라이브 refetch·background full fetch 등) 계약은 불변.
  //   클라이언트는 초기엔 false(즉시 렌더), 직후 background 로 true(전체 payload prefetch)를 부른다.
  const includePayload = opts.includePayload !== false;
  const turnIds = opts.turns?.map((t) => t.turn_id);
  const indexOf = opts.turns && new Map(opts.turns.map((t) => [t.turn_id, t.turn_index]));
  const params = turnIds ? [sessionId, JSON.stringify(turnIds)] : [sessionId];
  const inTurns = turnIds ? 'AND turn_id IN (SELECT value FROM json_each(?2))' : '';
  // ─── 1. 단일 SELECT — prompt / tool_call / response 행을 한 번에 회수 ───
  // 인덱스 활용: idx_requests_session_type_turn_ts (Migration 047) 가 ORDER BY (turn_id, timestamp)
  // 를 인덱스만으로 충족 (TEMP B-TREE 제거 — EXPLAIN QUERY PLAN 으로 검증됨).
  //
  // type='response' 는 기존에 ACTIVE_REQUEST_FILTER_SQL 적용 안 했으나, response 행은
  // event_type 가 'pre_tool' 이 될 일이 없어 동일 결과. 합쳐 적용해도 회귀 0.
  type UnifiedRow = {
    turn_id: string;
    id: string;
    timestamp: number;
    type: 'prompt' | 'tool_call' | 'response';
    preview: string | null;
    preview_algo: string | null;
    prompt_origin: string | null;
    tokens_input: number;
    tokens_output: number;
    tokens_total: number;
    duration_ms: number;
    model: string | null;
    payload: string | null;
    payload_algo: string | null;
    cache_read_tokens: number;
    cache_creation_tokens: number;
    tokens_confidence: string | null;
    tool_name: string | null;
    tool_detail: string | null;
    event_type: string | null;
    parent_tool_use_id: string | null;
    tool_use_id: string | null;
  };

  // storage-payload-detach 단계 C(Migration 063): payload 는 request_payloads off-row 테이블에 있다.
  //   턴뷰 펼침이 payload 를 쓰므로 request_id PK LEFT JOIN(WITHOUT ROWID)으로 회수한다. requests
  //   본체엔 payload 컬럼이 없으므로 p.payload/payload_algo 로 채운다. ACTIVE_REQUEST_FILTER_SQL 의
  //   event_type/tool_name 은 requests 에만 있어 모호성 없음.
  // payload 컬럼·JOIN 은 includePayload 일 때만 — 서버 제어 상수 보간이라 인젝션 무관.
  const payloadSelect = includePayload ? ', p.payload, p.payload_algo' : '';
  const payloadJoin = includePayload ? 'LEFT JOIN request_payloads p ON p.request_id = r.id' : '';
  const allRows = db.query(`
    SELECT r.turn_id, r.id, r.timestamp, r.type, r.preview, r.preview_algo, r.prompt_origin${payloadSelect},
           r.tokens_input, r.tokens_output, r.tokens_total, r.duration_ms,
           r.model, r.cache_read_tokens, r.cache_creation_tokens, r.tokens_confidence,
           r.tool_name, r.tool_detail, r.event_type, r.parent_tool_use_id, r.tool_use_id
    FROM requests r
    ${payloadJoin}
    WHERE r.session_id = ?1
      AND r.turn_id IS NOT NULL ${inTurns}
      AND r.type IN ('prompt', 'tool_call', 'response')
      AND ${ACTIVE_REQUEST_FILTER_SQL}
    ORDER BY r.turn_id, r.timestamp ASC
  `).all(...params) as UnifiedRow[];

  // R3: payload를 payload_algo 분기로, preview를 preview_algo 분기로 서버측 복호(평문/암호문 혼재).
  // 이후 turn 구조의 prompt.payload/preview·t.payload·r.payload/preview가 모두 평문으로 클라이언트에 전달된다.
  // payload와 preview는 독립 algo 마커를 가진다(ⓝ1, Migration 057).
  {
    const key = getActiveKey();
    for (const row of allRows) {
      if (row.payload != null) row.payload = decodeText(row.payload, row.payload_algo, key) ?? row.payload;
      if (row.preview != null) row.preview = decodeText(row.preview, row.preview_algo, key) ?? row.preview;
    }
    refreshMcpDetails(db, allRows);
  }

  // ─── 2. 메모리 1-pass — turn 별 summary + type 별 분류 ───
  type Summary = {
    turn_id: string;
    started_at: number;
    prompt_tokens_input: number;
    prompt_tokens_output: number;
    total_tokens: number;
    tool_call_count: number;
  };
  const summaryByTurn = new Map<string, Summary>();
  const promptMap = new Map<string, UnifiedRow>();
  const toolCallsByTurn = new Map<string, UnifiedRow[]>();
  const responsesByTurn = new Map<string, UnifiedRow[]>();

  for (const row of allRows) {
    // summary 누적
    const cur = summaryByTurn.get(row.turn_id);
    if (cur) {
      if (row.timestamp < cur.started_at) cur.started_at = row.timestamp;
      cur.total_tokens += row.tokens_total ?? 0;
      if (row.type === 'prompt') {
        cur.prompt_tokens_input += row.tokens_input ?? 0;
        cur.prompt_tokens_output += row.tokens_output ?? 0;
      } else if (row.type === 'tool_call') {
        cur.tool_call_count += 1;
      }
    } else {
      summaryByTurn.set(row.turn_id, {
        turn_id: row.turn_id,
        started_at: row.timestamp,
        prompt_tokens_input: row.type === 'prompt' ? row.tokens_input ?? 0 : 0,
        prompt_tokens_output: row.type === 'prompt' ? row.tokens_output ?? 0 : 0,
        total_tokens: row.tokens_total ?? 0,
        tool_call_count: row.type === 'tool_call' ? 1 : 0,
      });
    }

    // type 별 분류
    if (row.type === 'prompt') {
      // 같은 turn 에 prompt 가 여러 개면 마지막을 유지 (기존 Map.from(...map) 의미와 동일 — 마지막 entry 가 이김).
      // 일반적으론 turn 당 prompt 1개라 영향 없음.
      promptMap.set(row.turn_id, row);
    } else if (row.type === 'tool_call') {
      const arr = toolCallsByTurn.get(row.turn_id);
      if (arr) arr.push(row);
      else toolCallsByTurn.set(row.turn_id, [row]);
    } else if (row.type === 'response') {
      const arr = responsesByTurn.get(row.turn_id);
      if (arr) arr.push(row);
      else responsesByTurn.set(row.turn_id, [row]);
    }
  }

  // started_at ASC 정렬 — 기존 SQL ORDER BY started_at ASC 동일 결과
  const turnSummaries: Summary[] = Array.from(summaryByTurn.values()).sort(
    (a, b) => a.started_at - b.started_at,
  );

  // ─── proxy_requests 3 쿼리 — GROUP BY + JOIN 패턴 (read-perf sprint 1) ───
  // 배경: 기존 ROW_NUMBER OVER (PARTITION BY turn_id ORDER BY timestamp) 패턴은
  //       proxy_requests 의 모든 행 (큰 세션 4137 행) 을 메모리에 올려 정렬했다.
  //       system_reminder 컬럼이 평균 10KB (최대 44KB) 라 단일 쿼리가 100ms+ 소요.
  //
  // 대안: WITH (GROUP BY turn_id, MIN/MAX(timestamp)) + JOIN — turn 수만큼만 큰 컬럼 fetch.
  //       (session_id, turn_id, timestamp) 부분 인덱스(Migration 047) 가 CTE 의 MIN/MAX 를
  //       인덱스 스캔만으로 충족. 그 후 JOIN 으로 1행만 큰 컬럼 회수.
  //
  // 실측 (5062 requests / 4137 proxy_requests 세션, 2026-05-23):
  //   ROW_NUMBER 패턴   : system_hash 97ms / system_reminder 108ms / beta 4ms
  //   GROUP BY + JOIN  : system_hash  4ms / system_reminder   3ms / beta 2ms (~95% 감소)

  // v22 (system-prompt-exposure): turn 별 첫 system_hash + system_byte_size.
  const systemRows = db.query(`
    WITH first_hash_per_turn AS (
      SELECT turn_id, MIN(timestamp) AS ts
      FROM proxy_requests INDEXED BY idx_proxy_requests_session_turn_ts
      WHERE session_id = ?1 AND turn_id IS NOT NULL ${inTurns} AND system_hash IS NOT NULL
      GROUP BY turn_id
    )
    SELECT pr.turn_id, pr.system_hash, pr.system_byte_size
    FROM first_hash_per_turn f
    CROSS JOIN proxy_requests pr INDEXED BY idx_proxy_requests_session_turn_ts
      ON pr.session_id = ?1 AND pr.turn_id = f.turn_id AND pr.timestamp = f.ts
  `).all(...params) as Array<{
    turn_id: string;
    system_hash: string;
    system_byte_size: number | null;
  }>;
  const systemByTurn = new Map(systemRows.map(s => [s.turn_id, s]));

  // v21 (system-reminder-badge): turn 별 마지막 system_reminder.
  const reminderRows = lastReminders(db, sessionId, turnIds);
  // Migration 075: 원문은 CAS(artifacts)에 있다 — 참조로 채운다(이관 전 행은 원문 컬럼 그대로).
  resolveSystemReminders(db, reminderRows);
  const reminderByTurn = new Map(reminderRows.map(r => [r.turn_id, r.system_reminder]));

  // context-window-derivation: turn 별 첫 anthropic_beta 헤더.
  const betaRows = db.query(`
    WITH first_beta_per_turn AS (
      SELECT turn_id, MIN(timestamp) AS ts
      FROM proxy_requests INDEXED BY idx_proxy_requests_session_turn_ts
      WHERE session_id = ?1 AND turn_id IS NOT NULL ${inTurns}
      GROUP BY turn_id
    )
    SELECT pr.turn_id, pr.anthropic_beta
    FROM first_beta_per_turn f
    CROSS JOIN proxy_requests pr INDEXED BY idx_proxy_requests_session_turn_ts
      ON pr.session_id = ?1 AND pr.turn_id = f.turn_id AND pr.timestamp = f.ts
  `).all(...params) as Array<{
    turn_id: string;
    anthropic_beta: string | null;
  }>;
  const betaByTurn = new Map(betaRows.map(b => [b.turn_id, b.anthropic_beta]));

  // D-7: 턴마다 마지막 대화 본체 프록시 호출의 컨텍스트(1쿼리).
  const proxyContextByTurn = getMainThreadContextByTurn(db, sessionId, turnIds);

  const turns: TurnItem[] = turnSummaries.map((summary, idx) => {
    const prompt = promptMap.get(summary.turn_id);
    const toolCalls = toolCallsByTurn.get(summary.turn_id) || [];
    const respRows = responsesByTurn.get(summary.turn_id) || [];
    const sysRow = systemByTurn.get(summary.turn_id) ?? null;

    // prompt 캐시 정보 계산
    let promptCacheRead = 0;
    let promptCacheCreate = 0;
    if (prompt) {
      promptCacheRead = prompt.cache_read_tokens || 0;
      promptCacheCreate = prompt.cache_creation_tokens || 0;
    }

    // 턴 duration 계산
    let duration_ms = 0;
    if (toolCalls.length > 0) {
      const first = summary.started_at;
      const last = toolCalls[toolCalls.length - 1];
      duration_ms = last.timestamp + last.duration_ms - first;
    }

    // context_tokens: 이 턴의 마지막 대화 본체 호출 컨텍스트(입력 + 캐시) — 세션 컨텍스트 차트(ux-clarity D-7).
    //   prompt 행 usage 는 직전 턴 마지막 호출 값이라 쓰지 않는다(차트가 한 턴씩 밀리고 도넛과 어긋났다).
    //   ① 프록시 본체 요청(도넛과 같은 조건) ② 없으면 이 턴의 마지막 메인 도구·응답 행(서브에이전트 자식 제외)
    //   ③ 둘 다 없으면 0(첫 호출 전) — 0 은 그대로 노출(data-honesty-ui).
    const proxied = proxyContextByTurn.get(summary.turn_id);
    const context = proxied ?? lastMainRowContext([...toolCalls, ...respRows]);

    return {
      turn_id: summary.turn_id,
      turn_index: indexOf?.get(summary.turn_id) ?? idx + 1,
      started_at: summary.started_at,
      prompt: prompt ? {
        id: prompt.id,
        timestamp: prompt.timestamp,
        // turn-prompt-preview-regression ADR-001:
        // hook이 빈 prompt를 ""로 저장하는 케이스(드물지만 가능)는 null로 정규화하지 않고 그대로 전달.
        // 클라이언트(turn-views.js)는 `turn.prompt?.preview ? escHtml(...) : ''` 패턴으로
        // 빈 문자열에도 Row 2를 안 그림 — 정책 SSoT를 클라이언트 한 곳에 둠.
        preview: prompt.preview ?? null,
        // 5.2 S21: 훅이 저장한 입력 출처(human|auto|unknown). 옛 행은 NULL — 서버가 같은 분류기로 채운다.
        prompt_origin: prompt.prompt_origin ?? null,
        tokens_input: prompt.tokens_input,
        tokens_output: prompt.tokens_output,
        tokens_total: prompt.tokens_total,
        duration_ms: prompt.duration_ms,
        model: prompt.model,
        payload: prompt.payload,
        cache_read_tokens: promptCacheRead,
        cache_creation_tokens: promptCacheCreate,
        context_tokens: context?.tokens ?? 0,
        context_at: context?.at ?? null,
        claude_version: claudeVersion(proxied?.version ?? null),
        tokens_confidence: prompt.tokens_confidence,
        anthropic_beta: betaByTurn.get(summary.turn_id) ?? null,
      } : null,
      tool_calls: toolCalls.map(t => ({
        id: t.id,
        type: 'tool_call' as const,
        timestamp: t.timestamp,
        tool_name: t.tool_name,
        tool_detail: t.tool_detail,
        tokens_input: t.tokens_input,
        tokens_output: t.tokens_output,
        tokens_total: t.tokens_total,
        duration_ms: t.duration_ms,
        payload: t.payload,
        preview: t.preview,
        event_type: t.event_type,
        model: t.model,
        parent_tool_use_id: t.parent_tool_use_id,
        tool_use_id: t.tool_use_id,
        tokens_confidence: t.tokens_confidence,
        cache_read_tokens: t.cache_read_tokens ?? 0,
        cache_creation_tokens: t.cache_creation_tokens ?? 0,
      })),
      responses: respRows.map(r => ({
        id: r.id,
        timestamp: r.timestamp,
        preview: r.preview,
        payload: r.payload,
        tokens_input: r.tokens_input,
        tokens_output: r.tokens_output,
        tokens_total: r.tokens_total,
        model: r.model,
        tokens_confidence: r.tokens_confidence,
        cache_read_tokens: r.cache_read_tokens ?? 0,
        cache_creation_tokens: r.cache_creation_tokens ?? 0,
      })),
      system_hash: sysRow?.system_hash ?? null,
      system_byte_size: sysRow?.system_byte_size ?? null,
      system_reminder: reminderByTurn.get(summary.turn_id) ?? null,
      summary: {
        tool_call_count: summary.tool_call_count,
        tokens_input: summary.prompt_tokens_input,
        tokens_output: summary.prompt_tokens_output,
        total_tokens: summary.total_tokens,
        duration_ms,
      },
    };
  });

  return turns.reverse();
}

/**
 * 단일 turn 의 행별 payload 만 배치 회수 (turns-payload-lazy-load on-demand).
 *
 *   getTurnsBySession 의 includePayload=false fast 경로는 payload 를 싣지 않는다. 사용자가 그 turn 을
 *   활성화(스파인 마커/칩 클릭)하면 클라이언트가 이 함수를 통해 **그 turn 의 행 payload 만** 가져온다.
 *   세션 전체 payload 를 background 로 당기던 낭비를 제거 — 실제로 본 turn 만 로드하므로 세션이 아무리
 *   커져도 한 번에 한 turn(평균 수십 행) 만 디코드한다(무한 확장).
 *
 *   request_payloads(WITHOUT ROWID PK) INNER JOIN — payload 있는 행만 반환. 인덱스
 *   idx_requests_session_turn_ts_active(session_id, turn_id) 가 행 id 수집을 커버(추가 인덱스 불요).
 *   payload 는 decodeText SSoT 로 평문 복원(R3 암호화/zstd 분기 포함).
 */
export function getTurnPayloads(
  db: Database,
  sessionId: string,
  turnId: string,
): Array<{ id: string; payload: string | null }> {
  const rows = db.query(`
    SELECT r.id, p.payload, p.payload_algo
    FROM requests r
    JOIN request_payloads p ON p.request_id = r.id
    WHERE r.session_id = ?
      AND r.turn_id = ?
      AND r.type IN ('prompt', 'tool_call', 'response')
      AND ${ACTIVE_REQUEST_FILTER_SQL}
  `).all(sessionId, turnId) as Array<{ id: string; payload: string | null; payload_algo: string | null }>;
  const key = getActiveKey();
  return rows.map((r) => ({
    id: r.id,
    payload: r.payload != null ? (decodeText(r.payload, r.payload_algo, key) ?? r.payload) : null,
  }));
}

/**
 * includePayload=false 로 읽은 턴들에 payload 를 채운다 — 본문이 필요한 턴만 골라 읽으려는 호출부용.
 * 결과는 includePayload=true 로 읽은 것과 같다(본문 없는 행은 null). 이미 payload 가 있는 행(orphan 병합분)은 두고 넘어간다.
 */
export function fillTurnPayloads(db: Database, sessionId: string, turns: TurnItem[]): void {
  for (const turn of turns) {
    const payloads = new Map(getTurnPayloads(db, sessionId, turn.turn_id).map((p) => [p.id, p.payload]));
    for (const row of [...(turn.prompt ? [turn.prompt] : []), ...turn.tool_calls, ...turn.responses]) {
      if (row.payload === undefined) row.payload = payloads.get(row.id) ?? null;
    }
  }
}

// =============================================================================
// orphan(NULL turn_id) 행 조회 — ADR-001 P1 (session-prologue)
// =============================================================================

/**
 * 같은 세션에서 turn_id가 NULL인 행을 timestamp 오름차순으로 반환.
 *
 * "session-prologue" 데이터: prompt가 등록되기 전에 hook이 도달한 tool_call/response.
 * 세션 resume/compact 같은 케이스에서 발생할 수 있으며, 어느 turn에도 묶이지 않아
 * UI에서 누락된다. 이 쿼리는 turn-view 상단 "프롤로그" 섹션 노출용.
 *
 * 정책: ACTIVE_REQUEST_FILTER_SQL을 적용해 일반 turn 쿼리와 노출 정책을 통일.
 *
 * @returns 빈 배열이면 프롤로그 없음 — 호출자가 UI 섹션을 그리지 않음.
 */
export function getOrphanRowsBySession(db: Database, sessionId: string): Request[] {
  const rows = db.query(`
    SELECT r.id, r.session_id, r.timestamp, r.type, r.tool_name, r.tool_detail, r.turn_id, r.model,
           r.tokens_input, r.tokens_output, r.tokens_total, r.duration_ms, p.payload, p.payload_algo, r.source,
           r.cache_creation_tokens, r.cache_read_tokens, r.preview, r.tool_use_id, r.event_type,
           r.tokens_confidence, r.tokens_source, r.parent_tool_use_id, r.api_request_id,
           r.permission_mode, r.agent_id, r.agent_type, r.tool_interrupted, r.tool_user_modified,
           r.created_at
    FROM requests r
    LEFT JOIN request_payloads p ON p.request_id = r.id
    WHERE r.session_id = ? AND r.turn_id IS NULL
      AND ${ACTIVE_REQUEST_FILTER_SQL}
    ORDER BY r.timestamp ASC
  `).all(sessionId) as Request[];
  // R3: payload_algo 분기 복호(평문/암호문 혼재).
  const key = getActiveKey();
  for (const r of rows) {
    if (r.payload != null) r.payload = decodeText(r.payload, r.payload_algo, key) ?? r.payload;
  }
  return refreshMcpDetails(db, rows);
}

/**
 * 훅 행으로 본 턴의 마지막 메인 호출 컨텍스트(입력 + 캐시 쓰기 + 캐시 읽기) — 프록시가 없을 때(D-7).
 * 서브에이전트 자식 행(parent_tool_use_id 있음)은 다른 대화라 뺀다. 토큰이 0 인 행(진행 중·추출 실패)은 건너뛴다.
 */
function lastMainRowContext(rows: Array<{
  timestamp: number; parent_tool_use_id?: string | null; tokens_input?: number | null;
  cache_read_tokens?: number | null; cache_creation_tokens?: number | null;
}>): { tokens: number; at: number } | null {
  let best: { tokens: number; at: number } | null = null;
  for (const r of rows) {
    if (r.parent_tool_use_id) continue;
    const tokens = (r.tokens_input ?? 0) + (r.cache_read_tokens ?? 0) + (r.cache_creation_tokens ?? 0);
    if (tokens <= 0) continue;
    if (!best || r.timestamp >= best.at) best = { tokens, at: r.timestamp };
  }
  return best;
}
