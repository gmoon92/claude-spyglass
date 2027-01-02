/**
 * components/pane/PaneSearch.tsx — 목록 위의 찾는 칸
 *
 * 이 칸에 있는 동안에도 ↑↓ 로 줄을 고르고, Enter 와 Esc 는 칸을 떠난다(use-keyboard-shortcuts).
 * 호출 흐름: PaneScreen search → <PaneSearch/>.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { PLAIN_FIELD } from '../../lib/plain-field';
import { useScreen } from '../../lib/screen-visible';

export interface PaneSearchProps {
  value: string;
  placeholder: string;
  /** 칸이 좁을 때 보일 짧은 글. 읽어 주는 이름은 그대로 placeholder 다. */
  short?: string;
  onChange: (value: string) => void;
  /** 늘어나면 이 칸으로 온다(⌘K). app-store 의 searchFocusSignal 을 넣는다. */
  focusSignal?: number;
}

export function PaneSearch({ value, placeholder, short, onChange, focusSignal }: PaneSearchProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const { visible } = useScreen();
  // 한글을 치는 중의 글자로는 찾지 않는다. 그동안 칸에 보일 글은 여기 둔다.
  const [typing, setTyping] = useState<string | null>(null);
  const seen = useRef(focusSignal);
  useEffect(() => {
    const signaled = seen.current !== focusSignal;
    seen.current = focusSignal;
    if (!signaled || !visible) return;
    input.current?.focus();
    input.current?.select();
  }, [focusSignal, visible]);
  return (
    <input
      ref={input}
      type="text"
      {...PLAIN_FIELD}
      className="pane-field"
      data-pane-search
      value={typing ?? value}
      placeholder={short ?? placeholder}
      aria-label={placeholder}
      onChange={(e) => {
        if ((e.nativeEvent as InputEvent).isComposing) setTyping(e.target.value);
        else { setTyping(null); onChange(e.target.value); }
      }}
      onCompositionEnd={(e) => { setTyping(null); onChange(e.currentTarget.value); }}
    />
  );
}
