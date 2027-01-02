/**
 * @spyglass/types — server/TUI/web 공통 데이터 contract.
 *
 * 대부분 TS 타입 선언. 예외로 모든 패키지가 공유해야 하는 작은 런타임 SSoT 두 가지를 둔다:
 *   cors.ts(허용 origin), config/(설정 — application.yml·도메인별 선언·로더)와 그 호환층 settings.ts.
 *
 * 사용처:
 *   - packages/server: server/domain/request-normalizer.ts가 이 타입을 import + re-export
 *   - packages/tui: types.ts가 NormalizedRequest를 직접 import
 *   - packages/web: JSDoc `@typedef` import로 IDE 힌트 (런타임 비의존)
 *
 * 변경 정책:
 *   타입 추가/변경은 이 패키지에서만 한다 (SRP — 변경 이유 단일성).
 *   server·TUI는 import만 하므로 단일 변경에 자동 동기화.
 */

export type {
  RequestType,
  RequestRow,
  RequestSubType,
  TrustLevel,
  EventPhase,
  NormalizedRequest,
  BloatedSysField,
  AgentSpikeField,
  SpikeField,
  LoopField,
  SlowField,
} from './request';

export type { NormalizedTurnItem } from './turn';

export type { Session, SessionLiveState } from './session';

// 업데이트 흐름 계약 — GET /api/version 의 update 묶음(서버 판정 packages/server/src/update/decide.ts).
export type {
  UpdateInfo,
  UpdateState,
  UpdateAction,
  UpdatePhase,
  UpdateFailReason,
  UpdateBlockedReason,
  UpdatePending,
} from './update';

// i18n contract — server/tui/web가 공통으로 사용하는 언어 타입 + 상수.
// 런타임 함수(resolveLang/isLang)와 상수(LANG_META/SUPPORTED_LANGS/DEFAULT_LANG)를 포함하므로
// 'export type'이 아닌 일반 'export'를 사용한다.
export type { Lang, LangMeta } from './i18n';
export { SUPPORTED_LANGS, DEFAULT_LANG, LANG_META, isLang, resolveLang } from './i18n';
export { REPO_URL, releaseNotesUrl } from './release-notes';

// CORS contract — origin 허용 판단 + 응답 헤더 생성 SSoT (metrics/server 공통 소비).
// i18n 과 동일하게 런타임 함수를 포함하므로 일반 'export'.
export {
  resolveAllowedOrigin,
  corsHeaders,
  corsHeadersForOrigin,
  withCorsHeaders,
  applyCorsHeaders,
  preflightResponse,
} from './cors';

// 이 서버가 받는 주소 — Host 검사(DNS rebinding)·Origin 허용의 공통 기준.
export {
  registerServedEndpoints,
  resetServedEndpoints,
  servedPorts,
  isServedHostname,
  isServedAddress,
} from './served-endpoints';

// 설정 — 새 구조(config/: application.yml + 도메인별 선언 + 로더). 소비 코드는 config.<domain>.<name> 을 쓴다.
export {
  config,
  configDefaults,
  configRaw,
  type AppConfig,
  type RawAppConfig,
  CONFIG_ROOT,
  CONFIG_DOMAINS,
  CONFIG_PROPERTIES,
  configPropertyByKey,
  configPath,
  envNameForPath,
  defineConfigDomain,
  configHome,
  configFilePath,
  configFileError,
  ignoredConfigKeys,
  legacyPropertiesPath,
  parseConfigYaml,
  readConfigFile,
  readLegacyProperties,
  resetConfigCache,
  resolveProperty,
  renderConfigTemplate,
  ensureConfigFile,
  type ConfigValueType,
  type ConfigPropertyDef,
  type ConfigDomainDef,
  type ConfigProperty,
  type ResolvedProperty,
  type EnsureConfigFileResult,
} from './config';

// 설정 호환층 — 옛 이름(SPYGLASS_PORT 등)을 키로 받는 기존 API. 정의·해석은 config/ 에 있다.
export {
  DEFAULT_SPYGLASS_PORT,
  SETTINGS,
  settingsFilePath,
  parseProperties,
  readSettingsFile,
  resetSettingsCacheForTests,
  resolveSetting,
  setting,
  settingInt,
  settingFlag,
  settingsEnv,
  describeSettings,
  spyglassBaseUrl,
  type SettingDef,
  type SettingDescription,
  type SettingKey,
  type SettingSource,
} from './settings';

