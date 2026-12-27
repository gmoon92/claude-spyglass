/**
 * hook 모듈 — 훅이 보낸 발생 시각·식별자(요청 헤더) 읽기
 *
 * 왜 있나: 서버가 밀리면 훅 이벤트가 늦게 처리된다(실측 최대 555초). 저장 시각을 처리한 때로 찍으면 그만큼 틀리므로,
 *  수집 훅(hooks/spyglass-collect.sh)이 이벤트가 난 시각을 헤더로 보낸다. 식별자는 같은 이벤트를 다시 받았을 때
 *  두 번 저장하지 않는 데 쓴다.
 *
 * 헤더가 없거나(옛 훅) 시계가 어긋난 값(받은 시각보다 미래, 하루 넘은 과거)이면 받은 시각을 쓴다 — 전과 같은 동작이다.
 *
 * 외부 노출: readEventStamp, isStoredRequest
 * 호출자: http-entry.ts handleHookHttpRequest(/collect), events.ts eventsCollectHandler(/events)
 */

import type { Database } from 'bun:sqlite';

/** 훅 스크립트와 같아야 하는 헤더 이름. */
export const EVENT_TIME_HEADER = 'x-spyglass-event-time';
export const EVENT_ID_HEADER = 'x-spyglass-event-id';

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const EVENT_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

export interface EventStamp {
  /** 이벤트가 난 시각(ms). 헤더를 쓸 수 없으면 받은 시각. */
  at: number;
  /** 훅이 붙인 식별자. 없거나 형식이 틀리면 null. */
  eventId: string | null;
}

export function readEventStamp(headers: Headers, receivedAt: number): EventStamp {
  const time = headers.get(EVENT_TIME_HEADER) ?? '';
  const sentAt = /^\d{13}$/.test(time) ? Number(time) : NaN;
  const age = receivedAt - sentAt;
  const id = headers.get(EVENT_ID_HEADER) ?? '';
  return {
    at: age >= 0 && age <= MAX_AGE_MS ? sentAt : receivedAt,
    eventId: EVENT_ID_PATTERN.test(id) ? id : null,
  };
}

/** 이 식별자로 이미 저장한 requests 행이 있나. 행 id 는 `<종류>-<식별자>` 다(handlers/_shared.ts makeRequestId). */
export function isStoredRequest(db: Database, eventId: string): boolean {
  return db.query(
    `SELECT 1 FROM requests WHERE id IN ('pre-' || ?1, 'tool-' || ?1, 'prompt-' || ?1, 'sys-' || ?1) LIMIT 1`,
  ).get(eventId) !== null;
}
