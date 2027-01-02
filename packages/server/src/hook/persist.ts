/**
 * hook 모듈 — 요청 데이터 저장 (Upsert + 일반 INSERT + 서브에이전트 자식 INSERT)
 *
 * 책임:
 *  1. tool_call의 Pre/Post Upsert 패턴 처리:
 *     - PreToolUse → INSERT (event_type='pre_tool')
 *     - PostToolUse → 동일 tool_use_id의 pre_tool을 UPDATE (event_type='tool')
 *     - pre_tool 없으면 일반 INSERT
 *  2. prompt/response/system 등 그 외 타입은 단순 INSERT
 *  3. Agent tool 종료 후 서브 transcript에서 추출한 자식 tool_use 일괄 INSERT (Migration 017)
 *
 * 외부 노출 (collect/ 내부 사용 위주):
 *  - saveRequest(db, payload)                                      : 단일 요청 저장 (Upsert 분기 포함)
 *  - persistSubagentChildren(db, children, context)                : 서브에이전트 자식 일괄 저장
 *  - persistAssistantTextResponses(db, entries, context)            : v22 — 중간 assistant text 응답 저장
 *    (PostToolUse 시 transcript에서 추출, message_id 기반 idempotent INSERT OR IGNORE)
 *
 * 호출자:
 *  - handler.ts (processHookEvent): 모든 hook 이벤트의 저장 단계
 *  - raw-handler.ts (PostToolUse + Agent 분기): persistSubagentChildren
 *
 * 의존성:
 *  - @spyglass/storage: createRequest, Request 타입
 *  - turn.ts: assignTurnId, getLastTurnId
 *  - preview.ts: extractPreview, extractToolUseId
 *  - tool-detail.ts: extractToolDetail (서브 자식 저장 시)
 */

import { randomUUID } from 'node:crypto';
import type { Database } from 'bun:sqlite';
import { createRequest, noteTalkVersion, getProxyToolUseById, encodeRequestPayload, upsertRequestPayload, getRequestById, getRetentionCutoffTs } from '@spyglass/storage';
import type { Request as DbRequest } from '@spyglass/storage';
import type { NormalizedHookPayload, SubagentChildToolCall } from './types';
import type { AssistantTextEntry } from './transcript';
import { assignTurnId, getLastTurnId, getTurnIdAt } from './turn';
import { extractPreview, extractToolUseId } from './preview';
import { extractToolDetail } from './tool-detail';

/**
 * 이미 저장된 그 도구 호출. 세션 안에서 도구 호출 하나는 한 행이다(Migration 095 의 트리거가 막는다).
 * +session_id·+type: 세션이나 종류 색인을 쓰지 않게 한다 — DB 통계와 상관없이 tool_use_id 색인으로 한두 행만 읽는다.
 */
function findToolCall(
  db: Database,
  sessionId: string,
  toolUseId: string,
): { id: string; event_type: string | null } | null {
  return db.query(
    "SELECT id, event_type FROM requests WHERE +session_id = ? AND tool_use_id = ? AND +type = 'tool_call'",
  ).get(sessionId, toolUseId) as { id: string; event_type: string | null } | null;
}

/**
 * pre_tool 레코드를 post_tool 데이터로 UPDATE (Upsert merge).
 *
 * - 토큰/소요 시간/payload/event_type을 'tool'로 갱신
 * - tool_name, tool_detail은 pre_tool에서 이미 저장된 값 유지 (PreToolUse 시점에 받은 값이 정답)
 * - model은 COALESCE: post에 없으면 pre 값 유지 (서브에이전트 케이스)
 *
 * @returns 행이 실제로 갱신됐는지 여부
 */
function mergePostToolIntoPreTool(
  db: Database,
  preToolId: string,
  payload: NormalizedHookPayload,
  apiRequestId: string | null,
): boolean {
  // ADR-001 P1-E: api_request_id를 COALESCE로 채워 기존 값 보존(동시 backfill 회피).
  // R3: payload 갱신 시 payload_algo도 함께 갱신해야 한다. 미갱신 시 pre_tool INSERT가
  // 남긴 algo(암호화 ON이면 'aes256gcm')와 평문 payload가 어긋나 복호 실패(silent corruption).
  // storage-payload-detach 단계 C(Migration 063): payload·payload_algo 는 requests 에서 DROP 되어
  //   request_payloads off-row 테이블이 단일 소스다. UPDATE 는 메타만 갱신하고 payload 는
  //   upsertRequestPayload 로 off-row 기록(single-write) — requests 본체엔 payload 를 쓰지 않으므로
  //   피드 등 스칼라 read 가 BLOB 을 끌어오지 않는다(병목 미발생). 둘을 한 트랜잭션으로 원자 적용.
  const enc = encodeRequestPayload(payload.payload ?? null);
  const tx = db.transaction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = (db as any).run(
      `UPDATE requests
       SET duration_ms = ?,
           tokens_input = ?,
           tokens_output = ?,
           tokens_total = ?,
           cache_creation_tokens = ?,
           cache_read_tokens = ?,
           model = COALESCE(?, model),
           event_type = 'tool',
           api_request_id = COALESCE(api_request_id, ?)
       WHERE id = ?`,
      payload.duration_ms || 0,
      payload.tokens_input,
      payload.tokens_output,
      payload.tokens_total,
      payload.cache_creation_tokens ?? 0,
      payload.cache_read_tokens ?? 0,
      payload.model ?? null,
      apiRequestId,
      preToolId,
    );
    // payload 는 request_payloads 에만 기록(off-row single-write).
    upsertRequestPayload(db, preToolId, enc.value, enc.algo);
    return result.changes > 0;
  });
  return tx();
}

