/**
 * features/settings/index.ts — settings feature 진입점
 *
 * 설정 한 장(SettingsSheet) + 페칭 + 타입/로직 barrel.
 *   - 화면: SettingsSheet — 버전 줄 / 연결 상태 / 진단 정보(탭 없음)
 *   - 줄 판정: lib/status-api(상태 API 공용 타입·훅) + sheet-logic, 고치기: fix-actions, 진단 정보: diagnostic-info
 *   - 페칭: useAsyncResource + hooks-api(diag/hook/logs) + graph-api(graph/sqlite/proxy/install SSE)
 *   - 순수 로직: logic.ts(상태/헬스 결정), types.ts(/api/settings/* web-local contract)
 *
 * 공용 leaf(components/settings)와 use-settings-diag 를 전 탭 재사용한다(SSoT, 아키텍처 §1.1).
 *
 * @module features/settings
 */
export { SettingsSheet, SETTINGS_SECTION_IDS, type SettingsSheetProps } from './SettingsSheet';

export { useAsyncResource, type AsyncState, type AsyncStatus } from './use-settings-diag';
export { fetchDiag, fetchLogs, hookApply, hookPreview, hookRestore } from './hooks-api';
export {
  fetchGraphDbStatus,
  ladybugInstallStream,
  consumeInstallStream,
  parseSseBuffer,
  fetchSqliteInfo,
  fetchProxySnippet,
  fetchProxyStatus,
  proxyInstall,
  proxyRestore,
} from './graph-api';

export * from './types';
export * from './logic';
