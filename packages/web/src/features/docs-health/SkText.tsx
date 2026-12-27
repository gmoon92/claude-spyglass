/**
 * features/docs-health/SkText.tsx — 글자 자리만큼의 스켈레톤
 *
 * 빈칸 글자를 그대로 흘려 줄 높이가 진짜 글자와 같다 — 값이 와도 줄이 늘거나 줄지 않는다.
 * 색과 움직임은 skeleton.css 의 .sk 를 쓴다(움직임 줄이기 설정도 거기서 지킨다).
 */
import type { ReactElement } from 'react';

export function SkText({ chars }: { chars: number }): ReactElement {
  return <span className="sk dh-sk-text" aria-hidden="true">{'\u00a0'.repeat(chars)}</span>;
}
