/**
 * 흔한 막힘의 이름을 찾는 열쇠 — 글(이름, 뜻, 할 일, 넣을 줄)은 화면의 언어 파일에 있다.
 *
 * 셀 때 온 원문으로 정해 again_groups.explain 에 적는다. 남겨 두는 원문은 앞부분뿐이라 읽을 때 다시 고르면 다른 줄이 걸린다.
 * 호출자: queries/again/walls.ts, queries/again/read.ts
 */
import type { WallLine } from './wall-line';

/** 아래 표나 줄을 고르는 식(wall-line.ts)을 고치면 올린다. 원본이 남아 있는 날만 다시 센다. */
export const RULES_VERSION = 2;

/** 오류의 온 글에서 찾는다 — 까닭은 첫 줄에 있는데 고른 줄은 그다음의 다른 오류다. */
const IN_WHOLE: [string, RegExp] = ['alias-clash', /defining function based on alias/];
/** 고른 줄과 경로를 지운 그 줄에서만 찾는다. 위에서 먼저 걸린 것 하나다 — 차례가 뜻을 가른다. */
const IN_LINE: Array<[string, RegExp]> = [
  ['command-as-name', /command not found: \S+ \S|no such file or directory: (python3?|bash|sh|zsh|node|npm|npx|bun|git|ls|grep|env) \S|no such file or directory: \S+ -{1,2}\w|no such file or directory: <command>/],
  ['no-glob-match', /no matches found:/],
  ['reply-cut', /message from the server was too large/],
  ['too-large-to-read', /exceeds maximum allowed/],
  ['edit-before-read', /has not been read yet/],
  ['replace-not-pinned', /String to replace not found|matches of the string to replace/],
  ['program-missing', /command not found|^\S+ not found$|is not installed/],
  ['module-missing', /No module named|Cannot find module/],
  ['no-permission', /[Pp]ermission denied|EACCES|Operation not permitted/],
  ['timed-out', /timed out|ETIMEDOUT|TimeoutError/],
  ['not-connected', /ECONNREFUSED|ECONNRESET|[Cc]onnection refused|[Cc]onnection reset|[Cc]onnection (was )?closed|Failed to connect|Could not resolve host/],
  ['git-name-missing', /unknown revision|unable to resolve revision|Needed a single revision|did not match any file\(s\) known to git/],
  ['option-not-understood', /illegal line count|([Ii]llegal|[Ii]nvalid|[Uu]nknown|[Uu]nrecognized) option|unrecognized arguments|invalid command code|error at position/],
  ['page-script-stopped', /JavaScript execution error/],
  ['tab-unavailable', /not in Claude's tab group|tab group no longer exists/],
  ['page-off-limits', /Cannot access a chrome-extension|Cannot access contents of/],
  ['request-refused', /Invalid requests?\[|Invalid JSON payload|INVALID_ARGUMENT/],
  ['table-missing', /Table .* doesn't exist|no such table|relation .* does not exist/],
  ['bytes-unreadable', /Illegal byte sequence|UnicodeDecodeError/],
  ['syntax-invalid', /parse error|syntax error|SyntaxError/],
  ['file-changed', /modified since read/],
  ['skill-or-tool-missing', /Unknown skill|No such tool available/],
  ['not-signed-in', /401 Unauthorized|[Nn]ot logged in|[Aa]uthentication failed/],
  ['port-in-use', /EADDRINUSE|[Aa]ddress already in use/],
  ['disk-full', /No space left|ENOSPC/],
  ['script-stopped', /Traceback \(most recent call last\)|^[\w.]+(Error|Exception)\b/],
];

/** 표에 없으면 null. */
export function explainOf(error: string, { raw, text }: WallLine): string | null {
  if (IN_WHOLE[1].test(error)) return IN_WHOLE[0];
  return IN_LINE.find(([, shape]) => shape.test(raw) || shape.test(text))?.[0] ?? null;
}

/** 까닭을 아는 막힘 — 원문이 달라도 까닭과 넣을 줄이 같으므로 읽을 때 하나로 합친다. 저장은 원문의 묶음대로다. */
export const ONE_CAUSE: ReadonlySet<string> = new Set(['alias-clash', 'command-as-name', 'no-glob-match', 'reply-cut', 'too-large-to-read', 'edit-before-read']);
