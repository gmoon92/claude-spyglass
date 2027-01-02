/**
 * components/pane/PaneMiddle.tsx — 상세의 가운데에 넣는 것들. 한 화면에 하나만 쓴다
 *
 *  - PaneSay     보낼 말. 기록에 없는 낱말은 빈칸(blank)으로 두고 사람이 채운다
 *  - PaneChoices 고를 것
 *  - PaneCode    명령이나 오류의 원문
 *  - PaneRows    줄. 누르면 가거나(run) 펼쳐진다(open). PaneRows.tsx 에 있다
 *  - PaneBars    막대
 *
 * 호출 흐름: 화면 → PaneScreen detail.middle 에 넣는다.
 */
import type { ReactElement } from 'react';
import { PLAIN_FIELD } from '../../lib/plain-field';

export interface PaneBlank { value: string; placeholder: string; onChange: (value: string) => void }

export function PaneSay({ text, blank, after }: { text: string; blank?: PaneBlank; after?: string }): ReactElement {
  return (
    <p className="pane-box">
      {text}
      {blank ? (
        <input
          type="text"
          {...PLAIN_FIELD}
          // 이 칸에서 Enter 를 치면 으뜸 단추가 눌린다(use-keyboard-shortcuts). 비어 있으면 PaneScreen 이 이 칸으로 데려온다.
          data-enter-primary
          value={blank.value}
          placeholder={blank.placeholder}
          aria-label={blank.placeholder}
          onChange={(e) => blank.onChange(e.target.value)}
        />
      ) : null}
      {after}
    </p>
  );
}

export function PaneChoices({ items }: { items: readonly string[] }): ReactElement {
  return <ul className="pane-box">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;
}

export function PaneCode({ text }: { text: string }): ReactElement {
  return <p className="pane-box"><code>{text}</code></p>;
}

const WIDTH = 560, HEIGHT = 110, TOP = 104;

/** usual 이 있으면 마지막 막대가 오늘이고 점선이 평소다. */
export function PaneBars({ values, usual, label, from, to }: {
  values: readonly number[];
  usual?: number;
  /** 무엇의 막대인가. 가운데 아래에 쓴다. */
  label: string;
  from: string;
  to: string;
}): ReactElement {
  const most = Math.max(...values, usual ?? 0) || 1;
  const step = WIDTH / (values.length || 1);
  const tall = (v: number): number => (v / most) * TOP;
  return (
    <figure className="pane-bars">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={label}>
        {values.map((v, i) => (
          <rect key={i} data-hot={usual !== undefined && i === values.length - 1 ? '' : undefined} x={step * (i + 0.14)} y={HEIGHT - tall(v)} width={step * 0.72} height={tall(v)} rx="3" />
        ))}
        {usual !== undefined ? <path d={`M0 ${HEIGHT - tall(usual)}H${WIDTH}`} /> : null}
      </svg>
      <figcaption><span>{from}</span><span>{label}</span><span>{to}</span></figcaption>
    </figure>
  );
}
