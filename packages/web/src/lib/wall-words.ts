/**
 * lib/wall-words.ts — 「또 막힌 것」의 이름과 풀이를 언어 파일에서 고른다.
 *
 * 흔한 오류의 열쇠는 서버가 준다(types/again.ts AgainRow.explain). 모르는 열쇠나 null 이면 도구의 이름으로 부른다.
 * 글은 모두 `ui:again.wall.<열쇠>-…` 와 `ui:again.tool.…` 에 있다.
 */

/**
 * 풀이가 있는 오류와, 사람이 할 수 있는 일: line 은 문서에 넣을 한 줄, do 는 할 일 한마디, null 은 없음.
 *
 * line 의 글은 한 번 내보내면 고치지 않는다. 사용자의 문서에 들어갔는지를 그 글자로 찾기 때문이다.
 * 더 나은 문장은 새 열쇠로 더하고 옛 것을 남긴다.
 */
export const WALL_HELP = {
  'alias-clash': 'line',
  'command-as-name': 'line',
  'no-glob-match': 'line',
  'reply-cut': 'line',
  'too-large-to-read': 'line',
  'edit-before-read': 'line',
  'replace-not-pinned': null,
  'program-missing': 'do',
  'module-missing': 'do',
  'no-permission': 'do',
  'timed-out': null,
  'not-connected': 'do',
  'git-name-missing': null,
  'option-not-understood': 'do',
  'page-script-stopped': null,
  'tab-unavailable': null,
  'page-off-limits': null,
  'request-refused': null,
  'table-missing': 'do',
  'bytes-unreadable': null,
  'syntax-invalid': null,
  'file-changed': 'do',
  'skill-or-tool-missing': 'do',
  'not-signed-in': 'do',
  'port-in-use': 'do',
  'disk-full': 'do',
  'script-stopped': null,
} as const satisfies Record<string, 'line' | 'do' | null>;

/** 기록에 적힌 도구의 이름 → 언어 파일의 이름. */
export const TOOL_WORDS: Record<string, string> = {
  Bash: 'bash', Read: 'read', Write: 'write', Edit: 'edit', NotebookEdit: 'edit', Glob: 'glob', Grep: 'grep',
  WebFetch: 'web-fetch', WebSearch: 'web-search', Agent: 'agent', Task: 'agent', Skill: 'skill',
};

const BROWSER = 'mcp__claude-in-chrome__';
/** `mcp__<연결한 서비스>__<도구>` */
const CONNECTION = /^mcp__(.+?)__/;

type T = (key: string, vars?: Record<string, unknown>) => string;

export interface WallWords {
  name: string;
  /** 무슨 뜻인가. 풀이가 없는 오류면 null. */
  means: string | null;
  /** 할 일. 문서에 넣을 한 줄이 있는 오류면 그 줄이다. */
  todo: string | null;
  /** 문서에 넣을 한 줄. null 이면 Claude 에게 부탁할 글을 쓴다. */
  line: string | null;
}

export function wallWords(t: T, explain: string | null, tool: string | null): WallWords {
  if (explain === null || !Object.hasOwn(WALL_HELP, explain)) return { name: toolWords(t, tool ?? ''), means: null, todo: null, line: null };
  const help = WALL_HELP[explain as keyof typeof WALL_HELP];
  const say = (part: string): string => t(`ui:again.wall.${explain}-${part}`);
  return { name: say('name'), means: say('means'), todo: help === null ? null : say(help), line: help === 'line' ? say('line') : null };
}

/** 도구 이름을 「파일 찾기에서 막힘」 같은 말로. */
export function toolWords(t: T, tool: string): string {
  const say = (word: string, name?: string): string => t(`ui:again.tool.${word}`, { name });
  if (Object.hasOwn(TOOL_WORDS, tool)) return say(TOOL_WORDS[tool]!);
  if (tool.startsWith(BROWSER)) return say('browser');
  const service = CONNECTION.exec(tool)?.[1];
  return service ? say('connection', service.replaceAll('_', ' ')) : say('other', tool);
}
