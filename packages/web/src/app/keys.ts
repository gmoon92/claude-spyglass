/**
 * app/keys.ts — 단축키 표 한 벌. 설정의 「단축키」와 도움말 창이 함께 쓴다
 *
 * 키를 듣는 곳은 app/use-keyboard-shortcuts 다.
 */
export const isMac = (): boolean => /^(Mac|iP)/.test((globalThis as { navigator?: Navigator }).navigator?.platform ?? '');

/** 맥에서는 ⌘ 만 받는다. Ctrl 과 글자는 입력칸에서 글을 고치는 키다. */
export const isCommand = (e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey'>): boolean => e.metaKey || (e.ctrlKey && !isMac());

export function keyRows(): ReadonlyArray<{ key: string; name: string }> {
  const command = isMac() ? '⌘' : 'Ctrl+';
  return [
    { key: '↑ ↓', name: 'ui:settings-pane.keys.move' },
    { key: 'Enter', name: 'ui:settings-pane.keys.press' },
    { key: 'Space', name: 'ui:settings-pane.keys.more' },
    { key: '⌫', name: 'ui:settings-pane.keys.remove' },
    { key: 'Esc', name: 'ui:settings-pane.keys.back' },
    { key: `/ ${command}K ${command}F`, name: 'ui:settings-pane.keys.find' },
    { key: `${command}B`, name: 'ui:settings-pane.keys.side' },
    { key: '?', name: 'ui:settings-pane.keys.help' },
  ];
}
