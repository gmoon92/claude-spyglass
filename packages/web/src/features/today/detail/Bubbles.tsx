/** features/today/detail/Bubbles.tsx — 사용량을 넓이로 그린 방울. 같은 것이 곁의 목록에 글로 있어 글쇠로는 목록을 쓴다. */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { useSize } from '../../../components/picture/surroundings';
import { packBubbles } from './pack';

export interface Bubble {
  id: string;
  value: number;
  color: string;
  /** 다른 Claude 가 맡아 한 일. */
  hollow: boolean;
  /** 방울 안에 적는 몫. */
  share: string;
  tip: string;
}

/** 이보다 작은 방울에는 몫이 들어가지 않는다. */
const TEXT_R = 21;

export interface BubblesProps {
  /** 큰 것부터. */
  bubbles: Bubble[];
  label: string;
  isOff: (id: string) => boolean;
  lit: string | null;
  onLit: (id: string | null) => void;
  onPick: (id: string) => void;
}

export const Bubbles = memo(function Bubbles({ bubbles, label, isOff, lit, onLit, onPick }: BubblesProps): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  const spots = useMemo(() => (size ? packBubbles(bubbles.map((b) => b.value), size.width, size.height) : []), [bubbles, size]);
  return (
    <div className="detail-bubbles" ref={box}>
      {size && (
        <svg viewBox={`0 0 ${size.width} ${size.height}`} role="img" aria-label={label} onPointerLeave={() => onLit(null)}>
          {bubbles.map((b, i) => {
            const { x, y, r } = spots[i];
            return (
              <g
                key={b.id} data-bubble={b.id} data-tip={b.tip} data-off={isOff(b.id) || undefined} data-lit={lit === b.id || undefined}
                onPointerEnter={() => onLit(b.id)} onClick={() => onPick(b.id)}
              >
                <circle cx={x} cy={y} r={r} className={b.hollow ? 'hollow' : undefined} style={{ color: b.color }} />
                {r > TEXT_R && <text x={x} y={y} dy=".35em">{b.share}</text>}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
});
