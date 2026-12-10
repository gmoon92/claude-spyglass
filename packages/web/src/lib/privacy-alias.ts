/**
 * lib/privacy-alias.ts — 가리기 별칭 도우미 (4.17 E5, 기획 대장 결정 — 흐림 대신 별칭)
 *
 * 책임: 가리기가 켜져 있으면 원문 대신 별칭 글을 돌려준다. 켜짐 상태는 lib/privacy-mask.ts 하나가 갖는다.
 *  - 세션 제목·첫 입력 → "세션 n"   (n = 서버 고정 번호 alias_no, Migration 081)
 *  - 프로젝트 이름     → "프로젝트 n" (n = project_alias_no, 합쳐진 이름은 대표 이름 번호)
 *  - 턴 입력·프롬프트  → "입력 가림"
 *  - 파일 경로         → "경로 가림"
 *  - 대화·시스템 본문·진단 정보 → "내용 가림"
 *  숫자·도구 이름·모델·세션 ID 는 감싸지 않는다(그대로 보인다).
 *  번호가 없으면(옛 서버·번호 전) 세션은 "입력 가림", 프로젝트는 "내용 가림" — 원문이 새지 않게 번호 없이 가린다.
 *
 * 화면은 usePrivacyAlias() 를, 복사·내보내기 문자열을 만드는 곳(훅 밖)은 maskText() 를 쓴다 — 화면만 가리고
 * [복사] 가 원문을 주면 안 된다(기획 대장 조건).
 *
 * 의존성: lib/privacy-mask.ts(usePrivacyMask·readPrivacyMask), react-i18next
 * 문구 키: ui:privacy.session·project·input·path·content (4개 언어)
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { usePrivacyMask } from './privacy-mask';

export type PrivacyKind = 'session' | 'project' | 'input' | 'path' | 'content';
type T = (key: string, vars?: Record<string, unknown>) => string;

export interface MaskOptions {
  masked: boolean;
  /** 세션·프로젝트 별칭 번호(서버 alias_no·project_alias_no). 없으면 번호 없이 가린다. */
  aliasNo?: number | null;
  t: T;
}

export function maskText(kind: PrivacyKind, value: string | null | undefined, opts: MaskOptions): string {
  if (!opts.masked) return value ?? '';
  const n = typeof opts.aliasNo === 'number' && Number.isFinite(opts.aliasNo) ? opts.aliasNo : null;
  switch (kind) {
    case 'session': return n !== null ? opts.t('ui:privacy.session', { n }) : opts.t('ui:privacy.input');
    case 'project': return n !== null ? opts.t('ui:privacy.project', { n }) : opts.t('ui:privacy.content');
    case 'input': return opts.t('ui:privacy.input');
    case 'path': return opts.t('ui:privacy.path');
    case 'content': return opts.t('ui:privacy.content');
  }
}

export interface PrivacyAlias {
  masked: boolean;
  session: (aliasNo: number | null | undefined, title: string | null | undefined) => string;
  project: (aliasNo: number | null | undefined, name: string | null | undefined) => string;
  input: (text: string | null | undefined) => string;
  path: (text: string | null | undefined) => string;
  content: (text: string | null | undefined) => string;
}

/** 화면용 — 가리기 켜짐이 바뀌면 다시 그린다. */
export function usePrivacyAlias(): PrivacyAlias {
  const { t } = useTranslation();
  const [masked] = usePrivacyMask();
  return useMemo(() => {
    const opts = { masked, t: t as T };
    return {
      masked,
      session: (aliasNo, title) => maskText('session', title, { ...opts, aliasNo }),
      project: (aliasNo, name) => maskText('project', name, { ...opts, aliasNo }),
      input: (text) => maskText('input', text, opts),
      path: (text) => maskText('path', text, opts),
      content: (text) => maskText('content', text, opts),
    };
  }, [masked, t]);
}
