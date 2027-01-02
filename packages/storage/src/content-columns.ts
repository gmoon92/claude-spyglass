/**
 * content-columns — 스키마의 모든 TEXT/BLOB 컬럼 저장 정책 레지스트리 (용량 불변식 SSoT).
 *
 * 왜 있나:
 *   "대용량 본문은 반드시 압축·CAS 게이트를 거친다"는 규칙이 문서·메모리에만 있을 때, 게이트보다
 *   먼저/나중에 생긴 컬럼(proxy_requests.system_reminder, 160MB 평문·96% 중복)이 규칙 밖으로 빠졌다.
 *   이 레지스트리에 없는 TEXT/BLOB 컬럼이 스키마에 생기면 테스트(content-columns.test.ts)가 실패한다
 *   → 컬럼을 추가하는 세션이 정책을 반드시 정해야 한다.
 *
 * 정책:
 *   - codec      : 본문. 쓰기는 payload-codec(encodeText/encodeBlob) 경유, 짝 algo 컬럼 필수(`algo`).
 *   - cas        : 본문. artifacts(CAS) 에 내용 주소로 저장 — 중복 제거·zstd·ref_count GC.
 *   - cas-ref    : CAS 참조 목록/키(artifact id 목록 등). 본문 아님.
 *   - small      : 길이가 짧게 제한된 메타(미리보기·이름·경로·JSON 메타). `maxBytes` 로 상한을 선언하고,
 *                  checkContentColumnLimits 가 실측 최댓값이 넘으면 위반으로 보고한다.
 *   - id         : 식별자·해시·enum·타임존 같은 짧은 키.
 *   - retired    : 더 쓰지 않는 컬럼. 새 행에서 항상 NULL 이어야 한다(값이 있으면 위반).
 *
 * 호출자: __tests__/content-columns.test.ts(완전성), profiler·maintenance(checkContentColumnLimits 실측)
 */

import type { Database } from 'bun:sqlite';

export type ContentPolicy =
  | { policy: 'codec'; algo: string }
  | { policy: 'cas' }
  | { policy: 'cas-ref' }
  | { policy: 'small'; maxBytes: number }
  | { policy: 'id' }
  | { policy: 'retired'; note: string };

const ID: ContentPolicy = { policy: 'id' };
const small = (maxBytes: number): ContentPolicy => ({ policy: 'small', maxBytes });

