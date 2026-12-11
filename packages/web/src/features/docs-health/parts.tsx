/**
 * features/docs-health/parts.tsx — 문서 건강 공용 부품 (5.0 본 화면 · 상세 패널 공용)
 *
 * 책임:
 *  - DocKindTag: 문서 종류 표지(스킬·에이전트·명령·옛 이름). 글리프는 문서 표와 같은 주 화면 아이콘 세트(ShellIcon) 16px(5.0.1 #5),
 *    옛 이름(ghost)은 경고 글리프. 이름은 언어리소스 `docs-health.kind.*`.
 *  - RuleRatioText: lib/docs-health-api ruleRatio 결과를 그린다 — 분모 0 '사례 없음', 10 미만 '사례 n/10'(기획 K5), 이상 'n%'.
 *    히트율에는 문턱 색을 칠하지 않는다(기획자 대장 결정 2026-12-11, 주의 색은 손볼 문서 표식에만).
 *  - BroadRuleTag: 한 단어 서명 규칙(broad) 꼬리표 — 색 없음, 사유는 툴팁(K9).
 *  - ManualOnlyTag: 자동 호출 대상이 아닌 문서(auto_invocable=false, K2) 꼬리표.
 *  - DH_MASK_CLASS: 가리기 대상(문서 경로·프로젝트 이름·명령·규칙 문장) 클래스. 흐리기는 assets/css/state.css.
 *
 * 의존성: react-i18next, app/shell/ShellIcon,
 *   lib/docs-health-api ruleRatio. CSS: assets/css/meta-docs.css "문서 건강" 절(.dh-*).
 * 호출 흐름: DocsHealthOverview(본 화면)·DocsHealthDetail(상세, ops) → 이 부품.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ShellIcon, type ShellIconName } from '../../app/shell/ShellIcon';
import { ruleRatio, type DocRuleResult, type DocsHealth, type RuleRatio } from '../../lib/docs-health-api';
import { usePrivacyAlias } from '../../lib/privacy-alias';

/**
 * 가리기 대상 표지 클래스 — 원문 칸임을 알리는 이름표다. 4.17 E5 부터 흐림 CSS 는 없고, 실제 가림은 칸 안의
 * PrivacyGuard(components/PrivacyGuard.tsx)가 별칭으로 한다.
 */
export const DH_MASK_CLASS = "dh-masked";

/** 저장소 루트 → 프로젝트 이름(루트의 마지막 폴더 — 서버 projectNameFromCwd 와 같은 규칙). */
export function rootProjectName(root: string): string {
  return root.replace(/\/+$/, '').split('/').pop() || root;
}

/**
 * 프로젝트 이름 → 화면 글. 가리는 중이면 '프로젝트 n' 고정 별칭(서버 project_alias_no, 5.0.1 E5),
 * 아니면 이름 그대로. 번호가 없으면 번호 없이 가린다.
 */
export function useProjectAliasOf(data: DocsHealth): (name: string) => string {
  const pa = usePrivacyAlias();
  const nums = data.project_alias_no ?? {};
  return (name) => pa.project(nums[name] ?? null, name);
}

/** 종류 → 이름 키(키 문자열을 그대로 둔다 — locale-unused-keys 가 소스에서 키를 찾는다). */
const KIND_KEYS: Record<string, string> = {
  skill: 'ui:docs-health.kind.skill',
  agent: 'ui:docs-health.kind.agent',
  command: 'ui:docs-health.kind.command',
  ghost: 'ui:docs-health.kind.ghost',
  other: 'ui:docs-health.kind.other',
};

/** 문서 종류 표지. iconOnly 면 이름을 aria-label 로만 둔다(좁은 칸). */
/** 종류 → 아이콘 세트 이름. 옛 이름(ghost)은 경고 모양, 모르는 종류는 스킬 모양. */
const KIND_SHELL_ICONS: Record<string, ShellIconName> = { skill: 'skill', agent: 'agent', command: 'terminal', ghost: 'warn' };

export function DocKindTag({ kind, iconOnly = false }: { kind: string; iconOnly?: boolean }): ReactElement {
  const { t } = useTranslation();
  const k = kind in KIND_KEYS ? kind : 'other';
  const label = t(KIND_KEYS[k]);
  // 주 화면 아이콘 세트 16px — 문서 표 이름 앞 종류 아이콘(메타 조수 #2)과 같은 모양(5.0.1 #5, 예전 12px ToolIcon 원·Warn).
  const glyph = <ShellIcon name={KIND_SHELL_ICONS[k] ?? 'skill'} className="dh-kind-svg" />;
  return (
    <span className={`dh-kind dh-kind-${k}`} data-kind={kind} {...(iconOnly ? { 'aria-label': label, role: 'img' } : {})}>
      <span className="dh-kind-icon" aria-hidden="true">{glyph}</span>
      {iconOnly ? null : <span className="dh-kind-label">{label}</span>}
    </span>
  );
}

/** 히트율 또는 사례 수. 규칙이 없거나 분모가 0 이면 빈 표시(—). */
export function RuleRatioText({ rule }: { rule: Pick<DocRuleResult, 'called_turns' | 'manual_turns'> | null | undefined }): ReactElement {
  return <RatioText r={ruleRatio(rule)} />;
}

/** 비율 표기 하나(규칙 기반 ruleRatio 든 서버 제때 불림 rateRatio 든 같은 모양) — 문서 표·손볼 줄·상세가 같이 쓴다. */
export function RatioText({ r }: { r: RuleRatio }): ReactElement {
  const { t } = useTranslation();
  if (r.kind === 'none') return <span className="dh-ratio dh-faint" data-ratio="none" aria-hidden="true">-</span>;
  // 분모 0 — 이 기간에 불린 턴도 놓친 턴도 없다(K5 보강). 색 없이 흐리게, '사례 n/10' 툴팁은 1~9 에만.
  if (r.kind === 'empty') {
    return <span className="dh-ratio dh-faint" data-ratio="empty" data-tip={t('ui:docs-health.ratio.empty-tip')}>{t('ui:docs-health.ratio.empty')}</span>;
  }
  if (r.kind === 'count') {
    return (
      <span className="dh-ratio dh-faint" data-ratio="count" data-tip={t('ui:docs-health.ratio.cases-tip', { needed: r.needed })}>
        {t('ui:docs-health.ratio.cases', { count: r.total, needed: r.needed })}
      </span>
    );
  }
  return (
    <span className="dh-ratio" data-ratio="rate">
      <b className="dh-num">{Math.round(r.rate * 100)}</b>
      <small>%</small>
    </span>
  );
}

/** 넓은 규칙(서명이 한 단어) — 손볼 문서 수에서 빠진다. 색 없이 사유는 툴팁. */
export function BroadRuleTag(): ReactElement {
  const { t } = useTranslation();
  return <span className="dh-tag" data-tip={t('ui:docs-health.broad.tip')}>{t('ui:docs-health.broad.label')}</span>;
}

/** 자동 호출 대상이 아닌 문서(사용자가 직접 부른다) — 놓침을 세지 않는다. */
export function ManualOnlyTag(): ReactElement {
  const { t } = useTranslation();
  return <span className="dh-tag" data-tip={t('ui:docs-health.manual-only.tip')}>{t('ui:docs-health.manual-only.label')}</span>;
}
