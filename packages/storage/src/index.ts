/**
 * @spyglass/storage - SQLite storage layer for spyglass
 *
 * @example
 * ```typescript
 * import { getDatabase, createSession, getSessionById } from '@spyglass/storage';
 *
 * const db = getDatabase();
 * const sessionId = createSession(db.instance, {
 *   id: crypto.randomUUID(),
 *   project_name: 'my-project',
 *   started_at: Date.now(),
 * });
 * ```
 */

// =============================================================================
// 스키마 및 타입
// =============================================================================

export {
  // 상수
  CREATE_SESSION_TABLE,
  CREATE_REQUEST_TABLE,
  WAL_MODE_PRAGMAS,
  SCHEMA_VERSION,
  SCHEMA_META,
  // 타입
  type Session,
  type Request,
  type RequestType,
} from './schema';

// =============================================================================
// 연결 관리
// =============================================================================

export {
  SpyglassDatabase,
  getDatabase,
  getOpenDatabase,
  closeDatabase,
  resetDatabase,
  getDefaultDbPath,
  databaseExists,
  // 타입
  type ConnectionOptions,
  type DatabaseStatus,
} from './connection';

export { assertLiveDataAllowed, liveDataRefusal } from './runtime/live-data-guard';

// =============================================================================
// Migrator — 마이그레이션 실행 + 결과 회수 (auto-update-migration-hardening)
// =============================================================================

export {
  runMigrations,
  getLastMigrationRun,
  getLatestMigrationFile,
  detectMigrationLag,
  parseMigrationVersion,
  type MigrationRunResult,
  type MigrationLag,
} from './migrator';

// =============================================================================
// Session CRUD
// =============================================================================

export {
  // 생성
  createSession,
  createSessions,
  // 조회
  getSessionById,
  getAllSessions,
  getSessionsWithFilter,
  getSessionsByProject,
  getActiveSessions,
  // 수정
  updateSession,
  endSession,
  reactivateSession,
  setSessionHubEnv,
  type SessionHubEnv,
  updateSessionTokens,
  // 삭제
  deleteSession,
  deleteSessions,
  deleteOldSessions,
  deleteOldData,
  deleteOldestRows,
  readRowsBefore,
  runRetentionCycle,
  pruneSummaryTables,
  getSessionSummaryCore,
  getSessionActivity,
  type SessionActivity,
  listSessionIdsForSummary,
  getSessionWindowActivity,
  type SessionWindowActivity,
  type SessionSummaryCore,
  type SessionSummaryListOptions,
  // 집계
  getSessionStats,
  getProjectStats,
  // LIVE 술어 SSoT
  LIVE_STALE_THRESHOLD_MS,
  // 타입
  type CreateSessionParams,
  type UpdateSessionParams,
  type SessionFilterOptions,
  type SessionQueryResult,
  type SessionStats,
  type ProjectStats,
  // 세션 제목 후보 (4.17 F31)
  getFirstPromptPreviews,
  getSessionPromptPreviews,
  type SessionPromptPreview,
  // 오래된 기록 정리 미리보기 (5.1 B1)
  previewRetention,
  retentionTotalRowBytes,
  type RetentionPreview,
  type DeleteOldDataOptions,
} from './queries/session';

// =============================================================================
// Session Status — 도메인 결과 함수 SSoT (visible/LIVE 정의 통일)
// 새 라우트는 queries/* 가 아닌 이쪽을 우선 사용. queries/session/{read,aggregate}.ts는
// 외부 시그니처 호환을 위한 thin wrapper.
// =============================================================================