/** `table.column` → 정책. 새 TEXT/BLOB 컬럼은 여기에 등록해야 한다. */
export const CONTENT_COLUMNS: Record<string, ContentPolicy> = {
  // 본문 (게이트 경유)
  'claude_events.payload': { policy: 'codec', algo: 'payload_algo' },
  'request_payloads.payload': { policy: 'codec', algo: 'payload_algo' },
  'requests.tool_command': { policy: 'codec', algo: 'tool_command_algo' }, // Migration 082 — Bash 원문 앞 4,096자
  'miss_judgments.excerpt': { policy: 'codec', algo: 'excerpt_algo' }, // Migration 083 — 판정 근거 프롬프트 앞 80자(미리보기와 같은 암호화)
  'find_texts.text': { policy: 'codec', algo: 'text_algo' }, // Migration 098 — 훑어 찾으려고 평문은 압축하지 않는다
  'again_groups.text': { policy: 'codec', algo: 'text_algo' }, // Migration 101
  'again_groups.sample': { policy: 'codec', algo: 'sample_algo' },
  'again_marks.line': { policy: 'codec', algo: 'line_algo' },
  'again_marks.prints': { policy: 'codec', algo: 'prints_algo' },
  'hook_names.command': { policy: 'codec', algo: 'command_algo' }, // Migration 104
  'hook_files.state': { policy: 'codec', algo: 'state_algo' },
  'system_prompts.content': { policy: 'codec', algo: 'content_algo' },
  'proxy_requests.payload': { policy: 'codec', algo: 'payload_algo' }, // 레거시(비 conversation) — CAS 행은 NULL
  'artifacts.stored_bytes': { policy: 'cas' },
  'proxy_requests.payload_manifest': { policy: 'cas-ref' },
  'proxy_requests.system_reminder': { policy: 'retired', note: 'Migration 075 부터 artifacts(system_reminder_ref) 로 이관 — 새 행은 NULL' },

  // 미리보기·메타 (상한 선언)
  'requests.preview': small(8_192), // 2000자 × UTF-8 최대 4바이트
  'requests.tool_detail': small(1_024),
  'requests.slash_command': small(512),
  'proxy_requests.request_preview': small(8_192),
  'trim_seen.name': small(1_024), // Migration 107
  'trim_seen.place': small(1_024),
  'trim_seen.moved_to': small(1_024),
  'trim_seen.prints': small(65_536), // 겹친 문장마다의 해시
  'proxy_requests.response_preview': small(8_192),
  'proxy_requests.system_preview': small(1_024),
  'proxy_requests.error_message': small(8_192),
  'proxy_requests.tool_names': small(16_384),
  'proxy_requests.anthropic_beta': small(2_048),
  'proxy_requests.client_meta_json': small(4_096),
  'proxy_requests.client_user_agent': small(1_024),
  'proxy_requests.metadata_user_id': small(1_024),
  'proxy_requests.rate_limit_json': small(2_048), // Migration 077 — unified-* 헤더 JSON, 실측 약 400B
  'claude_events.transcript_path': small(1_024),
  'claude_events.cwd': small(1_024),
  'claude_events.task_subject': small(2_048),
  'meta_documents.description': small(8_192),
  'turn_hit_summary.excerpt': small(512), // Migration 080 — 판정 명령 조각 최대 120자(× UTF-8 4바이트)
  'meta_documents.frontmatter_json': small(16_384),
  'meta_documents.file_path': small(1_024),
  'meta_documents.source_root': small(1_024),
  'meta_doc_resolutions.cwd': small(1_024),
  'archive_index.archive_file': small(1_024),
  'doc_loads.cwd': small(1_024), // Migration 090
  'doc_loads.file_path': small(4_096), // 훅이 준 경로 그대로 — macOS·리눅스 경로 상한
  'again_marks.doc_path': small(4_096), // Migration 101
  'again_days.ats': small(16_384), // Migration 102 — 나온 때 하나가 14바이트
  'hook_runs.ms': small(65_536), // Migration 104 — 한 대화의 하루에 실행마다 몇 글자
  'hook_runs.slow': small(256),
  'hook_files.path': small(1_024),
  'talk_tools.tools': small(65_536), // 도구 하나에 수십 글자
  'archive_stats_hourly.duration_ms_sketch': small(16_384),
  'kuzu_outbox.last_error': small(4_096),
  'anomaly_thresholds.notes': small(2_048),
  'model_limits.notes': small(2_048),
  'project_aliases.note': small(1_024),
  'metadata.value': small(262_144), // 가장 큰 것은 「문서」의 지난 목록(docs_health.list). 문서 하나에 200바이트쯤
  '_migrations.filename': small(256),
  '_migrations.app_version': small(64),
};

