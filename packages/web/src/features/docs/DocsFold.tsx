/** features/docs/DocsFold.tsx — 접어 둔 줄들. 펴기 전에는 그리지 않는다. */
import { useState, type ReactElement, type ReactNode } from 'react';

export function DocsFold({ name, icon, children }: { name: string; icon?: ReactNode; children: ReactNode }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="docs-fold kit-num" aria-expanded={open} onClick={() => setOpen(!open)}>{icon}{name}</button>
      {open ? children : null}
    </>
  );
}
