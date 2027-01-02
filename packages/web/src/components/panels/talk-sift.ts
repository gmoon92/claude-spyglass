/**
 * components/panels/talk-sift.ts — 대화를 도구로 거르기: 무엇을 골랐고, 몇 번째 요청이 남나
 *
 * 그림의 밝은 것, 가운데의 목록, 패널의 수가 모두 여기서 고른 것 하나와 서버가 준 도구마다의 차례(TalkTool.turns)에서 나온다.
 * 고른 것은 대화 하나의 것이다. 다른 대화로 가면 풀리고, 돌아와도 풀려 있다.
 * 호출 흐름: ToolsPanel → toggleSift. TalksScreen → dropSift(Esc, 다른 대화). TalkBody → useSift → siftOf.
 */
import { create } from 'zustand';
import type { TalkTool, TalkTools, TalkTurnStep } from '@spyglass/types';
import type { T } from '../picture/words';

export const TOOL_GROUPS = ['file', 'run', 'search', 'agent', 'linked'] as const;
export type ToolGroup = (typeof TOOL_GROUPS)[number];

/** 도구 하나(TalkTool.key)나 종류 하나. */
export type SiftPick = { tool: string } | { group: ToolGroup };

const KINDS: Partial<Record<TalkTool['kind'], ToolGroup>> = { read: 'file', edit: 'file', write: 'file', run: 'run', search: 'search', agent: 'agent' };
/** 스킬, 물음, Claude Code 안의 잔일은 어느 종류도 아니다. */
export const groupOf = (tool: TalkTool): ToolGroup | null => KINDS[tool.kind] ?? (tool.linked ? 'linked' : null);

/** 단계 하나가 이 도구들로 한 일인가. 단계의 name 은 use 일 때만 도구의 이름이다. */
export const isDoneWith = (tools: readonly TalkTool[], step: Pick<TalkTurnStep, 'kind' | 'name'>): boolean => tools.some((tool) => tool.kind === step.kind && (tool.name === null || tool.name === step.name));

const NAMES: Record<Exclude<TalkTool['kind'], 'use'>, string> = {
  read: 'ui:usage-view.call.read', edit: 'ui:usage-view.call.edit', write: 'ui:usage-view.call.write', run: 'ui:usage-view.call.command', search: 'ui:usage-view.call.search',
  question: 'ui:usage-view.call.question', agent: 'ui:panels.tool-agent', skill: 'ui:panels.tool-skill',
};
export const toolName = (t: T, { kind, name }: Pick<TalkTool, 'kind' | 'name'>): string => (kind === 'use' ? name ?? '' : t(NAMES[kind]));
export const groupName = (t: T, group: ToolGroup): string => t(`ui:panels.tool-group.${group}`);

interface SiftState { talkId: string | null; pick: SiftPick | null }
const NONE: SiftState = { talkId: null, pick: null };
export const useSiftStore = create<SiftState>()(() => NONE);

const isSame = (a: SiftPick, b: SiftPick): boolean => ('tool' in a ? 'tool' in b && a.tool === b.tool : 'group' in b && a.group === b.group);

export const useSift = (talkId: string): SiftPick | null => useSiftStore((s) => (s.talkId === talkId ? s.pick : null));

/** 같은 것을 다시 고르면 풀린다. 고른 것이 남았으면 true. */
export function toggleSift(talkId: string, pick: SiftPick): boolean {
  const was = useSiftStore.getState();
  const on = !(was.talkId === talkId && was.pick && isSame(was.pick, pick));
  useSiftStore.setState(on ? { talkId, pick } : NONE);
  return on;
}

/** 풀 것이 있었으면 true. */
export function dropSift(): boolean {
  const was = useSiftStore.getState().pick !== null;
  if (was) useSiftStore.setState(NONE);
  return was;
}

export interface Sift {
  name: string;
  /** 고른 도구들. */
  tools: TalkTool[];
  /** 그 가운데 하나라도 쓴 차례, 앞선 것부터(1부터). */
  turns: number[];
  /** 이 대화의 차례 수. */
  of: number;
}

export function siftOf(t: T, { tools, of }: TalkTools, pick: SiftPick): Sift {
  const fits = tools.filter((tool) => ('tool' in pick ? tool.key === pick.tool : groupOf(tool) === pick.group));
  return {
    name: 'group' in pick ? groupName(t, pick.group) : fits[0] ? toolName(t, fits[0]) : '',
    tools: fits, turns: [...new Set(fits.flatMap((tool) => tool.turns))].sort((a, b) => a - b), of,
  };
}