// 문서 목록 응답 줄이기 — server 가 묶고 web 이 푼다
export { packHealthDocs, packSources, unpackHealthDocs, unpackSources } from './packed-strings';
export type { DocSource, PackedDocs } from './packed-strings';
// 빌트인·플러그인 정의 판정 — 카탈로그·문서 건강 공용(단일 출처)
export { BUILTIN_AGENTS, BUILTIN_SKILLS, isExternalDocName } from './external-docs';
export { keepNewReminderBlocks } from './system-reminder';
export { HIDDEN, hideAndCut, hideLines, hideSecrets, hideSecretValue, isSecretName } from './hide-secrets';
export { hideFields, mcpDetail } from './hide-fields';
export type { HideOptions } from './hide-fields';
// 사람 글에 붙은 도구 알림 걷기 — 출처 분류·매칭(server)과 판정 발췌(storage) 공용(단일 출처)
export { ORCA_NUDGE_RE, stripToolNotices } from './tool-notices';
// 문서 건강 계산 제한 시간 — Worker 제한(server)과 화면 대기(web) 공용(단일 출처)
export { DOCS_HEALTH_COMPUTE_TIMEOUT_MS } from './docs-health';

export { lastWeekOf, type LastWeek } from './week';
export type { TopAsk, TopAsksResponse } from './top-asks';
export type { LongTalk, LongTalksResponse } from './long-talks';
export type { ToolCall, ToolCallsResponse } from './tool-calls';
export type { DocAround, DocLink, DocNear, DocNearSide, DocPairs, PairDoc } from './doc-pairs';
export { weekLimitOf } from './picture';
export { FOG_FROM, LOW_FROM, lowOf, RAIN_FROM, seasonOf, skyAt, STUCK_GROUP_MS } from './weather';
export type { Season, Sky, StuckRun } from './weather';
export type {
  AskSum, AsksWhole, AskWhy, DayAlive, DayAsk, DayAsks, DayDay, DayDays, DayHour, DayHours, DayPicture, DayRewind, DayRewindAnswer, DayTalks, DayUsed, DocAsk, DocAsks, DocCalledAsk, DocRuns, DocDay,
  DocDays, DocRow, LoadedFile, PictureFrame, PictureMark, PictureScale, ClearMark, TalkMark, RewindAsk, RewindStep, TalkCell, TalkCompaction, TalkMini, TalkMiniCell, TalkMinis, TalkOneTurn, TalkShape, ToolErrorCounts, ToolErrors, ToolTurn,
  WeekLimit, WeekLimitSource,
} from './picture';

export { FIND_KINDS, type FileEdit, type FileHistoryResponse, type FindKind, type FindResponse, type FindRow, type FoundOne } from './find';
export { codeLine, isTellingLine, type CodeChange, type CodeCommitResponse, type CodeEdit, type CodeFileResponse, type CodeHit, type CodeLineResponse, type CodeText } from './code-history';
export type { Repeat, RepeatedAsk, RepeatsResponse } from './repeats';
export type { AgainAsk, AgainDoc, AgainDocChoice, AgainDoor, AgainHit, AgainOne, AgainPath, AgainResponse, AgainRow } from './again';
export { AGAIN_ASK_OPENERS } from './again';
export type { HookRow, HookSlow, HookTimes, HookToolsAnswer, HookToolsAt, ServerTool, ToolServer } from './hook-tools';
export type { ContextBasis, ContextWhy } from './context';
export type { Talk, TalkFolds, TalkGroup, TalkSort, TalksResponse } from './talks';
export type { TalkFile, TalkFileSavedResponse, TalkFilesResponse } from './talk-files';
export type { CacheBreak, SavingCause, SavingCell, SavingItem, SavingPart, TalkSavings } from './talk-savings';
export type { FirstCall, SentGroup, SentKind, SentPart, SentResponse, SentText } from './talk-sent';
export type { AskDid, TalkAsk, TalkAsksResponse, TalkDidResponse, TalkLengthResponse, TalkRawResponse, TalkReads, TalkStep, TalkStepBody, TalkStepPart, TalkStepsResponse, TalkSubagentRun, TalkSubagents, TalkTool, TalkToolTurn, TalkToolTurns, TalkTools, TalkTurn, TalkTurnStep, TurnAsk, TurnEnd } from './talk-asks';
export type { ComputerProgram, ComputerTalk, ComputerTalkState, ThisComputer } from './this-computer';
export { longResting } from './this-computer';
export type { Trim, TrimBranch, TrimDone, TrimItem, TrimKind, TrimLeftOut, TrimSaves, TrimTalk, TrimTwig, TrimWhy } from './trim';
export type { NowAwayKind, NowFinished, NowLeft, NowLeftResponse, NowResponse, NowRunning, NowWaiting, TalkState } from './now';
// SSE 핑 간격(server)과 조용해진 연결을 버리는 규칙(web·tui) 공용(단일 출처)
export { createSilenceCheck, SSE_PING_MS, SSE_SILENCE_MS, type SSELine } from './sse';
// 바뀐 턴만 받아 합치기 — 화면(web)이 쓰고 server 시험이 계약을 고정한다
export { mergeChangedTurns } from './changed-turns';
export type { LimitWeek, LimitWeekPoint } from './limit-week';
