/**
 * status-fixture.ts — 설정 한 장 테스트용 상태 데이터
 *
 * 계약 예시(test-support/status-fixture STATUS_FIXTURE)를 공용 parseStatus 로 읽은 값. withItem 으로 한 항목만 바꿔 쓴다.
 */
import { parseStatus, type StatusItem, type StatusPayload } from '../../../lib/status-api';
import { STATUS_FIXTURE } from '../../../test-support/status-fixture';

export const STATUS_EXAMPLE: StatusPayload = parseStatus(structuredClone(STATUS_FIXTURE))!;

/** 같은 id 항목의 level·reason·detail 일부를 바꾼 사본. */
export function withItem(
  id: StatusItem['id'],
  patch: { level?: StatusItem['level']; reason?: string; detail?: Record<string, unknown> },
  base: StatusPayload = STATUS_EXAMPLE,
): StatusPayload {
  return {
    ...base,
    items: base.items.map((it): StatusItem =>
      it.id === id
        ? { ...it, ...(patch.level ? { level: patch.level } : {}), ...(patch.reason ? { reason: patch.reason } : {}),
            detail: { ...it.detail, ...(patch.detail ?? {}) } }
        : it,
    ),
  };
}

/** { success, data } 봉투 — fetch 목 응답 본문. */
export function envelope(data: StatusPayload): string {
  return JSON.stringify({ success: true, data });
}