export {
  countLiveSessions,
  countVisibleSessions,
  listLiveSessions,
  listVisibleSessions,
  aggregateSessionStatus,
  aggregateProjectStatus,
  type SessionStatusFilter,
  type SessionStatusAggregate,
  type ProjectStatusMetrics,
} from './domain/session-status';
export { isWorkerSession } from './domain/worker-session';
export { getLastPromptPreviews, getNow, hasAnswered, listAsks } from './queries/now';
export { AWAY_KINDS, bringBack, putAway } from './queries/now-away';
export { listLeft } from './queries/now-left';
export { cacheHitRate, rowTokensSql } from './domain/token-math';
// 사용량(비용 무게)과 오늘 평소 대비 — 4.17 F05(ADR-002). 웹·데스크톱은 받은 값만 그린다.
export { USAGE_WEIGHT, usageWeight, type TokenParts } from './domain/usage-weight';
export { getTopAsks, turnOfPrompt, type TopAskRow } from './queries/usage/top-asks';
export { handedFrom } from './queries/handed-from';
export { getFailedCallsOf, getToolCalls } from './queries/usage/tool-calls';
export { listSessionStates } from './queries/session-state';
export { getClaudeHomes, getRunningTalks, type RunningTalkRow } from './queries/running-talks';
// 모델 호출 표(Migration 094) — 쓰기 Worker 가 뒤에서 채우고 비운다(server runtime/usage-sync.ts).
export { backfillApiCalls, keepTrimmedSums } from './queries/usage/api-calls';
export { backfillFindTexts, retryLockedFindTexts } from './queries/find-texts'; // 찾을 글만 모은 표(Migration 098)
export { createIndex, FIRST_SCREEN_INDEXES, FIRST_SCREEN_LEFT_KEY, getFirstScreenIndexState, hasIndex, readForIndex, type FirstScreenIndex, type FirstScreenLeft } from './queries/first-screen-indexes';
export { keepUsualStep } from './queries/usual-step';
export { findTexts, parseBefore, foundSpan } from './queries/find';
export { getFileHistory } from './queries/find-history';
export { collectCodeEdits } from './queries/code-edits'; // 코드 한 줄을 찾는 표(Migration 103)
export { codeSpan, findCodeLine, getCodeChange, getCodeFile, hasCodeEdits, type CodeFile, type CodeHitRow } from './queries/code-history';
export { getFoundOne } from './queries/find-one';
export { isNod } from './queries/nods';
export { getRepeats } from './queries/repeats';
export { countWalls, isCountingWalls } from './queries/again/walls'; // 「또」의 표(Migration 101)
export { countSaid } from './queries/again/said';
export { againFolders, getAgain } from './queries/again/read';
export { docName, dropMark, isDoor, marksOf, saveMark, waitingMarks, type Mark } from './queries/again/marks';
export { getAgainOne } from './queries/again/one';
// 훅·도구별 시간과 토큰(Migration 104)
export { getHookFile, markHookRunsFilled, putHookRuns, talkPaths } from './queries/hook-tools/hook-runs';
export { isHookToolsAsked, markHookToolsAsked } from './queries/hook-tools/asked';
export { countTalkTools } from './queries/hook-tools/talk-tools';
export { getHookTools, TOKENS_PER_WORD } from './queries/hook-tools/read';
export { noteTalkVersion } from './queries/talk-versions';
export { listTrimExcluded, listTrimSeen, saveTrimSeen, setTrimExcluded, type TrimSeen } from './queries/trim-seen';
export { docDeletedAt, firstCallsByProject, listDocFiles, recordedSince, serverGoneSince, serverUseDays, talksByInstruction, talksWithServer, tokensAtStart, wantedAgain, type Wanted } from './queries/trim-sizes';
export { localDay } from './queries/find';
export { countTalkFolds, findTalkProject, getTalk, listTalks, parseTalkPosition, type TalkRow } from './queries/talks';
export { countEditedFiles, getAskDid, getAskSteps, getTalkLengthBars, listAskCandidates, turnStartedAt } from './queries/talk-asks';
export { getTalkFiles, isTalkFile, type TalkFileRow } from './queries/talk-files';
export { getTalkSavings } from './queries/talk-savings';
export { getFirstMainRequestId, getLastMainRequestId } from './queries/proxy';
export { drainRecountQueue } from './queries/usage/recount-queue';
export { rawKeptFrom, usageCells } from './queries/usage/usage-rows';
export { RECOUNT_KINDS } from './queries/usage/recount-kinds';
export { fillDayDone, isDayDoneLeft } from './queries/picture-alive';
export { getAskWhy, getDayAsks } from './queries/picture-asks';
export { getDocDays } from './queries/picture-docs';
export { getTalkReads } from './queries/talk-reads';
export { getTalkTools, getTalkToolTurns, talkToolKey } from './queries/talk-tools';
export { readFailureCounts } from './queries/request/tool-hours';
export { getTalkSubagents, hasSubagents } from './queries/talk-subagents';
export { getDocRuns } from './queries/doc-runs';
export { getTalkTurn, kindOf, nameOfInput, type TurnInput } from './queries/talk-turn';
export { groupOf, type FindStops, type Stopped, type TurnGroup } from './queries/turn-group';
export { turnStarts } from './queries/request/turn';
export { getTalkStep } from './queries/talk-step';
export { getDayDays, getDayHours, namedTalks } from './queries/picture-day';
export { getDayRewind } from './queries/picture-rewind';
export { getTalkMinis, getTalkShape } from './queries/picture-talk';
export { getUsualTalkWeight } from './queries/usual-talk';
export { backfillDayTotals, countRecordDays, recountDocCalls, recountMissedDocs } from './queries/day-totals';
export { settleUsage } from './queries/usage/settle';
export { getUsageToday, getTypicalDay, type TypicalDay, getTopUsageSessions, getSessionUsageWeights, getCleanedSessionTotals, type CleanedSessionTotals, type UsageToday, type UsageDay, type UsageTopSession } from './queries/request/token-usage';
export { getUsageWeek, type UsageWeek, type UsageWeekProject } from './queries/request/usage-week';
// 문서 건강(4.17 HR1·HR7) — 문서별 불린 턴·중단, 365일 마지막 호출.
export { addForkedCall, getToolUseTurn, listBatchesAfter, listForkedCalls, listForkedSpans, type BatchRow, type ForkedCall } from './queries/forked-skills';
export { getMetaDocTurnStats, getMetaDocLastCalls, listCallingProjects, listRenamedDocs, docKey, useWindowStart, USE_WINDOW_DAYS, type DocTurnStats, type DocLastCall, type DocTurnStatsFilter } from './queries/docs-health';
// 문서 중단 출처(5.1 K12) — 대화 본문의 중단 결과를 Skill·Agent 행에 잇고, 출처가 켜진 시각을 남긴다.
export { ensureMcpDetailSince } from './queries/request/mcp-detail';
export { markToolUsesInterrupted, ensureInterruptSourceSince, getInterruptSourceSince } from './queries/interrupt-source';