/** 나머지 짧은 키 컬럼 — 표 크기를 줄이려 묶어 등록한다. */
const ID_COLUMNS = [
  'anomaly_thresholds.project_id', 'anomaly_thresholds.model_id',
  'archive_index.src_table', 'archive_index.row_id', 'archive_index.session_id', 'archive_index.type',
  'archive_stats_hourly.model', 'archive_stats_hourly.type', 'archive_stats_hourly.event_type',
  'archive_stats_proxy_hourly.model',
  'alias_counters.kind', // Migration 081 — 'session'·'project'
  'artifacts.hash', 'artifacts.algo',
  'claude_events.event_id', 'claude_events.event_type', 'claude_events.session_id', 'claude_events.agent_id',
  'claude_events.agent_type', 'claude_events.permission_mode', 'claude_events.source', 'claude_events.end_reason',
  'claude_events.model', 'claude_events.task_id', 'claude_events.notification_type', 'claude_events.payload_algo',
  'doc_loads.source', 'doc_loads.ref_id', 'doc_loads.session_id', 'doc_loads.agent_id', // Migration 090
  'doc_loads.content_hash', 'doc_loads.status', 'doc_loads.part',
  'kuzu_outbox.source', 'kuzu_outbox.event_id', 'kuzu_outbox.op',
  'meta_doc_resolutions.type', 'meta_doc_resolutions.name',
  'meta_documents.type', 'meta_documents.name', 'meta_documents.source',
  'turn_hit_summary.session_id', 'turn_hit_summary.turn_id', 'turn_hit_summary.origin', 'turn_hit_summary.doc',
  'turn_hit_summary.kind', 'turn_hit_summary.verdict', 'turn_hit_summary.held_why',
  'meta_document_versions.content_hash', // Migration 079 — sha256 hex 64자
  'miss_judgments.turn_id', 'miss_judgments.kind', 'miss_judgments.doc', 'miss_judgments.session_id', // Migration 083
  'miss_judgments.project', 'miss_judgments.verdict', 'miss_judgments.excerpt_algo',
  'api_calls.session_id', 'api_calls.call_key', 'api_calls.model', 'api_calls.agent_id', // Migration 094
  'usage_by_session_hour.session_id', 'usage_by_session_hour.model', 'usage_by_session_hour.project_name',
  'recount_queue.kind', 'recount_queue.session_id', 'recount_queue.item',
  'find_texts.request_id', 'find_texts.kind', 'find_texts.session_id', 'find_texts.turn_id', 'find_texts.text_algo', // Migration 098
  'put_away.kind', 'put_away.key', 'trim_seen.key', 'trim_seen.kind', 'trim_seen.seen_day', // Migration 099
  'day_totals.day', 'day_totals.project_name', 'day_totals.models', 'day_totals.tz', // Migration 100 — models 는 모델 이름과 수의 JSON
  'again_groups.kind', 'again_groups.sort', 'again_groups.key', 'again_groups.tool', 'again_groups.explain', // Migration 101
  'again_groups.text_algo', 'again_groups.sample_algo', 'again_days.day', 'again_days.session_id',
  'again_marks.key', 'again_marks.how', 'again_marks.line_algo', 'again_marks.prints_algo',
  'talk_versions.session_id', 'talk_versions.version', // Migration 108
  'code_edits.request_id', 'code_edits.kind', 'code_edits.marks', // Migration 103 — marks 는 줄마다 6바이트 지문
  'hook_names.key', 'hook_names.event', 'hook_names.tool', 'hook_names.command_algo', // Migration 104
  'hook_runs.day', 'hook_runs.session_id', 'hook_waits.day', 'hook_waits.session_id',
  'hook_files.session_id', 'hook_files.state_algo', 'talk_tools.session_id',
  'metadata.key', 'model_limits.pattern', 'project_aliases.alias', 'project_aliases.project_name',
  'project_alias_numbers.project_name', // Migration 081 — 가리기 별칭 번호의 프로젝트 이름 키
  'proxy_requests.id', 'proxy_requests.method', 'proxy_requests.path', 'proxy_requests.model',
  'proxy_requests.stop_reason', 'proxy_requests.error_type', 'proxy_requests.api_request_id',
  'forked_skill_calls.tool_use_id', 'forked_skill_calls.session_id', 'forked_skill_calls.turn_id', 'forked_skill_calls.project_name',
  'forked_skill_calls.name', // Migration 106
  'proxy_requests.session_id', 'proxy_requests.turn_id', 'proxy_requests.client_app',
  'proxy_requests.anthropic_org_id', 'proxy_requests.anthropic_request_id', 'proxy_requests.thinking_type',
  'proxy_requests.payload_algo', 'proxy_requests.system_hash', 'proxy_requests.preview_algo',
  'proxy_requests.payload_manifest_algo',
  'proxy_tool_uses.tool_use_id', 'proxy_tool_uses.api_request_id', 'proxy_tool_uses.tool_name',
  'request_payloads.request_id', 'request_payloads.payload_algo',
  'requests.id', 'requests.session_id', 'requests.type', 'requests.tool_name', 'requests.turn_id', 'requests.model',
  'requests.source', 'requests.prompt_origin', 'requests.prompt_instruction', 'requests.tool_use_id', 'requests.event_type', 'requests.tokens_confidence',
  'requests.tokens_source', 'requests.parent_tool_use_id', 'requests.api_request_id', 'requests.permission_mode',
  'requests.agent_id', 'requests.agent_type', 'requests.preview_algo', 'requests.tool_command_algo',
  'sessions.id', 'sessions.project_name', 'sessions.orca_terminal', 'sessions.hub_role',
  'stats_hourly.model', 'stats_hourly.type', 'stats_hourly.event_type',
  'stats_meta_usage_hourly.session_id', 'stats_meta_usage_hourly.kind', 'stats_meta_usage_hourly.name',
  'stats_meta_usage_hourly.project_name',
  'system_prompts.hash', 'system_prompts.content_algo',
  'tool_calls.id', 'tool_calls.session_id', 'tool_calls.event_type', 'tool_calls.tool_name', // Migration 092
  'tool_calls.tool_detail', 'tool_calls.tokens_confidence', 'tool_calls.api_request_id',
  'tool_runs_by_hour.session_id', 'tool_runs_by_hour.tool_name', 'tool_runs_by_hour.tool_detail', // Migration 096
  'tool_runs_by_hour.project_name', 'tool_runs_by_hour.durations', 'tool_runs_by_hour.carried',
];
for (const c of ID_COLUMNS) CONTENT_COLUMNS[c] ??= ID;

