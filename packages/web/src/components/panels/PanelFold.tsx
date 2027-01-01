/** components/panels/PanelFold.tsx — 누르면 그 밑이 펴지는 줄. 펴기 전에는 속을 그리지 않는다(읽지도 않는다). */
import { useState, type ReactElement, type ReactNode } from 'react';

/** two: 이름이 두 줄인 것. */
export function PanelFold({ name, value, two, children }: { name: ReactNode; value?: ReactNode; two?: boolean; children: ReactNode }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div className="panel-fold">
      <button type="button" className="panel-pair" data-two={two || undefined} aria-expanded={open} onClick={() => setOpen(!open)}><span>{name}</span><small>{value}</small></button>
      {open ? <div className="panel-in">{children}</div> : null}
    </div>
  );
}