// =============================================================================
// Request CRUD
// =============================================================================

export {
  // 생성
  createRequest,
  createRequests,
  // R3: payload 인코딩 헬퍼(raw INSERT/UPDATE 경로에서 동일 정책 적용용)
  encodeRequestPayload,
  // Migration 082: Bash 원문 명령 — 과거 행 채우기(server hook/bash-command-backfill)가 같은 정책으로 쓴다
  encodeRequestPreview,
  toolCommandOf,
  TOOL_COMMAND_MAX,
  // storage-payload-detach: request_payloads off-row UPSERT (hook persist 등 외부 write 경로 공용)
  upsertRequestPayload,
  // 조회
  getRequestById,
  getAllRequests,
  getRequestsBySession,
  getChildRequestsByParentToolUseId,
  getChildRequestsByParents,
  getRequestsByType,
  getRequestsWithFilter,
  getTopTokenRequests,
  type TopTokenRequest,
  type TopTokenRange,
  // 대화 프로젝션 — GET /api/conversations (주간 보고·패턴 분석)
  getConversationRows,
  // 수정
  updateRequest,
  // 삭제
  deleteRequest,
  deleteRequestsBySession,
  deleteOldRequests,
  // 집계
  getRequestStats,
  getRequestStatsBySession,
  getRequestStatsByType,
  getToolStats,
  getHourlyRequestStats,
  getAvgPromptDurationMs,
  getStripStats,
  getP95DurationMs,
  backfillToolCalls,
  checkToolCalls,
  getCacheStats,
  getTokenUsageTotals,
  getTokenUsageHourly,
  getTokenUsageByModel,
  getCacheUsageHourly,
  getCacheUsageTotals,
  // 턴 집계
  listSessionTurns,
  getTurnPromptOrigins,
  getReminderTexts,
  getTurnsBySession,
  getTurnPayloads,
  fillTurnPayloads,
  countTurnsForSession,
  getOrphanRowsBySession,
  // 세션 범위 도구 성능 통계
  getSessionToolStats,
  // 프로젝트 범위 도구 성능 통계 (ADR-004 meta-docs-tool-stats)
  getProjectToolStats,
  listFailedTurns,
  listToolTurns,
  type ToolTurnRef,
  // 타입
  type CreateRequestParams,
  type UpdateRequestParams,
  type RequestFilterOptions,
  type RequestQueryResult,
  type RequestStats,
  type TypeStats,
  type ToolStats,
  type SessionToolStats,
  type ProjectToolStats,
  type HourlyStats,
  type StripStats,
  type CacheStats,
  type TokenUsageTotals,
  type TokenUsageHourRow,
  type TokenUsageByModelRow,
  type CacheUsageHourRow,
  type TurnItem,
  type TurnRef,
  type TurnToolCall,
  type ConversationRow,
} from './queries/request';

