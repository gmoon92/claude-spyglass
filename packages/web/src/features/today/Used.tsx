/** features/today/Used.tsx — 사용량. 누르면 무게를 달기 전의 토큰 넷과 세는 법이 나온다 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DayUsed } from '@spyglass/types';
import { usedName } from '../../components/picture/words';
import { useFadeShut } from '../../hooks/use-settling';

const KINDS = [['input', 'ui:today.kind-input'], ['cache_write', 'ui:today.kind-cache-write'], ['cache_read', 'ui:today.kind-cache-read'], ['output', 'ui:today.kind-output']] as const;

/** label 은 수가 그림에 그려져 있어 단추에 글이 없을 때의 이름이다. */
export function Used({ tokens, label, children }: { tokens: DayUsed['tokens']; label?: string; children?: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLSpanElement>(null);
  useFadeShut(card, open);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: PointerEvent): void => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <span className="today-used" ref={box}>
      <button type="button" aria-label={label} aria-expanded={open} data-tip={open ? undefined : t('ui:today.how')} onClick={() => setOpen(!open)}>{children}</button>
      {open && (
        <span ref={card} className="today-kinds" role="note">
          {KINDS.map(([kind, key]) => <span key={kind}><i>{t(key)}</i><b>{t('ui:today.tokens', { n: usedName(tokens[kind]) })}</b></span>)}
          <small>{t('ui:today.how')}</small>
        </span>
      )}
    </span>
  );
}