/** 같은 도구 호출을 나중에 알린 쪽이 아는 것. */
interface LaterCall {
  model?: string | null;
  duration_ms?: number;
  tokens_input: number;
  tokens_output: number;
  tokens_total: number;
  cache_creation_tokens?: number;
  cache_read_tokens?: number;
  tokens_confidence?: string;
  tokens_source?: string;
  api_request_id?: string | null;
  agent_id?: string | null;
  agent_type?: string | null;
  /** 결과가 든 훅 원문 */
  payload?: string;
}

const hasTokens = (r: { tokens_input?: number | null; tokens_output?: number | null; tokens_total?: number | null; cache_creation_tokens?: number | null; cache_read_tokens?: number | null }): boolean =>
  (r.tokens_input ?? 0) + (r.tokens_output ?? 0) + (r.tokens_total ?? 0) + (r.cache_creation_tokens ?? 0) + (r.cache_read_tokens ?? 0) > 0;

function hasResult(payload: string | null | undefined): boolean {
  if (!payload) return false;
  try {
    return (JSON.parse(payload) as { tool_response?: unknown } | null)?.tool_response != null;
  } catch {
    return true; // 풀지 못하는 원문은 덮지 않는다
  }
}

/**
 * 끝난 도구 호출이 또 오면 저장된 행의 빈 칸만 채운다. 있던 값은 그대로다 — 먼저 온 쪽이 토큰을 모를 수 있다.
 * 토큰은 다섯 칸을 한 번에 옮긴다(두 쪽의 값을 섞지 않는다).
 *
 * 이미 겹친 행을 합친 Migration 095 와는 본문을 옮기는 규칙이 다르다. 095 는 남는 행에 본문이 아예 없을 때만 옮겼으므로, 남는 행에
 * 결과 없는 본문이 있었으면 지운 행의 결과는 사라졌다. 이 DB 에는 그 결과가 남아 있지 않아 되살릴 수 없다.
 *
 * @returns 채운 것이 있는지
 */
