/**
 * components/PrivacyGuard.tsx — 가리기 켜짐이면 원문 대신 별칭 한 칸을 그린다 (4.17 E5, 흐림 대신 별칭)
 *
 * 화면 원문(입력·대화·시스템 본문·경로·진단 정보)을 감싼다. 꺼져 있으면 children 을 그대로 그린다.
 * 켜져 있으면 children 을 아예 그리지 않는다 — 흐림처럼 글자가 화면·DOM 에 남거나 마우스를 올려 보이는 일이 없다.
 * 원문이 든 툴팁(data-tip·title)은 감싼 쪽이 usePrivacyAlias().masked 로 따로 막는다.
 *
 * 의존성: lib/privacy-alias.ts(usePrivacyAlias)
 */
import type { ReactElement, ReactNode } from 'react';
import { usePrivacyAlias, type PrivacyKind } from '../lib/privacy-alias';

export function PrivacyGuard({ kind, aliasNo, children }: { kind: PrivacyKind; aliasNo?: number | null; children: ReactNode }): ReactElement {
  const pa = usePrivacyAlias();
  if (!pa.masked) return <>{children}</>;
  const text = kind === 'session' ? pa.session(aliasNo, '') : kind === 'project' ? pa.project(aliasNo, '') : pa[kind]('');
  return <span className="privacy-alias" data-privacy-kind={kind}>{text}</span>;
}
