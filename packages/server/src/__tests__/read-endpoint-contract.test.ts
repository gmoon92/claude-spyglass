/**
 * Read Endpoint Contract — Zero-Regression 게이트
 * (structured-coalescing-feather Plan §2.5)
 *
 * 책임:
 *  - 흐름 차트 PR 이 다른 read 엔드포인트의 응답 shape / 필드 set 을 망가뜨리지 못하게 막는다.
 *  - 각 엔드포인트에 대해 status / success / top-level shape / 핵심 필드 존재만 검증한다.
 *  - 정확한 값·통계는 도메인별 테스트의 책임 — 여기서는 "응답이 살아있나" 만 본다.
 *
 * 새 read 엔드포인트가 추가되면 CONTRACTS 에 한 줄 추가하면 충분하다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { closeLadybugClient } from '@spyglass/storage-graph';
import {
  SpyglassDatabase,
  createSession,
  createRequest,
  getRequestStats,
  upsertMetaDocument,
} from '@spyglass/storage';
import { apiRouter } from '../api';
import { clearToolStatsCache } from '../routes/tool-stats-cache';
import { clearDocsHealthCache, setDocsHealthRunner } from '../hit-rate/service';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = `/tmp/spyglass-contract-${SUFFIX}.db`;

let db: SpyglassDatabase;
const SEED_NOW = Date.now() - 60_000;
const SEED_PROJECT = 'contract-fixture';
const SEED_SESSION_ID = crypto.randomUUID();

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });

  createSession(db.instance, {
    id: SEED_SESSION_ID,
    project_name: SEED_PROJECT,
    started_at: SEED_NOW - 30_000,
  });

  upsertMetaDocument(db.instance, {
    type: 'skill',
    name: 'reviewer',
    source: 'userSettings',
    source_root: '/home/user/.claude',
    file_path: '/home/user/.claude/skills/reviewer.md',
    description: 'reviewer skill',
    user_invocable: true,
    frontmatter_json: null,
    seen_at: SEED_NOW,
  });

  // 최소한의 흐름 데이터 — center=reviewer 직접 호출 1건.
  createRequest(db.instance, {
    id: 'r-reviewer',
    session_id: SEED_SESSION_ID,
    timestamp: SEED_NOW,
    type: 'tool_call',
    tool_name: 'Skill',
    tool_detail: 'reviewer',
    turn_id: 'T1',
    tool_use_id: 'tu-reviewer',
    event_type: 'tool',
    tokens_input: 10, tokens_output: 5, tokens_total: 15,
  });

  // 일반 prompt 행 — /api/requests, /api/dashboard 에 노출.
  createRequest(db.instance, {
    id: 'r-prompt',
    session_id: SEED_SESSION_ID,
    timestamp: SEED_NOW + 1000,
    type: 'prompt',
    turn_id: 'T1',
    tokens_input: 100, tokens_output: 200, tokens_total: 300,
    duration_ms: 1500,
  });
});

afterAll(async () => {
  // /api/graph/* 계약 검사가 기본 경로(임시 HOME)의 그래프를 연다 — 다음 파일로 열린 채 넘기지 않는다.
  closeLadybugClient();
  // 저장 공간 계약이 띄운 압축 절약 세기(Worker)가 끝난 뒤 DB 를 지운다 — 지우는 중에 읽으면 Worker 가 오류를 낸다.
  const { waitForCasStats, resetCasStats } = await import('../runtime/storage-usage');
  await waitForCasStats(db.instance);
  resetCasStats();
  try { db.close(); } catch {}
  for (const s of ['', '-wal', '-shm']) { try { require('fs').unlinkSync(TEST_DB_PATH + s); } catch {} }
});

interface Contract {
  path: string;
  /** top-level data 의 형태. */
  shape: 'array' | 'object';
  /**
   *  - shape='array': 첫 행이 있을 때 가져야 하는 키 집합.
   *  - shape='object': data 가 직접 가져야 하는 키 집합.
   */
  required: string[];
  /** array shape 인 경우 최소 행 수. 미지정 시 0 이상 허용. */
  minRows?: number;
}

