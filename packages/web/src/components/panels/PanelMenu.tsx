/** components/panels/PanelMenu.tsx — 단추와 거기서 펼치는 메뉴. 화살표로 옮기고 Enter 나 Space 로 고르고 Esc 로 닫는다. */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { ScreenPortal } from '../ScreenPortal';
import { useFloatingMenuPosition } from '../use-floating-menu-position';
import { useWhenHidden } from '../../lib/screen-visible';
import { useFadeShut } from '../../hooks/use-settling';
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
  /** one 이어도 고른 뒤에 메뉴가 남는다. */
  stay?: boolean;
  /** 이 줄이 드는 묶음의 머리글. 이어진 줄의 머리글이 같으면 한 묶음이다. */
  group?: string;
  /** 줄 끝에 적는 수. */
  count?: number;
  pick: () => void;
}

const groupsOf = (items: readonly PanelMenuItem[]): Array<[string | undefined, PanelMenuItem[]]> => {
  const groups: Array<[string | undefined, PanelMenuItem[]]> = [];
  for (const item of items) if (groups.at(-1)?.[0] === item.group && groups.length > 0) groups.at(-1)![1].push(item); else groups.push([item.group, [item]]);
  return groups;
};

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
  useFadeShut(menu, open);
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
            {groupsOf(items).map(([head, list]) => {
              const rows = list.map(({ key, name, what, checked, blocked, one, stay, count, pick }) => (
              <button
                key={key} type="button" tabIndex={-1} role={checked === undefined ? 'menuitem' : one ? 'menuitemradio' : 'menuitemcheckbox'} aria-checked={checked} aria-disabled={blocked || undefined}
                onClick={() => { if (blocked) return; if (checked === undefined || (one && !stay)) close(); pick(); }}
              >
                <b>{name}</b>{what ? <span>{what}</span> : null}{count === undefined ? null : <small>{count}</small>}
              </button>
              ));
              return head ? <div key={head} role="group" aria-label={head}><p aria-hidden="true">{head}</p>{rows}</div> : rows;
            })}
          </div>
        </ScreenPortal>
      ) : null}
    </>
  );
}