function fillMissing(db: Database, id: string, later: LaterCall): boolean {
  const stored = db.query(`SELECT model, duration_ms, api_request_id, agent_id, agent_type,
    tokens_input, tokens_output, tokens_total, cache_creation_tokens, cache_read_tokens FROM requests WHERE id = ?`).get(id) as DbRequest | null;
  if (!stored) return false;
  const set: Record<string, string | number | null> = {};
  if (!stored.model && later.model) set.model = later.model;
  if (!stored.duration_ms && later.duration_ms) set.duration_ms = later.duration_ms;
  if (!stored.api_request_id && later.api_request_id) set.api_request_id = later.api_request_id;
  if (!stored.agent_id && later.agent_id) set.agent_id = later.agent_id;
  if (!stored.agent_type && later.agent_type) set.agent_type = later.agent_type;
  if (!hasTokens(stored) && hasTokens(later)) {
    Object.assign(set, {
      tokens_input: later.tokens_input,
      tokens_output: later.tokens_output,
      tokens_total: later.tokens_total,
      cache_creation_tokens: later.cache_creation_tokens ?? 0,
      cache_read_tokens: later.cache_read_tokens ?? 0,
      tokens_confidence: later.tokens_confidence ?? 'high',
      tokens_source: later.tokens_source ?? 'transcript',
    });
  }
  const columns = Object.keys(set);
  const takesResult = hasResult(later.payload) && !hasResult(getRequestById(db, id)?.payload);
  if (columns.length === 0 && !takesResult) return false;
  db.transaction(() => {
    if (columns.length > 0) {
      db.query(`UPDATE requests SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), id);
    }
    if (takesResult) {
      const enc = encodeRequestPayload(later.payload);
      upsertRequestPayload(db, id, enc.value, enc.algo);
    }
  })();
  return true;
}

/**
 * tool_use_id로 proxy_tool_uses에서 정확한 api_request_id 조회 (ADR-001 P1-E).
 * 미수신/타사 client 발행 등으로 미스 시 null — 호출자는 시간 기반 fallback으로 진행.
 */
function resolveApiRequestId(db: Database, toolUseId: string | null): string | null {
  if (!toolUseId) return null;
  const row = getProxyToolUseById(db, toolUseId);
  return row?.api_request_id ?? null;
}

/**
 * 요청 데이터 저장 — Upsert 분기 포함.
 *
 * 흐름:
 *  1. 같은 도구 호출이 이미 있으면(findToolCall)
 *     - 진행 중 행 + PostToolUse → mergePostToolIntoPreTool (UPDATE)
 *     - 끝난 행 + PostToolUse → 빈 칸만 채운다(fillMissing)
 *     - 그 밖 → 버린다(duplicate)
 *  2. 일반 INSERT:
 *     - prompt 타입은 새 turn_id 채번 (assignTurnId)
 *     - 그 외는 직전 prompt의 turn_id 재사용 (getLastTurnId)
 *
 * @returns
 *   saved      : INSERT 또는 UPDATE 성공 여부
 *   wasUpsert  : true=pre_tool을 덮어씀 → handler에서 세션 토큰 갱신 필요
 *   savedId    : Upsert 시 DB의 실제 id(pre-xxx) — SSE 브로드캐스트 일관성 위해 호출자가 사용
 *   duplicate  : true=멱등 흡수(중복 pre·post / 늦은 pre) — 새 행 미생성. 호출자는 세션 토큰
 *                누적·SSE 브로드캐스트를 *건너뛴다*(이중 누적 방지, P0.1 첫 값 고정 정책).
 *   filled     : true=흡수하면서 저장된 행의 빈 칸을 채웠다 — 호출자는 고쳐진 행을 'updated' 로 알린다.
 */
export function saveRequest(
  db: Database,
  payload: NormalizedHookPayload,
): { saved: boolean; wasUpsert: boolean; savedId?: string; duplicate?: boolean; filled?: boolean } {
  try {
    const toolUseId = extractToolUseId(payload.payload);
    const isPostTool = payload.event_type === 'tool' && payload.request_type === 'tool_call';

    // ADR-001 P1-E: PostToolUse일 때 tool_use_id로 정확한 api_request_id 조회.
    // PreToolUse 시점엔 아직 응답 도착 전이라 null. 응답이 늦게 도착해도 PostToolUse 시점엔
    // proxy_tool_uses에 INSERT 완료된 상태이므로 조회 가능.
    // 프록시가 없으면(미스) transcript 의 응답 id(msg_xxx, 프록시와 같은 값)로 채운다 — 같은 응답의 병렬 도구 행을
    // 토큰 집계(storage token-usage.ts)가 한 번만 세게(ux-clarity A6·D-3). 나중에 온 프록시 backfill 도 같은 값이다.
    const resolvedApiRequestId = isPostTool
      ? (resolveApiRequestId(db, toolUseId) ?? payload.transcript_message_id ?? null)
      : null;

    // 이미 있는 도구 호출이면 새 행을 만들지 않는다. 진행 중(pre_tool) 행에 결과가 오면 그 행을 완성하고,
    // 두 번 온 post 는 빈 칸만 채운다. 나머지(두 번 온 pre, 늦게 온 pre)는 버린다 — 첫 값을 지킨다.
    const stored = payload.request_type === 'tool_call' && toolUseId
      ? findToolCall(db, payload.session_id, toolUseId)
      : null;
    if (stored) {
      if (isPostTool && stored.event_type === 'pre_tool'
        && mergePostToolIntoPreTool(db, stored.id, payload, resolvedApiRequestId)) {
        // savedId: DB의 실제 id(pre-xxx) — fetchRequests/SSE와 id 일치 보장
        return { saved: true, wasUpsert: true, savedId: stored.id };
      }
      const filled = isPostTool && stored.event_type !== 'pre_tool'
        && fillMissing(db, stored.id, { ...payload, api_request_id: resolvedApiRequestId });
      return { saved: true, wasUpsert: false, savedId: stored.id, duplicate: true, ...(filled ? { filled } : {}) };
    }

    // 일반 INSERT (pre_tool 또는 매칭 실패한 post_tool, 또는 prompt/system 등).
    // turn/parent 해소 + createRequest 를 하나의 클로저로 묶는다 — prompt 경로에서만
    // BEGIN IMMEDIATE 트랜잭션으로 감싸 동시 turn_id 채번 경합을 직렬화하기 위함(P0.2).
    const runInsert = (turnId: string | undefined): void => {
      // meta-flow tree (Migration 037): 슬래시 커맨드 행은 가상 tool_use_id를 부여해
      // 같은 turn의 root-level 호출 자식들과 parent_tool_use_id로 연결 가능하게 만든다.
      let resolvedToolUseId: string | null = toolUseId;
      let resolvedParentToolUseId: string | null = null;
      if (payload.request_type === 'prompt' && payload.slash_command && turnId) {
        resolvedToolUseId = `slash:${turnId}`;
      } else if (
        payload.request_type === 'tool_call'
        && turnId
        && toolUseId
        && !toolUseId.startsWith('slash:')
      ) {
        // root-level 호출(payload상 부모 없음)이 같은 turn의 슬래시 가상 ID를 부모로 갖도록 연결.
        // pre_tool 매 행마다 1회 조회 — turn당 최대 1건이므로 비용 미미. 슬래시 행이 없으면 NULL 유지.
        const slashVirtualId = `slash:${turnId}`;
        const slashExists = db.query(
          "SELECT 1 FROM requests WHERE tool_use_id = ? AND slash_command IS NOT NULL LIMIT 1",
        ).get(slashVirtualId);
        if (slashExists) {
          resolvedParentToolUseId = slashVirtualId;
        }
      }

      // meta-flow tree (Migration 038/039): 서브에이전트 자식 행은 agent_type=<부모 Agent 이름> 만
      // 채워질 뿐 parent_tool_use_id 는 비어 있다 (subagent 측 hook 페이로드에 부모 toolUseId 없음).
      // rolling-parent 규칙(transcript.ts L184~):
      //   - Skill/Task 행은 매칭 Agent 를 부모로 (Skill 끼리는 형제).
      //   - 그 외 도구는 같은 (session,turn,agent_type) 안의 직전 Skill/Task 를 부모로, 없으면 Agent.
      if (!resolvedParentToolUseId
        && payload.agent_type
        && turnId
        && payload.session_id) {
        const isSkillOrTask = payload.tool_name === 'Skill'
          || payload.tool_name === 'Task'
          || payload.tool_name?.startsWith('Skill')
          || payload.tool_name?.startsWith('Task');

        // 1순위: Skill/Task 가 아닐 때 — 직전 Skill/Task 의 tool_use_id.
        if (!isSkillOrTask) {
          const rollingSkill = db.query(
            `SELECT tool_use_id FROM requests
             WHERE agent_type = ?
               AND session_id = ?
               AND turn_id = ?
               AND (tool_name IN ('Skill','Task')
                    OR tool_name LIKE 'Skill%'
                    OR tool_name LIKE 'Task%')
               AND tool_use_id IS NOT NULL
               AND timestamp < ?
             ORDER BY timestamp DESC
             LIMIT 1`,
          ).get(payload.agent_type, payload.session_id, turnId, payload.timestamp) as
            | { tool_use_id: string }
            | null;
          if (rollingSkill?.tool_use_id) {
            resolvedParentToolUseId = rollingSkill.tool_use_id;
          }
        }

        // 2순위: Skill/Task 가 없거나 self 가 Skill/Task 인 경우 — 매칭 Agent.
        if (!resolvedParentToolUseId) {
          // T8 prevention 가드: 같은 (session,turn) 에 동일 agent_type Agent 인스턴스가 2개
          // 이상이면 어느 Agent 가 진짜 부모인지 라이브 추측으로 분간할 수 없다(G5 오귀속의
          // 근본 원인). 그 모호 상황에서는 추측을 *보류*(parent NULL 유지)하고 권위 transcript
          // 백필(persistSubagentChildren)에 위임한다 — "모호하면 틀리게 쓰지 않는다".
          // 단일 인스턴스일 때만 추측을 채택한다(기존 정상 동작 보존).
          //   카운트는 event_type 무관(pre_tool/tool 모두 인스턴스로 셈) + DISTINCT tool_use_id
          //   로 Upsert 중복을 배제한다. pre_tool 인 나중 Agent 도 형제로 계수돼야 모호 판정됨.
          const agentCount = db.query(
            `SELECT COUNT(DISTINCT tool_use_id) AS c FROM requests
             WHERE tool_name = 'Agent'
               AND tool_detail = ?
               AND session_id = ?
               AND turn_id = ?
               AND tool_use_id IS NOT NULL`,
          ).get(payload.agent_type, payload.session_id, turnId) as { c: number };

          if (agentCount.c <= 1) {
            const parentRow = db.query(
              `SELECT tool_use_id FROM requests
               WHERE tool_name = 'Agent'
                 AND tool_detail = ?
                 AND session_id = ?
                 AND turn_id = ?
                 AND tool_use_id IS NOT NULL
                 AND (event_type IS NULL OR event_type = 'tool')
                 AND timestamp <= ?
               ORDER BY timestamp DESC
               LIMIT 1`,
            ).get(payload.agent_type, payload.session_id, turnId, payload.timestamp) as
              | { tool_use_id: string }
              | null;
            if (parentRow?.tool_use_id) {
              resolvedParentToolUseId = parentRow.tool_use_id;
            }
          }
        }
      }

      createRequest(db, {
        id: payload.id,
        session_id: payload.session_id,
        timestamp: payload.timestamp,
        type: payload.request_type,
        tool_name: payload.tool_name,
        tool_detail: payload.tool_detail,
        turn_id: turnId,
        model: payload.model,
        tokens_input: payload.tokens_input,
        tokens_output: payload.tokens_output,
        tokens_total: payload.tokens_total,
        duration_ms: payload.duration_ms || 0,
        payload: payload.payload,
        source: payload.source || null,
        cache_creation_tokens: payload.cache_creation_tokens ?? 0,
        cache_read_tokens: payload.cache_read_tokens ?? 0,
        preview: extractPreview(payload) ?? undefined,
        tool_use_id: resolvedToolUseId,
        parent_tool_use_id: resolvedParentToolUseId,
        event_type: payload.event_type || null,
        tokens_confidence: payload.tokens_confidence,
        tokens_source: payload.tokens_source,
        // ADR-001 P1-E: PostToolUse는 proxy_tool_uses에서 직접 매칭, 그 외는 NULL
        // (events.ts/proxy backfill의 시간 기반 cross-link이 후속 채움 담당).
        api_request_id: resolvedApiRequestId,
        // v20: hook raw 페이로드 감사 메타
        permission_mode: payload.permission_mode ?? null,
        agent_id: payload.agent_id ?? null,
        agent_type: payload.agent_type ?? null,
        tool_interrupted: payload.tool_interrupted ?? null,
        tool_user_modified: payload.tool_user_modified ?? null,
        // v24: Behavior Definitions 카탈로그 매칭용 슬래시 커맨드 이름
        slash_command: payload.slash_command ?? null,
        // Migration 078: 턴 출처(사람/자동) — 프롬프트 행만 값이 있다.
        prompt_origin: payload.prompt_origin ?? null,
        prompt_instruction: payload.prompt_instruction ?? null,
      });
    };

    if (payload.request_type === 'prompt') {
      // P0.2: turn_id 채번(COUNT)+INSERT 를 BEGIN IMMEDIATE 로 원자화. write-lock 을 선점해
      // 동시 prompt 가 같은 turn_id(`<sess>-T<N>`)를 받는 경합을 차단(단일 writer 직렬화).
      db.transaction(() => {
        runInsert(assignTurnId(db, payload.session_id));
      }).immediate();
    } else {
      runInsert(getLastTurnId(db, payload.session_id) ?? undefined);
    }
    return { saved: true, wasUpsert: false };
  } catch (error) {
    console.error('[Collect] Failed to save request:', error);
    return { saved: false, wasUpsert: false };
  }
}

/**
 * 서브에이전트 자식 도구 호출들을 requests에 일괄 INSERT (Migration 017).
 *
 * - turn_id는 부모 Agent와 동일 (메인 세션의 같은 turn에 묶임)
 * - parent_tool_use_id 정책 (anomaly-bloated-sys T-07):
 *   - child.parentToolUseId 가 있으면 그 값(직속 Skill/Task 부모)
 *   - 없으면 context.parentToolUseId (Agent 자체) 로 폴백
 *   ⇒ Agent → Skill → Tool 깊이 2~3 트리가 정확히 구성되어
 *     metrics/calculators/anomaly.ts 의 WITH RECURSIVE(깊이 3) 가 작동.
 * - source='subagent-transcript', event_type='tool'
 * - 중복 방지: 동일 tool_use_id가 이미 존재하면 빈 칸(토큰·모델)을 채우고 *권위값으로 parent 교정 후* skip.
 *
 * Race 방어 (2026-05-26 사용자 명세, 작업 A) + G5 권위 교정:
 *   Claude Code 는 서브에이전트 *내부* 의 도구 호출도 메인 세션 PreToolUse/PostToolUse hook
 *   으로 발사한다 (source='claude-code-hook'). 그 hook payload 에는 agent_id/agent_type
 *   라벨만 있고 parent_tool_use_id 는 *없다* — 그래서 메인 hook 경로로 들어온 행은
 *   saveRequest 의 rolling-parent 가 추측한 값(또는 NULL)으로 SQLite 에 적재된다.
 *
 *   문제 1 (NULL 잔존): rolling-parent 가 매칭 실패하면 parent NULL → 그래프 PARENT_OF
 *     엣지 미생성 → flow chart 의 ancestor 단절.
 *   문제 2 (G5 오귀속): 같은 (session,turn) 에 동일 타입 Agent 형제(예: Explore 2개)가
 *     있고 나중 Agent B 가 아직 pre_tool 이면, rolling-parent 2순위는 완료된 형제 A 를
 *     부모로 *잘못* 채운다. NULL 만 백필하던 기존 정책으로는 이 non-NULL 오귀속을 교정 불가.
 *
 *   해결: child 는 *그 Agent 인스턴스의 sub-transcript* 에서 추출되고
 *   context.parentToolUseId = 그 Agent 의 정확한 tool_use_id 이므로,
 *   resolvedParentToolUseId(=child.parentToolUseId ?? context) 는 transcript 기반 ground
 *   truth 다. exists 체크 시 기존 parent 가 resolved 와 *다르면*(NULL 이든 틀린 형제 Agent
 *   든) UPDATE 로 권위값에 수렴시킨다(같으면 no-op 멱등). 깊이3 Skill/Task 정상 케이스는
 *   resolved==existing 이라 불변(보존). UPDATE 직후 kuzu_outbox 에 op='update' row 를 직접
 *   발행해 그래프 sync 워커가 재동기. (Migration 051 트리거는 event_type 변경에만 발동하므로
 *   parent_tool_use_id 만 바꾸는 UPDATE 는 본 함수가 명시적으로 outbox INSERT 한다.)
 *
 * 호출 시점: handlers/post-tool-use.handler.ts의 PostToolUse + tool_name='Agent' 처리 끝 직후.
 *
 * @returns { inserted, backfilled } — 신규 INSERT 수 + 기존 행 parent 교정 수
 */
export function persistSubagentChildren(
  db: Database,
  children: SubagentChildToolCall[],
  context: { parentToolUseId: string; sessionId: string; turnId?: string },
): { inserted: number; backfilled: number } {
  let inserted = 0;
  let backfilled = 0;
  for (const child of children) {
    // 직속 부모 우선, 없으면 Agent 폴백 (T-07 정책).
    const resolvedParentToolUseId = child.parentToolUseId ?? context.parentToolUseId;

    // 이미 동일 tool_use_id가 존재하면 — 권위값(transcript)으로 parent 교정 후 skip.
    //   resolvedParentToolUseId 는 *그 Agent 인스턴스의 sub-transcript* 에서 추출된
    //   ground truth(child.parentToolUseId ?? context Agent tool_use_id) 이므로,
    //   기존 행의 parent 가 다르면(NULL 이든, 라이브 추측이 넣은 틀린 형제 Agent 든)
    //   권위값으로 수렴시킨다 (G5: 동일 타입 형제 서브에이전트 오귀속 교정).
    //   같으면 no-op(멱등). 깊이3 Skill/Task 정상 케이스는 resolved==existing 이라 불변.
    const existing = db.query(
      'SELECT id, session_id, event_type, parent_tool_use_id FROM requests WHERE tool_use_id = ? LIMIT 1',
    ).get(child.toolUseId) as { id: string; session_id: string; event_type: string | null; parent_tool_use_id: string | null } | null;
    if (existing) {
      // 진행 중 행은 두고 본다 — 실패한 호출도 그 모양으로 남고, 끝난 호출이면 그 훅이 와서 값을 채운다.
      if (existing.session_id === context.sessionId && existing.event_type !== 'pre_tool') {
        try {
          fillMissing(db, existing.id, {
            model: child.model,
            tokens_input: child.tokensInput,
            tokens_output: child.tokensOutput,
            tokens_total: child.tokensInput + child.tokensOutput,
            cache_creation_tokens: child.cacheCreationTokens,
            cache_read_tokens: child.cacheReadTokens,
            api_request_id: resolveApiRequestId(db, child.toolUseId),
          });
        } catch (e) {
          console.error('[Collect] Failed to fill tool call from transcript:', e);
        }
      }
      const existingParent = existing.parent_tool_use_id;
      if (resolvedParentToolUseId && existingParent !== resolvedParentToolUseId) {
        try {
          db.run(
            'UPDATE requests SET parent_tool_use_id = ? WHERE id = ?',
            [resolvedParentToolUseId, existing.id],
          );
          // 그래프 sync 가 PARENT_OF 엣지를 새로 만들도록 outbox 에 직접 발행.
          //   Migration 051 트리거는 event_type 'pre_tool'→'tool' 전환만 capture 하므로
          //   parent_tool_use_id 만 채우는 UPDATE 는 트리거가 발동 안 한다 — 명시적으로
          //   본 위치에서 INSERT 한다. enrich 단계의 idempotent MERGE 가 중복 무해.
          db.run(
            "INSERT INTO kuzu_outbox(source, event_id, op) VALUES ('requests', ?, 'update')",
            [existing.id],
          );
          backfilled++;
        } catch (e) {
          console.error('[Collect] Failed to backfill parent_tool_use_id:', e);
        }
      }
      continue;
    }

    const tokensTotal = child.tokensInput + child.tokensOutput;
    const toolDetail = extractToolDetail(child.toolName, child.toolInput);
    const id = `sub-${child.timestampMs}-${randomUUID().slice(0, 8)}`;
    // ADR-001 P1-E (polish): subagent 자식 도구도 부모 Agent 응답에서 발행된 tool_use_id를
    // 가지므로, proxy_tool_uses에서 정확한 api_request_id 조회 가능. 미스 시 NULL 유지.
    const childApiRequestId = resolveApiRequestId(db, child.toolUseId);

    try {
      createRequest(db, {
        id,
        session_id: context.sessionId,
        timestamp: child.timestampMs,
        type: 'tool_call',
        tool_name: child.toolName,
        tool_detail: toolDetail ?? undefined,
        turn_id: context.turnId,
        model: child.model || undefined,
        tokens_input: child.tokensInput,
        tokens_output: child.tokensOutput,
        tokens_total: tokensTotal,
        duration_ms: 0,
        payload: JSON.stringify({ tool_input: child.toolInput, source: 'subagent-transcript' }),
        source: 'subagent-transcript',
        cache_creation_tokens: child.cacheCreationTokens,
        cache_read_tokens: child.cacheReadTokens,
        tool_use_id: child.toolUseId,
        event_type: 'tool',
        tokens_confidence: 'high',
        tokens_source: 'transcript',
        parent_tool_use_id: resolvedParentToolUseId,
        api_request_id: childApiRequestId,
      });
      inserted++;
    } catch (e) {
      console.error('[Collect] Failed to insert subagent child:', e);
    }
  }
  return { inserted, backfilled };
}

/** 텍스트 응답을 저장할 세션. turnId 는 메시지 시각으로 turn 을 못 찾을 때만 쓴다. */
export interface AssistantTextContext {
  sessionId: string;
  turnId?: string;
  projectName: string;
}

/**
 * v22 — transcript에서 추출한 assistant text 응답들을 requests에 응답 행으로 INSERT.
 *
 * 배경:
 *  - Stop 훅은 turn 종료 시 1회만 발생 + last_assistant_message는 마지막 1건만 보존
 *  - 한 turn 안의 도구 호출 사이사이 출력된 어시스턴트 텍스트는 완전히 누락되던 문제
 *
 * 동작:
 *  - 각 entry의 message_id를 idempotent 키로 사용 → id=`resp-msg-<message_id>`
 *  - 이미 있는 행은 읽어서 확인하고 건너뛴다 — 본문 인코딩과 쓰기 잠금을 쓰지 않는다
 *  - 응답 행·본문·대체 행 삭제는 한 트랜잭션이다. 행만 남으면 다음 시도가 '이미 있음'으로 건너뛰어 본문이 영영 빠진다
 *  - turn_id는 호출자가 결정 (현재 PostToolUse 시점의 turn — getLastTurnId 결과)
 *
 * 호출자: assistant-text-sync.ts — transcript 에서 늘어난 응답만 넘긴다(PostToolUse·Stop).
 *
 * @returns { inserted, failed } — 새로 INSERT 된 행 수 + 저장하지 못한 entry(호출자가 다음에 다시 시도).
 *   dbUnavailable — entry 가 아니라 DB 때문에 실패했다(다른 프로세스의 잠금, 디스크 부족). 다른 entry 도 지금은 저장되지 않는다.
 */
export function persistAssistantTextResponses(
  db: Database,
  entries: AssistantTextEntry[],
  context: AssistantTextContext,
): { inserted: number; failed: AssistantTextEntry[]; dbUnavailable: boolean } {
  const failed: AssistantTextEntry[] = [];
  let dbUnavailable = false;
  if (entries.length === 0) return { inserted: 0, failed, dbUnavailable };

  // INSERT OR IGNORE — id가 PRIMARY KEY라 중복 시 silent skip
  // requests 테이블의 모든 컬럼을 채워야 하므로 raw SQL 사용 (createRequest는 일반 INSERT)
  // ADR-001 P1-E (polish): api_request_id를 entry.messageId로 채움 — id에 포함된 msgid와
  //   동일하지만 컬럼을 채워두면 응답 행 단독 SELECT만으로 cross-link이 즉시 가능.
  // storage-payload-detach 단계 C(Migration 063): payload·payload_algo 는 requests 에서 DROP 됨.
  //   INSERT 는 메타만 채우고 payload 는 INSERT 성공 후 upsertRequestPayload 로 off-row 기록.
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO requests (
      id, session_id, timestamp, type, tool_name, tool_detail, turn_id, model,
      tokens_input, tokens_output, tokens_total, duration_ms, source,
      cache_creation_tokens, cache_read_tokens, preview, tool_use_id, event_type,
      tokens_confidence, tokens_source, parent_tool_use_id, api_request_id,
      permission_mode, agent_id, agent_type, tool_interrupted, tool_user_modified
    ) VALUES (
      ?, ?, ?, 'response', NULL, NULL, ?, ?,
      ?, ?, ?, 0, 'transcript-assistant-text',
      ?, ?, ?, NULL, 'assistant_response',
      'high', 'transcript', NULL, ?,
      NULL, NULL, NULL, NULL, NULL
    )
  `);

  // ADR-001 P1: entry별 turn_id를 메시지 시각 기준으로 결정해 transcript backfill의
  // turn 잘못 태깅 회귀를 차단. context.turnId는 fallback으로만 사용 (호출자가 단일 turn임을
  // 명시한 경우 — 일반적으로 인자 생략).
  let inserted = 0;
  // 보존 기간 밖 메시지는 넣지 않는다 — 오래 이어진(resume) 세션의 transcript 에는 몇 달 전 메시지가
  // 남아 있어, 매 Stop 마다 다시 넣고 일일 정리가 지우기를 반복했다(2026-12 실측: 9월 메시지 393행 재삽입).
  const cutoff = getRetentionCutoffTs();
  // D-24: Stop 이 transcript 기록보다 먼저 오면(첫 턴 등) events.saveAssistantResponse 가 대체 행
  //   (claude-code-hook, 토큰은 직전 도구 entry 값)을 먼저 넣는다. 같은 메시지의 백필 행이 들어오면 대체 행은 지운다
  //   — 같은 응답이 2행으로 보이고 토큰이 이중으로 세지던 문제. 같은 메시지 = api_request_id 일치, 또는(프록시가 없어
  //   id 를 모르는 경우) 같은 내용이 5초 안. payload 는 FK ON DELETE CASCADE 로 함께 지워진다.
  const dropFallback = db.prepare(`
    DELETE FROM requests
    WHERE session_id = ? AND type = 'response' AND source = 'claude-code-hook'
      AND (api_request_id = ? OR (preview = ? AND ABS(timestamp - ?) <= 5000))
  `);
  const findSaved = db.query('SELECT 1 FROM requests WHERE id = ?');
  for (const entry of entries) {
    if (entry.timestampMs < cutoff) continue;
    const id = `resp-msg-${entry.messageId}`;
    try {
      if (findSaved.get(id)) continue;
      const previewText = entry.text.slice(0, 2000);
      const tokensTotal = entry.tokensInput + entry.tokensOutput;
      const entryTurnId = getTurnIdAt(db, context.sessionId, entry.timestampMs)
        ?? context.turnId
        ?? null;
      // R3: assistant_response payload도 옵트인 시 암호화(base64-in-TEXT) + payload_algo 기록.
      const enc = encodeRequestPayload(
        JSON.stringify({ message_id: entry.messageId, text: entry.text, source: 'transcript' }),
      );
      const isNew = db.transaction(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result = (stmt as any).run(
          id,
          context.sessionId,
          entry.timestampMs,
          entryTurnId,
          entry.model || null,
          entry.tokensInput,
          entry.tokensOutput,
          tokensTotal,
          entry.cacheCreationTokens,
          entry.cacheReadTokens,
          previewText,
          entry.messageId, // api_request_id — entry.messageId가 곧 Anthropic msg_xxx
        );
        if (result.changes === 0) return false;
        // 새로 INSERT 된 행만 payload 를 off-row 기록(INSERT OR IGNORE 로 skip 된 기존 행은 보존).
        upsertRequestPayload(db, id, enc.value, enc.algo);
        dropFallback.run(context.sessionId, entry.messageId, previewText, entry.timestampMs);
        if (entry.version) noteTalkVersion(db, context.sessionId, entry.version, entry.timestampMs);
        return true;
      })();
      if (isNew) inserted++;
    } catch (e) {
      failed.push(entry);
      dbUnavailable ||= /^SQLITE_(BUSY|FULL)/.test(String((e as { code?: unknown }).code));
      console.error('[Hook] Failed to insert assistant text response:', e);
    }
  }
  return { inserted, failed, dbUnavailable };
}