const CONTRACTS: Contract[] = [
  {
    path: `/api/requests?limit=200&fromTs=${SEED_NOW - 86400_000}&toTs=${SEED_NOW + 86400_000}`,
    shape: 'array',
    required: ['id', 'session_id', 'timestamp', 'tool_name', 'turn_id'],
    minRows: 1,
  },
  {
    path: '/api/sessions',
    shape: 'array',
    required: ['id', 'project_name', 'started_at', 'usage_weight'],
    minRows: 1,
  },
  {
    path: '/api/sessions/active',
    shape: 'array',
    required: ['id', 'project_name'],
  },
  {
    path: `/api/sessions/activity?ids=${SEED_SESSION_ID}`,
    shape: 'object',
    required: [SEED_SESSION_ID],
  },
  {
    path: `/api/sessions/${SEED_SESSION_ID}/subagent-usage`,
    shape: 'array',
    required: ['agent_id', 'agent_type', 'agent_tool_use_id', 'turn_id', 'model', 'tokens_total'],
  },
  // 세션 턴 — 화면이 쓰는 모양(?payload=0&reminders=new, P3 5.0.1: 리마인더는 그 턴에 처음 나온 블록만). 기본 응답도 같은 필드.
  {
    path: `/api/sessions/${SEED_SESSION_ID}/turns?payload=0&reminders=new`,
    shape: 'array',
    required: ['turn_id', 'turn_index', 'prompt', 'tool_calls', 'responses', 'system_reminder', 'items'],
  },
  {
    path: '/api/usage/limits',
    shape: 'object',
    required: ['state', 'observed_at', 'stale', 'five_hour', 'seven_day', 'window_state', 'refilled_at'],
  },
  // 상태 한 줄·설정·메뉴 막대가 읽는 판정(CON-012 — 새 상태 항목은 이 모양 테스트에 등록). 항목 id·순서는 evaluate.test.ts 가 고정.
  {
    path: '/api/status',
    shape: 'object',
    required: ['overall', 'checkedAt', 'items', 'today', 'gap', 'diagnostics'],
  },
  {
    path: '/api/usage/today',
    shape: 'object',
    required: ['weight', 'tokens', 'typical_weight', 'ratio', 'days_of_history', 'as_of', 'day_start'],
  },
  {
    path: '/api/usage/week',
    shape: 'object',
    required: ['from', 'to', 'prev_from', 'weight', 'tokens', 'cache_read_tokens', 'prev_weight', 'days', 'projects'],
  },
  {
    path: '/api/friction/week',
    shape: 'object',
    required: ['from', 'to', 'runs', 'run_count', 'prev_run_count'],
  },
  {
    // HR2(규칙 기반 놓침) 필드 + 문서 건강 필드(docs-health/overview mergeDocsHealth)
    path: '/api/docs-health',
    shape: 'object',
    required: ['range', 'rules', 'rule_hits', 'rule_summary', 'rule_summary.held_groups', 'docs', 'summary', 'ghost', 'unregistered', 'cleanup', 'copy_only_docs', 'project_alias_no'],
  },
  // 문서 하나의 판정 대기·판정 기록·히트율 구성(5.1 HR3a — 웹 중간 대장 합의 계약). 시드 첫 문서(reviewer) id = 1.
  {
    path: '/api/docs-health/docs/1/cases',
    shape: 'object',
    required: [
      'doc_id', 'auto_invocable', 'description_empty', 'description', 'human_turns', 'human_turns_min', 'direct_calls',
      'pending', 'judged', 'rate', 'rate.called', 'rate.rule_miss', 'rate.recall_miss', 'rate.judged_miss', 'rate.misfire',
      'rate.held', 'excluded', 'excluded.auto_turns', 'excluded.recall_no_overlap', 'suggest', 'suggest.add_words', 'suggest.counter_words', 'suggest.missed_excerpts', 'suggest.counter_excerpts',
    ],
  },
  // 옛 문서 번호가 어느 문서였나 — 상세 주소의 번호가 개요 목록에 없을 때만 읽는다.
  {
    path: '/api/docs-health/docs/1/name',
    shape: 'object',
    required: ['kind', 'name'],
  },
  // 연계 흐름 기간 집계(5.1 HR4 — 웹 중간 대장 합의 계약). 근거(evidence)는 /flow/evidence 가 따로 준다.
  {
    path: '/api/docs-health/flow',
    shape: 'object',
    required: ['range', 'groups', 'nodes', 'edges', 'top'],
  },
  {
    path: '/api/docs-health/pairs',
    shape: 'object',
    required: ['docs', 'links'],
  },
  {
    path: '/api/settings/storage',
    shape: 'object',
    required: ['total_bytes', 'items', 'saved_bytes', 'disk_free_bytes', 'daily_growth_bytes', 'last_cleanup', 'cleanup_job'],
  },
  // 오래된 기록 정리 미리보기(5.1 B1) — 정리 창이 읽는다(기간 셋·백업 가능 여부·자동 정리 값·작업 상태).
  {
    path: '/api/settings/storage/cleanup',
    shape: 'object',
    required: ['generated_at', 'total_bytes', 'periods', 'too_large', 'backup', 'backup.possible', 'backup.path', 'auto', 'auto.retention_days', 'auto.next_after', 'job'],
  },
  // 정리 진행 구독(5.1 B1) — 설정 화면이 도는 동안 1.5초마다 읽는다.
  {
    path: '/api/settings/storage/cleanup/job',
    shape: 'object',
    required: ['job'],
  },
  // 보관 기간(F12) — 날짜 필터 "보관 기간 전체(n일)"·세션 목록 끝 안내가 읽는다.
  {
    path: '/api/settings/retention',
    shape: 'object',
    required: ['days', 'summaryDays'],
  },
  {
    path: `/api/dashboard?fromTs=${SEED_NOW - 86400_000}&toTs=${SEED_NOW + 86400_000}`,
    shape: 'object',
    required: ['summary', 'sessions', 'requests', 'projects', 'tools', 'types', 'active'],
  },
  // migration-plan §B: /api/meta-docs/flow 는 폐기, /api/graph/unified-flow 가 대체.
  // 응답 셰이프가 변경되었으므로 본 contract 도 갱신.
  {
    path: `/api/graph/unified-flow?center_kind=skill&center_name=reviewer`,
    shape: 'object',
    required: ['nodes', 'edges', 'columns', 'meta'],
  },
];

