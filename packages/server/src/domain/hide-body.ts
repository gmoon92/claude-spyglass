/**
 * domain/hide-body.ts — 화면으로 나가는 답에서 비밀번호와 키의 값을 가린다
 *
 * 글자 값에만 건다. 비밀 이름의 칸이면 값이 어떤 글이든 가린다(types hide-fields.ts). 칸 이름, 수, 모양은 그대로이고 받은 것은 고치지 않는다. 쌓인 기록과 찾기, 묶기는 원문 그대로다.
 * 큰 세션의 답은 같은 글(시스템 글, 리마인더)을 턴마다 되풀이하고 새 기록이 올 때마다 다시 나간다. 한 번 본 긴 글은 기억해 다시 살피지 않는다.
 *
 * 호출 흐름: routes/_shared.ts jsonResponse · routes/sessions.ts turnsResponse · sse.ts broadcastUpdate
 */
import { hideFields, hideSecrets } from '@spyglass/types';

/** 이보다 짧은 글은 찾아보는 것보다 그냥 살피는 것이 빠르다. */
const REMEMBER_FROM = 256;
/** 기억하는 글의 글자 수. 절반만 써도 아주 긴 대화 하나가 다 든다. */
const REMEMBER_MAX = 16_000_000;

/** 본 글 → 가린 글. 절반이 차면 앞의 절반을 버린다. */
let recent = new Map<string, string>();
let older = new Map<string, string>();
let size = 0;

function hideText(text: string): string {
  if (text.length < REMEMBER_FROM) return hideSecrets(text);
  const seen = recent.get(text);
  if (seen !== undefined) return seen;
  const hidden = older.get(text) ?? hideSecrets(text);
  if (size + text.length > REMEMBER_MAX / 2) {
    older = recent;
    recent = new Map();
    size = 0;
  }
  recent.set(text, hidden);
  size += text.length;
  return hidden;
}

/** 가릴 것이 없으면 받은 것을 그대로 돌려준다. 있으면 그 길의 것만 새로 만든다. numbers 면 비밀 칸의 수도 가린다. */
export function hideBody<T>(value: T, numbers = false): T {
  return hideFields(value, { hideText, numbers });
}
