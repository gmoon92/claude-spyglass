/**
 * lib/summon.ts — 어디서든 작은 창을 부르는 단축키를 보이고 바꾸는 말과 일. 데스크톱 앱에만 있다.
 *
 * 바꾸는 중에는 창의 누름을 모두 여기서 받는다. 조합 키 둘 이상과 글쇠 하나를 누르면 정해지고, Esc 면 그만둔다.
 * 글쇠는 event.code 로 읽는다 — ⌥ 를 누르면 event.key 가 다른 글자로 바뀐다.
 *
 * 호출 흐름: 설정의 줄 → useSummon → electronAPI.summon → 데스크톱 summon.js
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface SummonState { shortcut: string | null; taken: boolean }
interface SummonBridge {
  getState: () => Promise<SummonState | null>;
  set: (shortcut: string | null) => Promise<SummonState | null>;
}
export interface Summon {
  name: string;
  /** 무엇을 하는지, 누르라는 말, 다른 앱이 쓴다는 말 가운데 지금 할 말. */
  why: string;
  /** 「⌥⌘S」. 꺼져 있으면 꺼졌다는 말. */
  value: string;
  on: boolean;
  change: { label: string; run: () => void };
  turnOff: () => void;
}

const bridge = (): SummonBridge | undefined => (window as unknown as { electronAPI?: { summon?: SummonBridge } }).electronAPI?.summon;

const MODIFIERS = [['ctrlKey', 'Control', '⌃'], ['altKey', 'Alt', '⌥'], ['shiftKey', 'Shift', '⇧'], ['metaKey', 'Command', '⌘']] as const;
const SIGNS: Record<string, string> = { ...Object.fromEntries(MODIFIERS.map(([, name, sign]) => [name, sign])), Up: '↑', Down: '↓', Left: '←', Right: '→' };

/** 누른 것 → Electron 의 이름. 아직 글쇠를 누르지 않았거나 조합 키가 하나뿐이면 null. */
export function shortcutOf(e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): string | null {
  const held = MODIFIERS.filter(([flag]) => e[flag]).map(([, name]) => name);
  const key = /^(?:Key([A-Z])|Digit(\d)|(F\d{1,2}|Space)|Arrow(Up|Down|Left|Right))$/.exec(e.code)?.slice(1).find(Boolean);
  return key && held.length >= 2 ? [...held, key].join('+') : null;
}

export const shortcutLabel = (shortcut: string): string => shortcut.split('+').map((part) => SIGNS[part] ?? part).join('');

/** 앱 밖이거나 아직 읽지 못했으면 null. */
export function useSummon(): Summon | null {
  const { t } = useTranslation();
  const [state, setState] = useState<SummonState | null>(null);
  const [pressing, setPressing] = useState(false);

  useEffect(() => {
    void bridge()?.getState().catch(() => null).then(setState);
  }, []);

  const put = (shortcut: string | null): void => {
    setPressing(false);
    void bridge()?.set(shortcut).then((next) => { if (next) setState(next); }, () => {});
  };

  useEffect(() => {
    if (!pressing) return;
    const press = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') { setPressing(false); return; }
      const shortcut = shortcutOf(e);
      if (shortcut) put(shortcut);
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [pressing]);

  if (!state) return null;
  return {
    name: t('ui:summon.title'),
    why: pressing ? t('ui:summon.press') : state.taken ? t('ui:summon.taken') : t('ui:summon.what'),
    value: state.shortcut ? shortcutLabel(state.shortcut) : t('ui:summon.off'),
    on: state.shortcut !== null,
    change: { label: t('ui:summon.change'), run: () => setPressing(true) },
    turnOff: () => put(null),
  };
}