describe('Read Endpoint Contract — Zero-Regression 게이트', () => {
  for (const c of CONTRACTS) {
    it(`${c.path} — shape & 핵심 필드 유지`, async () => {
      const res = await apiRouter(new Request(`http://x${c.path}`), db.instance);
      expect(res.status).toBe(200);

      const body = await res.json() as { success: boolean; data: unknown };
      expect(body.success).toBe(true);
      expect(body.data).toBeDefined();

      if (c.shape === 'array') {
        expect(Array.isArray(body.data)).toBe(true);
        const arr = body.data as Array<Record<string, unknown>>;
        if (c.minRows !== undefined) {
          expect(arr.length).toBeGreaterThanOrEqual(c.minRows);
        }
        if (arr.length > 0) {
          const keys = new Set(Object.keys(arr[0]));
          for (const f of c.required) {
            expect(keys.has(f)).toBe(true);
          }
        }
      } else {
        expect(typeof body.data).toBe('object');
        expect(body.data).not.toBeNull();
        for (const f of c.required) {
          // 'a.b' 는 중첩 필드(예: rule_summary.held_groups) — 경로를 따라 들어가 마지막 키가 있는지 본다.
          const path = f.split('.');
          let node = body.data as Record<string, unknown> | undefined;
          for (const k of path.slice(0, -1)) node = node?.[k] as Record<string, unknown> | undefined;
          expect(node !== undefined && node !== null && path[path.length - 1] in node).toBe(true);
        }
      }
    });
  }
});