// =============================================================================
// Metadata
// =============================================================================

export { getMetadata, setMetadata } from './queries/metadata';

// =============================================================================
// Proxy 통계 (프록시 기록의 시간 합계)
// =============================================================================

export {
  getProxyHourlyStats,
  getProxyHourlyStatsByModel,
  type ProxyHourlyStats,
  type ProxyHourlyStatsByModel,
} from './queries/proxy-stats';

// =============================================================================
// ClaudeEvent CRUD
// =============================================================================

export {
  BATCH_EVENT,
  createEvent,
  getEventsBySession,
  getEventsByType,
  getRecentEvents,
  getEventStats,
  getEventsByTypesInRange,
  getLatestCompactionAt,
  type EventRangeFilter,
  type ClaudeEvent,
} from './queries/event';

// 세션 컨텍스트 압축 이력 — 소비처: server routes/session-compactions.ts
export { getSessionCompactions, type SessionCompaction } from './queries/compaction';

// 지침 문서 주입 현황 (GET /api/instructions/footprint) — system_reminder 블록 파싱 + InstructionsLoaded 집계, 새 테이블 없음
export { copyTest, getRulesAtStart, listLoadedRulePaths, type RuleAtStart } from './queries/rules-at-start';
export {
  getInstructionFootprint,
  parseInstructionBlocks,
  FOOTPRINT_DEFAULT_SESSIONS,
  FOOTPRINT_MAX_SESSIONS,
  FOOTPRINT_DEFAULT_WINDOW_MS,
  type FootprintFilter,
  type FootprintFile,
  type FootprintSummary,
  sliceInstructions,
  type InstructionBlock,
} from './queries/instruction-footprint';

// 허브 실측용 집계 (GET /api/measure/*) — Worker 에서만 부른다(payload 를 모두 푼다)
export {
  getToolResultStats,
  getInstructionLoadStats,
  type MeasureQuery,
  type ToolResultStats,
  type InstructionLoadStats,
} from './queries/hub-measure';
// 실린 지침 문서의 판 (Migration 090)
export { insertDocLoads, listDocLoads, findSkillFile, type DocLoadRow, type DocLoadSource, type DocLoadStatus } from './queries/doc-loads';
export {
  getHookBlockStats,
  listInsertedTexts,
  promptsArchived,
  scanPrompts,
  MEASURE_MAX_EVENTS,
  type HookBlockRow,
  type HookBlockStats,
} from './queries/hub-measure-events';
export { listScheduledTexts, SCHEDULE_LOOKBACK_MS, type ScheduledText } from './queries/scheduled-texts';

// 프로젝트 별칭 — 이름이 바뀐 프로젝트의 이력을 합쳐 조회 (Migration 070, /api/projects/aliases)
export {
  resolveProjectNames,
  projectNameIn,
  canonicalProjectNameExpr,
  listProjectAliases,
  upsertProjectAlias,
  deleteProjectAlias,
  type ProjectAliasRow,
  type UpsertProjectAliasResult,
} from './queries/project-alias';

// 프로젝트 범위 — 대시보드 집계를 한 프로젝트로 좁힘(?project=, 프로젝트 선택 전체 적용)
export { resolveProjectScope, scopeSql, inScope, type ProjectScope } from './queries/project-scope';

export { ranCommands, ranHooks } from './queries/ran-commands';

