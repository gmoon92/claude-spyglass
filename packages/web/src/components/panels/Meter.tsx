/** components/panels/Meter.tsx — 찬 정도의 막대. mark 는 견줄 자리(한도의 시간이 지난 정도)의 금이다. 수는 곁에 글로 적는다. */
import type { ReactElement } from 'react';

const inside = (percent: number): string => `${Math.max(0, Math.min(100, percent))}%`;

export const Meter = ({ used, mark }: { used: number; mark?: number }): ReactElement => (
  <div className="meter" aria-hidden="true">
    <b style={{ width: inside(used) }} />
    {mark === undefined ? null : <i style={{ insetInlineStart: inside(mark) }} />}
  </div>
);
