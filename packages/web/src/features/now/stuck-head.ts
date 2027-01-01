/** features/now/stuck-head.ts — 계속 실패하는 대화를 말하는 머리글의 열쇠. 「오늘」의 머리와 「대화」가 함께 쓴다. */
import type { NowWaiting } from '@spyglass/types';

/** 멈췄다는 말은 답을 마치고 선 것을 알 때만 한다. 같은 명령인지는 해 본 일이 하나뿐일 때만 안다. */
export function stuckHead({ cause, stopped, tool, tries }: NowWaiting): string {
  if (cause?.kind === 'missing-path') return stopped ? 'ui:now.missing.head' : 'ui:now.missing.head-going';
  const same = tool === 'Bash' && tries.length === 1;
  if (stopped) return same ? 'ui:now.fail.head-same' : 'ui:now.fail.head';
  return same ? 'ui:now.fail.head-same-going' : 'ui:now.fail.head-going';
}