// 규칙 기반 놓침 판정용 사건 읽기 (HR2, GET /api/docs-health) — 읽기 전용, 저장하지 않음
export {
  listHitRateEvents,
  loadBashCommands,
  listRuleRoots,
  listMetaDocNames,
  listManualOnlyDocNames,
  BASH_DETAIL_MAX,
  type HitRateRange,
  type HitRateEvents,
  type HitRatePromptRow,
  type HitRateSkillRow,
  type HitRateBashRow,
} from './queries/hit-rate/events';

// 여러 세션의 컨텍스트 압축 시각 — 지침 적용 중 판정(문서 건강)
export { listCompactionTimes, type CompactionTime } from './queries/hit-rate/compactions';
export { getTranscriptPath, listReloadedSkills, type CompactionSpan } from './queries/hit-rate/reloads';
export { listEarlierCalls, type EarlierCall } from './queries/hit-rate/earlier-calls';
// 연계 흐름 입력 (5.1 HR4) — 기간 안 Skill·Agent 호출과 부모 호출 ID
export { listCallBatches, listFlowCalls, listFlowTurnInfo, FLOW_EXCERPT_MAX, type BatchedCall, type FlowCallRow, type FlowTurnInfo } from './queries/hit-rate/flow-calls';
// 설명 매칭 놓침 후보 입력 읽기 (HR3a 5.1, 문서 건강 Worker 안) — 읽기 전용, 저장하지 않음
export {
  listMatchPrompts,
  listMatchDocs,
  getMatchDocName,
  listMatchCalls,
  listTurnToolCounts,
  type MatchPromptRow,
  type MatchDocRow,
  type MatchCallRow,
} from './queries/hit-rate/match-inputs';

// 턴 단위 히트 요약 365일(5.1 E4, Migration 080) — 원천은 server hit-rate/judge.ts turns
export {
  upsertTurnHitSummary,
  settleOldMisses,
  listDocTurnUses,
  tellsUse,
  type DocTurnUse,
  hasTurnHits,
  judgeAllAgain,
  listTurnHitSummary,
  listSessionTurnMisses,
  TURN_EXCERPT_MAX,
  type TurnHitSummaryRow,
  type SessionTurnMissRow,
} from './queries/hit-rate/turn-summary';

// 고친 뒤 효과(HR6)·프로젝트 비교(HR5) 읽기 — 내용 이력(079)·사람 턴(078)·턴 요약(080)
export {
  countHumanTurnsByProject,
  humanDaysByProject,
  countDocTurnVerdicts,
  listDocVersionChanges,
  listDocCopies,
  type DocEffectRange,
  type DocVerdictCount,
  type DocVersionChange,
  type DocCopyRow,
} from './queries/hit-rate/doc-effect';

// 놓침 후보 판정 (5.1 HR3a, Migration 083) — 사람 턴 묶음 × 문서, 365일 요약 정리
export {
  upsertDocVerdict,
  deleteDocVerdict,
  listDocVerdicts,
  countJudgedMisses,
  verdictExcerpt,
  MISS_VERDICTS,
  VERDICT_EXCERPT_MAX,
  type MissVerdict,
  type DocVerdictKey,
  type DocVerdictRow,
} from './queries/hit-rate/miss-judgments';

// 마찰 신호 집계 (GET /api/friction) — claude_events 위의 읽기 전용 집계, 새 테이블 없음
export {
  getFrictionSummary,
  summarizeFriction,
  locateRepeatTurns,
  FRICTION_EVENT_TYPES,
  FRICTION_DEFAULT_LIMIT,
  FRICTION_MAX_LIMIT,
  STUCK_STREAK,
  type FrictionFilter,
  type FrictionSummary,
  type FrictionCounts,
  type FrictionSessionRow,
  type FrictionToolRow,
  type FrictionRepeatRow,
  type FrictionRepeatTurnRow,
} from './queries/friction';
export type { FrictionCauseKind, FrictionHint, FrictionRepeatCause } from './queries/friction-cause';

// =============================================================================
// Observability Metrics (UI Redesign Phase 2 — Tier 1+2+3 시각 지표)
// =============================================================================