// ──────────────────────────────────────────────────────────────────────────
// R-S — ACTIVE_REQUEST_FILTER_SQL SSoT 변경 detector
//   (event_type IS NULL OR event_type != 'pre_tool' OR tool_name = 'Agent')
//   상수 변경 시 5개 read 도메인 (requests, sessions, dashboard 등) 응답 누수가 즉시 빨강.
//
// 검증 시나리오:
//   - pre_tool + 일반 도구 (Bash) → /api/requests 에 안 보여야 함.
//   - pre_tool + Agent 도구 → /api/requests 에 보여야 함 (Agent 예외 정책).
//   - tool/post_tool → 항상 노출.
// ──────────────────────────────────────────────────────────────────────────
// /api/docs-health 계산 중 계약(5.0.0 — 계산은 Worker): 값이 아직 없으면 202 + status·retry_after_ms, data 없음.
//   웹(useDocsHealth·레일)이 같은 본문으로 파서를 테스트한다. 위 200 계약은 실행기 없음(동기) 경로다.
describe('Read Endpoint Contract — /api/docs-health 계산 중(202)', () => {
  it('값이 없고 Worker 가 계산 중이면 202 { success, status:computing, retry_after_ms, list }', async () => {
    clearDocsHealthCache();
    setDocsHealthRunner({ compute: () => new Promise(() => {}), computeTurnHits: () => new Promise(() => {}) });
    try {
      const res = await apiRouter(new Request('http://localhost/api/docs-health'), db.instance);
      expect(res!.status).toBe(202);
      const body = await res!.json() as Record<string, unknown>;
      expect(Object.keys(body).sort()).toEqual(['list', 'retry_after_ms', 'status', 'success']);
      expect(body).toMatchObject({ success: true, status: 'computing' });
    } finally {
      setDocsHealthRunner(null);
      clearDocsHealthCache();
    }
  });
});

