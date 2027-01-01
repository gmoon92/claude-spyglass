/** components/panels/PanelMenu.tsx — 단추와 거기서 펼치는 메뉴. 화살표로 옮기고 Enter 나 Space 로 고르고 Esc 로 닫는다. */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { ScreenPortal } from '../ScreenPortal';
import { useFloatingMenuPosition } from '../use-floating-menu-position';
import { useWhenHidden } from '../../lib/screen-visible';
import { useTheme } from '../../themes/theme-store';

export interface PanelMenuItem {
  key: string;
  name: string;
  what?: string;
  /** 있으면 켜고 끄는 줄이다. 고른 뒤에도 메뉴가 남는다. */
  checked?: boolean;
  /** 고를 수 없다. 까닭을 읽을 수 있게 초점은 간다. */
  blocked?: boolean;
  /** 하나만 고르는 줄. 고르면 닫힌다. */
  one?: boolean;
  pick: () => void;
}

export function PanelMenu({ label, icon, items, className, button, align, onOpen }: {
  label: string; icon: ReactNode; items: readonly PanelMenuItem[]; className: string; button?: RefObject<HTMLButtonElement>;
  align?: 'start' | 'end';
  onOpen?: () => void;
}): ReactElement {
  const { attributes } = useTheme();
  const [open, setOpen] = useState(false);
  const own = useRef<HTMLButtonElement>(null);
  const trigger = button ?? own;
  const menu = useRef<HTMLDivElement>(null);
  const at = useFloatingMenuPosition(open, trigger, menu, { align });
  // 줄은 편 뒤에도 늘어난다. 서는 자리부터 창의 아래까지만 쓰고 나머지는 내려서 본다.
  const style = at.top === undefined ? at : { ...at, maxHeight: `calc(100vh - ${at.top} - var(--space-2))` };
  useWhenHidden(() => setOpen(false));

  const rows = (): HTMLElement[] => [...(menu.current?.querySelectorAll<HTMLElement>('button') ?? [])];
  const close = (): void => { setOpen(false); trigger.current?.focus(); };

  useEffect(() => {
    if (!open) return undefined;
    rows()[0]?.focus();
    const away = (e: Event): void => {
      if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); };
  }, [open, trigger]);

  const onKeyDown = (e: KeyboardEvent): void => {
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1 + all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined) all[to % all.length]?.focus();
    else if (e.key === 'Escape') close();
    else return;
    // 장면도 Esc 와 화살표를 듣는다.
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <>
      <button ref={trigger} type="button" className={className} aria-label={label} data-tip={label} aria-haspopup="menu" aria-expanded={open} onClick={() => { if (!open) onOpen?.(); setOpen(!open); }}>{icon}</button>
      {open ? (
        <ScreenPortal>
          <div ref={menu} role="menu" aria-label={label} className="panel-menu" style={style} onKeyDown={onKeyDown} {...attributes}>
            {items.map(({ key, name, what, checked, blocked, one, pick }) => (
              <button
                key={key} type="button" tabIndex={-1} role={checked === undefined ? 'menuitem' : one ? 'menuitemradio' : 'menuitemcheckbox'} aria-checked={checked} aria-disabled={blocked || undefined}
                onClick={() => { if (blocked) return; if (checked === undefined || one) close(); pick(); }}
              >
                <b>{name}</b>{what ? <span>{what}</span> : null}
              </button>
            ))}
          </div>
        </ScreenPortal>
      ) : null}
    </>
  );
}