export {
  // Tier 1
  getModelUsageStats,
  getModelCacheMatrix,
  getSessionContextUsage,
  // Tier 2
  getActivityHeatmap,
  getTurnsPerSession,
  getCompactionSessionCount,
  getActiveSessionCount,
  getAgentCallsPerSession,
  // Tier 3
  getToolCategoryRawCounts,
  getAnomalyTimeSeriesInputs,
  // 옵저빌리티 사이드바 (left-panel-observability-revamp)
  getBurnRateBuckets,
  // 타입
  type ModelUsageRow,
  type ModelCacheMatrixRow,
  type SessionContextUsageRow,
  type ActivityHeatmapRow,
  type TurnsPerSessionRow,
  type ToolCategoryRawRow,
  type AnomalyInputRow,
  type BurnRateBucketRow,
} from './queries/metrics';

// =============================================================================
// Proxy Request CRUD (HTTP 레벨 메트릭)
// =============================================================================

export {
  createProxyRequest,
  getRecentProxyRequests,
  getProxyRequestsBySession,
  type SessionProxyRequestRow,
  countProxyRequestsBySession,
  getProxyRequestsBySystemHash,
  getSystemPromptUsageStats,
  getProxyRequestById,
  getProxyStats,
  getLatestProxyResponseBefore,
  getMaxContextProxyForSession,
  getLatestContextProxyForSession,
  type SessionContextProxyRow,
  // anomaly-bloated-sys (Migration 033/034): 세션 system context 메타 조회
  getSessionSystemContextMeta,
  // ADR-001 P1-E (v23): tool_use_id ↔ api_request_id 정확 매핑
  persistProxyToolUses,
  getProxyToolUseById,
  getProxyResponseByApiRequestId,
  backfillRequestApiRequestIdByToolUse,
  type ProxyRequest,
  type CreateProxyRequestParams,
  type ProxyStats,
  type LatestProxyResponse,
  type ProxyToolUse,
  type ProxyRequestSummary,
  type ProxyRequestSystemRef,
  type ProxySystemUsageStats,
} from './queries/proxy';
export { getActiveProxySessions, type ActiveProxySession, type ActiveProxySessions } from './queries/proxy-active-sessions';
export { USAGE_STALE_MS, getLimitWeek, getUsageLimits, getLimitStates, type LimitState, type UsageLimits, type UsageLimitWindow, type UsageLimitWindowState } from './queries/usage-limits';
export { getCollectionSignals, getRequestAfterSilence, BYPASS_WINDOW_MS, type CollectionSignals } from './queries/collection-signals';

// =============================================================================
// System Prompt Catalog (v22 — content-addressable dedup)
// =============================================================================

export {
  upsertSystemPrompt,
  getSystemPromptByHash,
  listSystemPrompts,
  type SystemPromptRow,
  type SystemPromptSummary,
  type UpsertSystemPromptParams,
  type SystemPromptOrderBy,
} from './queries/system-prompt';

// =============================================================================
// Meta Document Catalog (v24 — Migration 024)
// =============================================================================

// migration-plan §B: SQLite ego BFS (`getMetaFlowEgo` + MetaFlowEgo* 타입) 는
// `@spyglass/storage-graph` 의 `getUnifiedFlow` 로 대체됨. 카탈로그 + aggregate 만 유지.
export {
  upsertMetaDocument,
  markMissingAsDeleted,
  softDeleteBySourceRoot,
  replaceResolutionsForCwd,
  recordMetaDocumentVersion,
  listMetaDocumentVersions,
  type MetaDocumentVersionRow,
  listMetaDocsWithUsage,
  metaDocCallAlias,
  namerOf,
  slashAliases,
  getMetaDocByFilePath,
  countMetaDocs,
  getMetaFlowAggregate,
  type MetaDocType,
  type MetaDocSource,
  type MetaDocumentRow,
  type UpsertMetaDocParams,
  type MetaDocUsageRow,
  type ListMetaDocsFilter,
  type MetaFlowAggregate,
  type MetaFlowFilter,
} from './queries/meta-document';

// =============================================================================
// 모델 한도 (Migration 026 — SSoT for context window mapping)
// =============================================================================

export {
  getAllModelLimits as getAllModelLimitsFromDb,
  getObservedMaxContextForModel,
  type ModelLimitRow,
} from './queries/model-limits';

