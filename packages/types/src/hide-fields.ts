/**
 * hide-fields.ts — 객체에 담긴 비밀번호와 키를 칸의 이름까지 보고 가린다
 *
 * 값만 보아서는 { password: '…' } 의 값이 비밀인지 모른다. 비밀 이름의 칸에 든 글과 글의 목록, { name, value } 쌍의 value,
 * 비밀 이름 아래 객체의 value 를 가린다. 나머지 글은 hideText 가 본다.
 * 비밀 이름 아래의 그 밖의 칸과 수는 그대로 둔다 — 대화 번호나 프로젝트 이름을 칸 이름으로 쓰는 답이 있어 그 수가 사라진다.
 * 도구에 넣은 것을 그대로 주는 답만 numbers 로 수까지 가린다.
 *
 * 의존성: hide-secrets. 호출자: server domain/hide-body.ts · hook/tool-detail.ts, storage queries/again/ask.ts · request/mcp-detail.ts
 */
import { HIDDEN, hideAndCut, hideSecrets, hideSecretValue, isSecretName } from './hide-secrets';

export interface HideOptions {
  /** 비밀 이름이 없는 글 하나를 가리는 함수 */
  hideText?: (text: string) => string;
  /** 비밀 이름의 칸에 든 수도 가린다 */
  numbers?: boolean;
}

/** 답 하나에 같은 이름이 수천 번 온다. 이름은 몇백 가지지만 기록에서 온 것도 있어 끝을 둔다. */
const NAMES_MAX = 5_000;
const names = new Map<string, boolean>();
function isSecret(name: string): boolean {
  const known = names.get(name);
  if (known !== undefined) return known;
  const secret = isSecretName(name);
  if (names.size < NAMES_MAX) names.set(name, secret);
  return secret;
}

/** 이 칸의 값을 비밀로 만드는 이름. 비밀이 아니면 ''. under 는 이 객체를 담은 비밀 칸의 이름이다. */
function secretOf(owner: Record<string, unknown>, key: string, under = ''): string {
  if (isSecret(key)) return key;
  if (key !== 'value') return '';
  const name = owner.name ?? owner.key;
  return typeof name === 'string' && isSecret(name) ? name : under;
}

/** 가릴 것이 없으면 받은 것을 그대로 돌려준다. 있으면 그 길의 것만 새로 만든다. */
export function hideFields<T>(value: T, options: HideOptions = {}): T {
  const { hideText = hideSecrets, numbers = false } = options;
  /** secret 은 이 값을 비밀로 만드는 이름. 객체의 안으로는 value 칸까지만 이어진다. */
  const hide = (v: unknown, secret: string): unknown => {
    if (typeof v === 'string') {
      const shown = secret === '' ? v : hideSecretValue(secret, v);
      return shown === v ? hideText(v) : shown;
    }
    if (typeof v === 'number') return numbers && secret !== '' && !/token/i.test(secret) ? HIDDEN : v;
    if (v === null || typeof v !== 'object') return v;
    const list = Array.isArray(v);
    const owner = v as Record<string, unknown>;
    let copy: Record<string, unknown> | null = null;
    for (const key of Object.keys(owner)) {
      const was = owner[key];
      const now = hide(was, list ? secret : secretOf(owner, key, secret));
      if (now === was) continue;
      copy ??= (Array.isArray(v) ? v.slice() : { ...v }) as Record<string, unknown>;
      copy[key] = now;
    }
    return copy ?? v;
  };
  return hide(value, '') as T;
}

/** MCP 도구의 이름표: 넣은 것 가운데 비밀 칸이 아닌 첫 글. */
export function mcpDetail(input: Record<string, unknown>): string | null {
  const found = Object.keys(input).find((key) => typeof input[key] === 'string' && (input[key] as string).length > 2 && secretOf(input, key) === '');
  return found === undefined ? null : hideAndCut(input[found] as string, 80);
}
