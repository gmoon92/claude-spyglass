/**
 * hook 모듈 — sessions 테이블 관리
 *
 * 책임:
 *  - 세션 INSERT OR IGNORE (FK 제약 보장)
 *  - sessions.total_tokens 는 storage 트리거(076)가 다시 계산 — 여기서는 더하지 않는다
 *  - 인메모리 활성 세션 캐시 (DB SELECT 비용 절감)
 *
 * 외부 노출 안 함 (handler/persist에서만 사용):
 *  - ensureSession(db, payload)            : 세션 존재 보장
 *  - updateSessionTotalTokens(db, payload) : 아무것도 하지 않음(트리거가 계산, 호환 위해 남김)
 *
 * 호출자:
 *  - handler.ts (processHookEvent): 매 요청 시 ensureSession 호출
 *  - handler.ts (processHookEvent): saveRequest 성공 후 updateSessionTotalTokens
 *  - events.ts (saveAssistantResponse): Stop 응답 INSERT 전 ensureSession
 *    (세션 행이 유실된 상태에서 Stop 이 먼저 오면 requests FK 위반으로 응답이 유실되던 문제 방지)
 *
 * 의존성:
 *  - @spyglass/storage: createSession, getSessionById
 */

import type { Database } from 'bun:sqlite';
import { createSession, getSessionById } from '@spyglass/storage';
import type { NormalizedHookPayload } from './types';

/**
 * project_name 파생 SSoT.
 *
 *  1. projectRoot(훅이 git 으로 구한 저장소 루트)가 있으면 그 마지막 경로 세그먼트 — 하위 폴더·워크트리에서
 *     세션을 열어도 같은 프로젝트로 묶인다.
 *  2. 없으면(git 저장소가 아니거나 옛 훅) cwd 의 마지막 경로 세그먼트, 그것도 없으면 'unknown'.
 *
 * /collect(http-entry)와 /events(Stop) 경로가 같은 규칙으로 세션을 생성하도록 한 곳에 둔다.
 * 세션 생성 때 한 번만 정해지고 이후 바뀌지 않는다(ensureSession 의 INSERT OR IGNORE) — 기존 세션 행은 그대로다.
 */
export function projectNameFromCwd(
  cwd: string | null | undefined,
  projectRoot?: string | null,
): string {
  const fromRoot = projectRoot ? projectRoot.split('/').filter(Boolean).pop() : undefined;
  if (fromRoot) return fromRoot;
  return cwd ? cwd.split('/').pop() || 'unknown' : 'unknown';
}

/**
 * 활성 세션 캐시 (메모리).
 * - getSessionById SELECT 비용 절감용
 * - 서버 재시작 시 비워지지만 INSERT OR IGNORE로 안전하게 재구축됨
 */
const activeSessions = new Set<string>();

/**
 * 세션 확인 및 생성 (idempotent).
 *
 * 흐름:
 *  1. 인메모리 캐시 히트 → DB 실제 존재 검증 (스테일 캐시 보호)
 *  2. INSERT OR IGNORE: 이미 있으면 무시, 없으면 생성 → 항상 DB에 세션 존재
 *  3. 성공 시 캐시에 추가
 *
 * @returns true: 세션이 DB에 존재 (생성 또는 기존)
 *          false: 생성 실패 (FK 오류 가능성, 호출 측이 요청 거부)
 */
export function ensureSession(
  db: Database,
  payload: Pick<NormalizedHookPayload, 'session_id' | 'project_name' | 'timestamp'>,
): boolean {
  const { session_id, project_name, timestamp } = payload;

  // 인메모리 캐시 히트: DB에도 실제 존재하는지 검증
  if (activeSessions.has(session_id)) {
    if (getSessionById(db, session_id)) return true;
    activeSessions.delete(session_id); // 스테일 캐시 제거
  }

  try {
    // INSERT OR IGNORE: 동시 요청·서버 재시작에도 FK 오류 없음
    createSession(db, {
      id: session_id,
      project_name,
      started_at: timestamp,
      total_tokens: 0,
    });
    activeSessions.add(session_id);
    return true;
  } catch (error) {
    console.error('[Collect] Failed to ensure session:', error);
    return false;
  }
}

/**
 * 세션 토큰 갱신 — 지금은 아무것도 하지 않는다.
 *
 * sessions.total_tokens 는 storage 이주 076 의 트리거가 행이 바뀔 때마다 토큰 단일 출처 정의
 * (프록시 실측 우선, 훅은 같은 응답 한 번, 캐시 포함, prompt 행 제외)로 다시 계산한다(ux-clarity 결정1·D-23).
 * 예전처럼 여기서 입력+출력을 더하면 트리거 값 위에 두 번 더해진다. 호출부(processor)는 그대로 둔다.
 */
export function updateSessionTotalTokens(_db: Database, _payload: NormalizedHookPayload): void {
  // 의도적으로 비움 — 위 설명.
}