// =============================================================================
// 모델 한도 추론 (T02 선반출 — 헤더/suffix 우선순위 + 시드·관측 결합 정책)
// raw `getAllModelLimitsFromDb`(위)와 달리 추론 wrapper. 소비처: metrics, routes/sessions.
// =============================================================================

export {
  getModelMaxTokens,
  getAllModelLimits,
  invalidateModelLimitsCache,
  DEFAULT_MAX_TOKENS,
  EXTENDED_MAX_TOKENS,
} from './domain/model-limits';
export { talkBasis, type BasisCall, type TalkBasis } from './queries/usage/context-basis';
export { fileState } from './runtime/file-state';
export { projectRoot } from './runtime/project-root';

// =============================================================================
// Anomaly Thresholds (T02 선반출 — Migration 033 bloated-sys / agent-spike 임계 정책)
// 소비처: metrics/calculators/anomaly, cli/analyze.
// =============================================================================

export {
  getAnomalyThresholds,
  getAllAnomalyThresholds,
  invalidateAnomalyThresholdsCache,
  DEFAULT_ANOMALY_THRESHOLDS,
  type AnomalyThresholds,
} from './queries/anomaly-thresholds';

// =============================================================================
// Retention 정책 (SQLite + Graph 공통 SoT — packages/storage-graph 도 본 모듈 참조)
// =============================================================================

export {
  DEFAULT_RETENTION_DAYS,
  getRetentionDays,
  getRetentionCutoffTs,
  getArchiveDays,
  getArchiveCutoffTs,
  DEFAULT_RAW_LOG_RETENTION_DAYS,
  getRawLogRetentionDays,
  getRawLogRetentionCutoffTs,
  DEFAULT_SUMMARY_RETENTION_DAYS,
  getSummaryRetentionDays,
} from './runtime/retention';

// =============================================================================
// Archive/ELK Layer (roadmap Phase 5-7) — archive_index CRUD + Hot/Archive 병합 라우터
// =============================================================================

export {
  insertArchiveIndexRows,
  archiveHasRowsInRange,
  getArchiveIndexRows,
  deleteArchiveIndexByFile,
  queryPartitioned,
  FileArchiveStore,
  getOldestUnflushedTs,
  floorToUtcDay,
  computeSafeArchiveTs,
  archiveOldData,
  archiveOldStats,
  archiveProxyBodies,
  MANIFEST_ARCHIVED,
  type ProxyBodyArchiveResult,
  statsHourlyUnionSource,
  deleteExpiredArchive,
  getArchiveDir,
  loadArchiveRows,
  type ArchiveIndexRow,
  type ArchiveIndexQuery,
  type PartitionedQuery,
  type ArchiveStore,
  type ArchiveResult,
  type ArchiveOptions,
  type StatsArchiveResult,
  type StatsArchiveOptions,
  type ArchiveGcResult,
} from './archive';

// 디스크 가드 (서버 diag-log·maintenance + hook 이 동일 임계치 참조하는 SoT)
export {
  DEFAULT_DISK_MIN_FREE_MB,
  DEFAULT_DISK_WARN_FREE_MB,
  getDiskMinFreeBytes,
  getDiskWarnFreeBytes,
  getDiskFreeBytes,
  getDiskStatus,
  shouldSuppressNonEssentialWrites,
} from './runtime/disk-space';
export type { DiskStatus, DiskSpaceReport } from './runtime/disk-space';

// 그래프 반영이 끝난 outbox 정리 (일일 정리)
export { pruneFlushedOutbox } from './queries/outbox-prune';

// VACUUM 전략 SSoT — 일일 정리와 1회성 이관 직후 회수에서 쓴다.
export { rebuildStatsHourly, statsHourlyDiffers } from './queries/stats/build-aggregate';
export { firstStepSize, nextStepSize } from './runtime/lock-step';
export { isFileDenied, openForWrite } from './runtime/open-for-write';
export { runVacuumMaintenance, type VacuumResult, type VacuumAction } from './runtime/vacuum';

// 정보성 콘솔 출력 게이트 (server·storage-graph·meta-docs 가 동일 스위치를 보는 SSoT)
export { isVerboseLogging, logVerbose } from './runtime/log';