/** 스키마의 TEXT/BLOB(또는 타입 미지정) 컬럼 목록 — `table.column`. */
export function listContentColumns(db: Database): string[] {
  const tables = db.query(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).all() as Array<{ name: string }>;
  const out: string[] = [];
  for (const t of tables) {
    const cols = db.query(`PRAGMA table_info(${t.name})`).all() as Array<{ name: string; type: string }>;
    for (const c of cols) {
      const type = (c.type ?? '').toUpperCase();
      if (type === '' || type.includes('TEXT') || type.includes('BLOB') || type.includes('CHAR') || type.includes('CLOB')) {
        out.push(`${t.name}.${c.name}`);
      }
    }
  }
  return out;
}

export interface ContentColumnViolation {
  column: string;
  kind: 'over-limit' | 'retired-not-null';
  actual: number;
  limit: number;
}

/**
 * 실측 위반 — small 컬럼의 최대 바이트가 상한을 넘었거나, retired 컬럼에 값이 남아 있는지.
 * 일일 유지보수·프로파일러가 호출한다(테이블 전체 스캔이라 요청 경로에서는 쓰지 않는다).
 */
export function checkContentColumnLimits(db: Database): ContentColumnViolation[] {
  const present = new Set(listContentColumns(db));
  const out: ContentColumnViolation[] = [];
  for (const [col, p] of Object.entries(CONTENT_COLUMNS)) {
    if (!present.has(col)) continue;
    const [table, column] = col.split('.');
    if (p.policy === 'small') {
      const r = db.query(`SELECT COALESCE(MAX(length(CAST(${column} AS BLOB))), 0) AS m FROM ${table}`).get() as { m: number };
      if (r.m > p.maxBytes) out.push({ column: col, kind: 'over-limit', actual: r.m, limit: p.maxBytes });
    } else if (p.policy === 'retired') {
      const r = db.query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} IS NOT NULL`).get() as { n: number };
      if (r.n > 0) out.push({ column: col, kind: 'retired-not-null', actual: r.n, limit: 0 });
    }
  }
  return out;
}
