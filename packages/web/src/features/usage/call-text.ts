/** features/usage/call-text.ts — 도구 호출 하나가 하려던 일의 이름(순수). 파일은 이름만, 명령은 그대로 적는다. */
import type { ToolCall } from '@spyglass/types';
import type { T } from './usage-rows';

const K = 'ui:usage-view.call';

/** mcp__서버__도구 는 도구 이름만. */
export const toolName = (tool: string): string => tool.split('__').at(-1)!.replaceAll('_', ' ');
const fileName = (path: string): string => path.split('/').at(-1) || path;

/** 무슨 일인지만 — 파일 이름도 명령도 없이. */
export function callKind(tool: string, t: T): string {
  switch (tool) {
    case 'Read': return t(`${K}.read`);
    case 'Edit': case 'MultiEdit': return t(`${K}.edit`);
    case 'Write': return t(`${K}.write`);
    case 'Bash': return t(`${K}.command`);
    case 'Grep': case 'Glob': return t(`${K}.search`);
    case 'WebFetch': case 'WebSearch': return t(`${K}.web`);
    case 'Agent': case 'Task': return t(`${K}.agent`);
    case 'AskUserQuestion': return t(`${K}.question`);
    default: return toolName(tool);
  }
}

export function callText({ tool, detail }: Pick<ToolCall, 'tool' | 'detail'>, masked: boolean, t: T): string {
  const line = detail?.trim().split('\n', 1)[0];
  if (masked || !line) return callKind(tool, t);
  switch (tool) {
    case 'Read': return t(`${K}.read-file`, { file: fileName(line) });
    case 'Edit': case 'MultiEdit': return t(`${K}.edit-file`, { file: fileName(line) });
    case 'Write': return t(`${K}.write-file`, { file: fileName(line) });
    case 'Bash': case 'Grep': case 'Glob': case 'WebFetch': case 'WebSearch': return line;
    default: return callKind(tool, t);
  }
}
