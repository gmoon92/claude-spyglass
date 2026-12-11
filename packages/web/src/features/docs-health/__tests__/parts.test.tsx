/**
 * features/docs-health/parts.tsx — 문서 건강 공용 부품(본 화면·상세 패널이 함께 쓴다)
 *
 *  - DocKindTag: 스킬·에이전트·명령·옛 이름 표지. 글리프는 카탈로그와 같은 ToolIcon(metaDocIconName).
 *  - RuleRatioText: ruleRatio 결과 → '사례 n/10'(10 미만, 기획 K5) 또는 'n%'. 분모 0 이면 빈 표시.
 *  - BroadRuleTag: 색 없는 '넓은 규칙' 꼬리표 + 사유 툴팁(K9).
 *  - ManualOnlyTag: 자동 호출 대상이 아닌 문서 표지(K2).
 *  - DH_MASK_CLASS: 가리기 대상 클래스(state.css 가리기 목록).
 * 테스트 t 는 키를 그대로 돌려준다(vitest.setup).
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DocKindTag, RuleRatioText, BroadRuleTag, ManualOnlyTag, DH_MASK_CLASS } from '../parts';

describe('DocKindTag', () => {
  it.each([
    ['skill', 'ui:docs-health.kind.skill'],
    ['agent', 'ui:docs-health.kind.agent'],
    ['command', 'ui:docs-health.kind.command'],
    ['ghost', 'ui:docs-health.kind.ghost'],
  ])('%s → %s', (kind, key) => {
    const html = renderToStaticMarkup(<DocKindTag kind={kind} />);
    expect(html).toContain(key);
    expect(html).toContain(`data-kind="${kind}"`);
  });
  it('모르는 종류는 "문서" 로', () => {
    expect(renderToStaticMarkup(<DocKindTag kind="plugin-x" />)).toContain('ui:docs-health.kind.other');
  });
  it('iconOnly 면 이름을 aria-label 로만 둔다', () => {
    const html = renderToStaticMarkup(<DocKindTag kind="agent" iconOnly />);
    expect(html).toContain('aria-label="ui:docs-health.kind.agent"');
    expect(html).not.toContain('>ui:docs-health.kind.agent<');
  });
});

describe('RuleRatioText', () => {
  it('분모 10 미만은 사례 n/10 과 툴팁', () => {
    const html = renderToStaticMarkup(<RuleRatioText rule={{ called_turns: 3, manual_turns: 2 }} />);
    expect(html).toContain('ui:docs-health.ratio.cases');
    expect(html).toContain('data-ratio="count"');
    expect(html).toContain('ui:docs-health.ratio.cases-tip');
  });
  it('분모 10 이상은 % (반올림)', () => {
    const html = renderToStaticMarkup(<RuleRatioText rule={{ called_turns: 4, manual_turns: 25 }} />);
    expect(html).toContain('data-ratio="rate"');
    expect(html).toContain('14');
    expect(html).toContain('%');
  });
  it('규칙이 없으면 빈 표시', () => {
    expect(renderToStaticMarkup(<RuleRatioText rule={null} />)).toContain('data-ratio="none"');
  });
  it('분모 0 은 흐린 사례 없음 + 툴팁(K5 보강), 사례 n/10 툴팁은 쓰지 않음', () => {
    const html = renderToStaticMarkup(<RuleRatioText rule={{ called_turns: 0, manual_turns: 0 }} />);
    expect(html).toContain('data-ratio="empty"');
    expect(html).toContain('ui:docs-health.ratio.empty');
    expect(html).toContain('ui:docs-health.ratio.empty-tip');
    expect(html).toContain('dh-faint');
    expect(html).not.toContain('ui:docs-health.ratio.cases-tip');
  });
});

describe('꼬리표', () => {
  it('넓은 규칙: 색 없는 kind-tag 와 사유 툴팁', () => {
    const html = renderToStaticMarkup(<BroadRuleTag />);
    expect(html).toContain('ui:docs-health.broad.label');
    expect(html).toContain('data-tip="ui:docs-health.broad.tip"');
    expect(html).toContain('dh-tag');
    expect(html).not.toMatch(/warn|danger|error/);
  });
  it('직접 부르는 문서: 사유 툴팁', () => {
    const html = renderToStaticMarkup(<ManualOnlyTag />);
    expect(html).toContain('ui:docs-health.manual-only.label');
    expect(html).toContain('data-tip="ui:docs-health.manual-only.tip"');
  });
});

describe('가리기 — 흐림 대신 별칭(4.17 E5)', () => {
  it('DH_MASK_CLASS 를 쓰는 화면이 칸 안에서 PrivacyGuard 나 프로젝트 별칭(useProjectAliasOf)으로 원문을 가린다', () => {
    expect(DH_MASK_CLASS).toBe('dh-masked');
    for (const file of ['DocsHealthOverview.tsx', 'DocsHealthDetail.tsx']) {
      const src = readFileSync(join(__dirname, '..', file), 'utf8');
      const uses = (src.match(/DH_MASK_CLASS\}/g) ?? []).length + (src.match(/DH_MASK_CLASS`/g) ?? []).length;
      // 프로젝트 이름 칸은 '프로젝트 n' 별칭 도우미로 가린다(5.0.1 E5) — 그것도 가림으로 센다.
      const guards = (src.match(/<PrivacyGuard /g) ?? []).length + (src.match(/projectAlias\b/g) ?? []).length;
      expect(guards, file).toBeGreaterThanOrEqual(uses);
    }
  });
});
