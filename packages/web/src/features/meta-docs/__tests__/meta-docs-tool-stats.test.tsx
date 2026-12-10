/**
 * meta-docs-tool-stats.test.tsx — MetaDocsToolStats(P3-09 패널 위임) (P4-03)
 *
 * arch §2.2: P4-03 은 tool-stats 컴포넌트를 재구현하지 않고 P3-09 ToolStatsMatrix 를 mount/표시만.
 * 셸이 docs/tools 탭 분기로 mount(view.js:316 loadProjectToolStats). 본 테스트는 위임 계약 + 탭 가시성.
 * 셀렉터 계약(ts-mx-*)은 ToolStatsMatrix(P3-09)에서 이미 고정 — 여기선 mount/empty/ToolIcon 슬롯만.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MetaDocsToolStats } from '../MetaDocsToolStats';
import type { ToolStatRow } from '../../dashboard/tool-stats-sort';

// i18n t 는 위임 대상 ToolStatsMatrix 가 useTranslation 으로 자체 구독한다(prop 폐기).
//   테스트는 vitest.setup 기본 passthrough(키 그대로 반환)에 의존.

const STATS: ToolStatRow[] = [
  { tool_name: 'Read', call_count: 10, error_count: 0, total_tokens: 5000, avg_duration_ms: 120 },
  { tool_name: 'mcp__redmine__getIssue', call_count: 3, error_count: 1, total_tokens: 800, avg_duration_ms: 400 },
];

describe('MetaDocsToolStats — P3-09 ToolStatsMatrix 위임 (arch §2.2)', () => {
  it('stats 주입 → ts-mx 매트릭스 mount', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsToolStats, { stats: STATS }));
    expect(html).toContain('ts-mx');
    expect(html).toContain('Read');
  });
  it('빈 stats → no-data 빈 상태(ToolStatsMatrix 위임)', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsToolStats, { stats: [] }));
    expect(html).toContain('state-empty');
  });
  it('ToolIcon 슬롯 주입 → mcp 도구 아이콘 (P3-09 renderIcon 계약)', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsToolStats, { stats: STATS }));
    // mcp__ 도구는 tool-icon-mcp 라우팅(badges ToolIcon).
    expect(html).toContain('tool-icon-mcp');
  });
});

// ux-clarity 점검 M-7: 평균은 21분짜리 한 번에 끌려간다 — 중앙값과 P95 를 보이고, Skill·Agent 는 시간을 재지 않는다.
describe('도구 탭 실행 시간 — 중앙값·P95', () => {
  const rows: ToolStatRow[] = [
    { tool_name: 'Bash', call_count: 100, avg_duration_ms: 2666, p50_duration_ms: 127, p95_duration_ms: 8965 },
    { tool_name: 'Agent(Explore)', call_count: 8, avg_duration_ms: 11.6, p50_duration_ms: 5, p95_duration_ms: 40 },
    { tool_name: 'Skill(commit)', call_count: 30, avg_duration_ms: 3, p50_duration_ms: 2, p95_duration_ms: 4 },
  ];
  // 5.0.1 DH-4: P95 는 실행 시간 칸 아래 작은 글자가 아니라 자기 열(시안).
  it('평균 대신 중앙값을 보이고, P95 는 자기 열에 보인다', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsToolStats, { stats: rows }));
    expect(html).toContain('>127ms<');
    expect(html).not.toContain('2.7s');
    expect(html).toContain('>9.0s<');
    expect(html).not.toContain('ui:tool-stats.p95-sub');
  });
  it('Skill·Agent 행은 실행 시간을 — 로 두고 이유를 툴팁으로 밝힌다', () => {
    // 5.0.1 T1: Skill·Agent 는 '문서 호출' 묶음(기본은 첫 묶음만 펼침) — 그 묶음만 있는 표로 본다.
    const html = renderToStaticMarkup(createElement(MetaDocsToolStats, { stats: rows.slice(1) }));
    expect(html.match(/data-duration-not-measured="true"/g)).toHaveLength(2);
    expect(html).toContain('ui:tool-stats.duration-not-measured');
    expect(html).not.toContain('>5ms<');
  });
});
