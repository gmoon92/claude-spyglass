/**
 * features/meta-docs/MetaDocTypeBadge.tsx — Behavior Definitions 타입 칩 (P4-02)
 *
 * 원본: assets/js/meta-docs-view.js metaDocTypeBadge (view.js:811).
 *  - agent         → 주황 bullseye : ToolIcon('Agent') + .tool-chip-agent (색 SSoT)
 *  - skill/command → 금색 fish-eye : ToolIcon('Skill') + .tool-chip-skill (command 은 Skill 합류, view.js:815)
 *  - 글리프/색 hex 직접 지정 금지(arch §2.1 SSoT) → render/badges ToolIcon 위임. currentColor 상속.
 *  - 라벨은 type.toUpperCase()(원본 view.js:817). 클래스: tool-chip agent-chip {tone} meta-doc-type meta-doc-type-{safe}.
 *
 * @module features/meta-docs/MetaDocTypeBadge
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ToolIcon } from '../../components/render/badges';

/**
 * 메타 문서 type → 서클(눈알) 글리프 ToolIcon 이름 매핑 SSoT (view.js:811-815).
 *  - agent         → 'Agent' (주황 bullseye)
 *  - skill·command → 'Skill' (금색 fish-eye — command 은 Skill 합류)
 * 배지(MetaDocTypeBadge)와 좌측 랭킹 mini-bar(MetaDocsBehaviorBars)가 동일 글리프를 공유하도록 단일화.
 */
export function metaDocIconName(type: string | null | undefined): 'Agent' | 'Skill' {
  return String(type ?? '').toLowerCase() === 'agent' ? 'Agent' : 'Skill';
}

/** 종류 → 뜻 툴팁 키(D5). 정적 키로 둬야 미사용 키 검사가 쓰임을 본다. */
const TYPE_TIP_KEYS: Record<string, string> = {
  agent: 'ui:meta-docs-view.type-tip-agent',
  skill: 'ui:meta-docs-view.type-tip-skill',
  command: 'ui:meta-docs-view.type-tip-command',
};

export function MetaDocTypeBadge({ type }: { type: string | null | undefined }): ReactElement {
  const { t } = useTranslation();
  const safe = String(type ?? '').toLowerCase();
  const isAgent = safe === 'agent';
  const iconName = metaDocIconName(type); // skill·command 은 Skill fish-eye 글리프
  const toneCls = isAgent ? 'tool-chip-agent' : 'tool-chip-skill'; // 색 SSoT
  const label = safe.toUpperCase();
  // 종류 이름(AGENT·SKILL·COMMAND)은 원문 유지(용어표), 뜻은 툴팁으로(D5).
  const tipKey = TYPE_TIP_KEYS[safe] ?? null;
  return (
    <span
      className={`tool-chip agent-chip ${toneCls} meta-doc-type meta-doc-type-${safe}`}
      {...(tipKey ? { 'data-tip': t(tipKey) } : {})}
    >
      <ToolIcon toolName={iconName} />
      <span className="agent-chip-name">{label}</span>
    </span>
  );
}
