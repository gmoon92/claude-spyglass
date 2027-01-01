/**
 * talk-sent.ts — 내 요청 하나에 딸려 Claude 가 받은 글(K19). GET /api/proxy-requests/first · /:id/sent 의 답
 *
 * 이름과 크기를 먼저 주고 전문은 하나씩 준다. 보낸 글은 바뀌지 않으므로 같은 호출은 다시 읽지 않아도 된다.
 * 크기는 가리기 전의 UTF-8 바이트다. 이미지와 나중에 불러오는 도구는 들지 않는다.
 * 가리기를 켜면 화면이 숨길 글: SentPart 의 name, SentText 의 text.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */
import type { TalkTurnStep } from './talk-asks';

/** GET /api/proxy-requests/first?session_id=&turn_id= — 그 요청의 첫 본체 호출. turn_id 가 없으면 마지막 요청이다. */
export interface FirstCall {
  /** 모르는 요청이면 null. nth 는 몇 번째 요청인가(1부터). */
  turn: { id: string; nth: number } | null;
  /** 사용량 수집을 거치지 않은 요청이면 null. */
  callId: string | null;
}

export type SentKind =
  /** 항상 포함되는 글: 기본 안내, 도구 설명, 규칙 파일 하나, 스킬 설명 */
  | 'guide' | 'tools' | 'file' | 'skills'
  /** 내 요청 하나, 도구가 돌려준 것 하나 */
  | 'ask' | 'result'
  /** 나머지: Claude 의 답, 생각 과정, 도구에 넣은 값, 기타 안내 */
  | 'answers' | 'thinking' | 'inputs' | 'others';

export interface SentPart {
  /** 전문을 물을 때 쓴다. */
  id: string;
  kind: SentKind;
  /** 규칙 파일의 경로, 요청의 첫 줄, 도구가 한 일의 이름. 나머지 종류는 null. */
  name: string | null;
  /** 도구 응답이 어떤 일의 것인가. */
  step: TalkTurnStep['kind'] | null;
  bytes: number;
}

export interface SentGroup { group: 'always' | 'asks' | 'results' | 'rest'; bytes: number; parts: SentPart[] }

/** GET /api/proxy-requests/:id/sent — 글이 지워졌으면 groups 가 비어 있다. 네 묶음의 차례는 늘 같다. */
export interface SentResponse { bytes: number; images: number; groups: SentGroup[] }

/** GET /api/proxy-requests/:id/sent?part= — 여러 글을 모은 줄은 새것부터 잇는다. more 는 자르고 남은 글자 수. */
export interface SentText { text: string; more: number }