// =============================================================================
// At-rest 컬럼 암호화 (R3) — AES-256-GCM + payload_algo 분기 codec SSoT
// 소비처: 본문 컬럼(payload/content) 쓰기·읽기 전 경로. 기본 OFF(옵트인).
// =============================================================================

export {
  isEncryptionEnabled,
  resolveEncryptionKey,
  generateKey,
  parseKeyBase64,
  encryptBytes,
  decryptBytes,
  defaultKeyFilePath,
  type ResolveKeyOptions,
} from './crypto';

export {
  encodeText,
  decodeText,
  encodeBlob,
  decodeBlob,
  type PayloadAlgo,
} from './payload-codec';

export {
  getActiveKey,
  shouldEncrypt,
  resetEncryptionRuntime,
} from './runtime/encryption';

// =============================================================================
// CAS Artifact Layer (roadmap Phase 2) — 청크 분해/재조립 + content-addressed 저장
// 소비처: proxy payload 쓰기(persist) / 읽기(reconstructProxyPayloadText).
// =============================================================================

export {
  splitConversation,
  joinConversation,
  sha256HexBytes,
  SqliteArtifactStore,
  type SplitConversation,
  type ArtifactStore,
  type ArtifactRef,
} from './artifacts';

export {
  reconstructProxyPayloadText,
  storeProxyPayloadChunks,
  backfillProxyPayloadToCas,
  MANIFEST_CHUNKS,
  parseManifest,
  type ReconstructedPayload,
  type BackfillCasOptions,
  type BackfillCasResult,
} from './queries/proxy-payload';

// system_reminder 원문 CAS 저장·복원·1회 이관 (Migration 075)
export {
  storeSystemReminder,
  loadSystemReminderTexts,
  resolveSystemReminders,
  migrateSystemRemindersToCas,
} from './queries/system-reminder';

// 용량 불변식 — TEXT/BLOB 컬럼 정책 레지스트리와 실측 위반 검사
export {
  CONTENT_COLUMNS,
  listContentColumns,
  checkContentColumnLimits,
  type ContentPolicy,
  type ContentColumnViolation,
} from './content-columns';

export {
  backfillTextPayloads,
  type TextBackfillOptions,
  type TextBackfillResult,
  type TextBackfillTableResult,
} from './queries/backfill-text-payloads';

export { getCasStats, type CasStats } from './queries/cas-stats';

// 가리기 고정 별칭 번호 — 세션 alias_no 는 sessions 행에, 프로젝트는 이 Map 으로 (4.17 E5, Migration 081)
export { assignSessionAliasNumbers, projectAliasNumbers } from './queries/alias-numbers';

// 수집기 자기 진단 원천 수 — API 429·5xx, 한도 헤더 읽기 (4.17 F11, GET /api/status diagnostics)
export {
  API_WINDOW_MS,
  LIMIT_HEADER_WINDOW_MS,
  getCollectorDiagnosticCounts,
  type CollectorDiagnosticCounts,
} from './queries/collector-diagnostics';

// 허브 연동 요약 — 서브에이전트 종류 × 실제 모델 사용량 (GET /api/stats/subagents)
// + 세션 상세 칩에 붙일 실행별 실제 사용량 (GET /api/sessions/:id/subagent-usage)
export {
  getSessionSubagentRuns,
  getSubagentUsage,
  modelTier,
  parseModelTier,
  type ModelTier,
  type SessionSubagentRun,
  type SubagentUsageOptions,
  type SubagentUsageRow,
} from './queries/stats/subagent-usage';

// 허브 연동 요약 — 세션 × 일자 토큰 합계 (GET /api/stats/sessions/daily, 원천 usage_by_session_hour)
export {
  getSessionDailyStats,
  isValidTimeZone,
  type SessionDailyOptions,
  type SessionDailyRow,
  type SessionDailyModel,
} from './queries/stats/session-daily';

// 허브 연동 요약 — 스킬·에이전트·명령 호출/실패 (stats_meta_usage_hourly, GET /api/meta-docs/usage/daily)
export {
  recordMetaUsageFailure,
  metaUsageFailureTarget,
  metaUsageTarget,
  backfillMetaUsageFailures,
  getMetaUsageDaily,
  type MetaUsageKind,
  type MetaUsageDailyOptions,
  type MetaUsageDailyRow,
} from './queries/stats/meta-usage';
