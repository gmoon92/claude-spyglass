/**
 * Session 모델 — server/TUI/web 공통.
 *
 * DB 스키마(storage/src/schema.ts)와 1:1 매핑.
 * 이 슬롯에 두는 이유: TUI가 server response shape을 복제하지 않도록 하기 위함.
 */

/**
 * 세션 라이브 상태 — 서버 단일 결정.
 *
 *  - 'live'  : ended_at NULL + 최근 STALE_THRESHOLD 이내 visible 활동
 *  - 'stale' : ended_at NULL + 최근 활동 없음 (SessionEnd 누락 의심)
 *  - 'ended' : ended_at IS NOT NULL (정상 종료)
 *
 * 정의는 storage/queries/session/_shared.ts(LIVE_STALE_THRESHOLD_MS,
 * buildLiveStateColumn) SSoT. 클라이언트는 이 필드 분기만 한다 — 자체 시각으로
 * 재계산 금지.
 */
export type SessionLiveState = 'live' | 'stale' | 'ended';

/**
 * 세션 엔티티 타입 (DB row 1:1 + derive).
 */
export interface Session {
  id: string;
  project_name: string;
  started_at: number;
  ended_at: number | null;
  total_tokens: number;
  /** 5.2: /api/sessions* 응답 derived — 세션 보관 기록 전체의 비용 무게(usageWeight, 홈 비싼 세션과 같은 값). 옛 서버면 없음. */
  usage_weight?: number;
  created_at?: number;
  /** v22+: 첫 prompt 페이로드 (사이드바 미리보기용) */
  first_prompt_payload?: string | null;
  /** v22+: 마지막 활동 시각 (Stop 훅 또는 마지막 request) */
  last_activity_at?: number | null;
  /** v(이번)+: 서버가 결정한 라이브 상태. /api/sessions* 응답 derived 컬럼. */
  live_state?: SessionLiveState;
  /** ORCA_TERMINAL_HANDLE — 세션 ↔ Orca 터미널 연결 키(수집 훅이 hub_env 로 전달). 태그 없으면 null/미존재. */
  orca_terminal?: string | null;
  /** CLAUDE_HUB_SESSION_ROLE('main'|'worker'). 태그 없으면 null/미존재 = 허브 태그 없는 세션. */
  hub_role?: string | null;
}