describe('ACTIVE_REQUEST_FILTER_SQL — pre_tool 누수 감지', () => {
  const SSOT_SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}-ssot`;
  const SSOT_DB_PATH = `/tmp/spyglass-ssot-${SSOT_SUFFIX}.db`;
  let ssotDb: SpyglassDatabase;
  const ssotSession = crypto.randomUUID();
  const ssotProject = 'ssot-fixture';
  const ssotNow = Date.now() - 60_000;

  beforeAll(() => {
    ssotDb = new SpyglassDatabase({ dbPath: SSOT_DB_PATH, autoInit: true });
    createSession(ssotDb.instance, {
      id: ssotSession, project_name: ssotProject, started_at: ssotNow - 30_000,
    });

    // 케이스 1: 일반 도구 (Bash) pre_tool — 필터 정책상 제외.
    createRequest(ssotDb.instance, {
      id: 'ssot-bash-pre',
      session_id: ssotSession, timestamp: ssotNow,
      type: 'tool_call', tool_name: 'Bash', tool_detail: 'ls',
      turn_id: 'T1', tool_use_id: 'ssot-tu-bash',
      event_type: 'pre_tool',
    });
    // 케이스 2: Agent 도구 pre_tool — Agent 예외 정책상 포함.
    createRequest(ssotDb.instance, {
      id: 'ssot-agent-pre',
      session_id: ssotSession, timestamp: ssotNow + 1000,
      type: 'tool_call', tool_name: 'Agent', tool_detail: 'reviewer',
      turn_id: 'T1', tool_use_id: 'ssot-tu-agent',
      event_type: 'pre_tool',
    });
    // 케이스 3: 정상 머지된 'tool' 행 — 항상 노출.
    createRequest(ssotDb.instance, {
      id: 'ssot-bash-tool',
      session_id: ssotSession, timestamp: ssotNow + 2000,
      type: 'tool_call', tool_name: 'Bash', tool_detail: 'pwd',
      turn_id: 'T1', tool_use_id: 'ssot-tu-bash2',
      event_type: 'tool', tokens_input: 1, tokens_output: 2,
    });
  });

  afterAll(() => {
    try { ssotDb.close(); } catch {}
    for (const s of ['', '-wal', '-shm']) { try { require('fs').unlinkSync(SSOT_DB_PATH + s); } catch {} }
  });

  it('/api/requests — Bash pre_tool 미노출, Agent pre_tool + tool 행은 노출', async () => {
    const path = `/api/requests?limit=200&fromTs=${ssotNow - 86400_000}&toTs=${ssotNow + 86400_000}`;
    const res = await apiRouter(new Request(`http://x${path}`), ssotDb.instance);
    const body = await res.json() as { success: boolean; data: Array<{ id: string }> };
    const ids = new Set(body.data.map(r => r.id));

    // Bash pre_tool — 누수 안 됨.
    expect(ids.has('ssot-bash-pre')).toBe(false);
    // Agent pre_tool — 예외 정책상 노출.
    expect(ids.has('ssot-agent-pre')).toBe(true);
    // tool 행 — 항상 노출.
    expect(ids.has('ssot-bash-tool')).toBe(true);
  });

  it(`/api/sessions/${ssotSession}/requests — 동일 정책 적용`, async () => {
    const path = `/api/sessions/${ssotSession}/requests`;
    const res = await apiRouter(new Request(`http://x${path}`), ssotDb.instance);
    const body = await res.json() as { success: boolean; data: Array<{ id: string }> };
    const ids = new Set(body.data.map(r => r.id));

    expect(ids.has('ssot-bash-pre')).toBe(false);
    expect(ids.has('ssot-agent-pre')).toBe(true);
    expect(ids.has('ssot-bash-tool')).toBe(true);
  });

  it('/api/dashboard — 활성 행만 통계에 카운트 (pre_tool Bash 제외)', async () => {
    const path = `/api/dashboard?from=${ssotNow - 86400_000}&to=${ssotNow + 86400_000}`;
    const res = await apiRouter(new Request(`http://x${path}`), ssotDb.instance);
    const body = await res.json() as {
      success: boolean;
      data: { summary: { totalRequests: number } };
    };
    // 대시보드 합계는 토큰을 쓴 모델 호출 수(api_calls — 끝난 행만)다. 시드 3행 중:
    //   - bash-pre : 제외 (pre_tool)
    //   - agent-pre: 아직 제외 — Agent 는 PostToolUse 로 'tool' 이 되는 순간 집계된다
    //   - bash-tool: 포함
    // (이전 기대값 2 는 파라미터 이름 오타(fromTs)로 기간 조건이 무시되고, 같은 파일 앞 테스트가 다른 DB 로
    //  남긴 캐시 값을 받아 우연히 통과하던 것 — 캐시를 DB 별로 나눈 뒤 드러났다.)
    expect(body.data.summary.totalRequests).toBe(1);

    // Agent 가 완료되면(pre_tool → tool) 합계에 들어간다. 실제 완료 처리(persist.mergePostToolIntoPreTool)처럼
    // event_type 과 소요시간을 함께 갱신해야 stats 트리거(UPDATE OF tokens/duration)가 동작한다.
    ssotDb.instance.run("UPDATE requests SET event_type = 'tool', duration_ms = 5, tokens_input = 3 WHERE id = 'ssot-agent-pre'");
    clearToolStatsCache();
    const after = await (await apiRouter(new Request(`http://x${path}`), ssotDb.instance)).json() as { data: { summary: { totalRequests: number } } };
    expect(after.data.summary.totalRequests).toBe(2);
  });

  it('/api/dashboard 캐시는 DB 별로 구분된다 — 다른 DB 로 부른 직전 결과를 돌려주지 않는다', async () => {
    const otherPath = `/tmp/spyglass-ssot-other-${SSOT_SUFFIX}.db`;
    const other = new SpyglassDatabase({ dbPath: otherPath, autoInit: true });
    try {
      const path = `/api/dashboard?from=${ssotNow - 86400_000}&to=${ssotNow + 86400_000}`;
      const a = await (await apiRouter(new Request(`http://x${path}`), other.instance)).json() as { data: { summary: { totalRequests: number } } };
      const b = await (await apiRouter(new Request(`http://x${path}`), ssotDb.instance)).json() as { data: { summary: { totalRequests: number } } };
      // 각 DB 를 직접 집계한 값과 같아야 한다(캐시가 다른 DB 결과를 돌려주면 어긋난다).
      expect(a.data.summary.totalRequests).toBe(getRequestStats(other.instance).total_requests);
      expect(b.data.summary.totalRequests).toBe(getRequestStats(ssotDb.instance).total_requests);
      expect(a.data.summary.totalRequests).not.toBe(b.data.summary.totalRequests);
    } finally {
      other.close();
      for (const s of ['', '-wal', '-shm']) { try { require('fs').unlinkSync(otherPath + s); } catch {} }
    }
  });
});
