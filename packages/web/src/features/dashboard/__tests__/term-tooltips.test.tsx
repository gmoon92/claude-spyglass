/**
 * 용어 툴팁 회귀 테스트 (ux-clarity D5 — 용어 사전을 툴팁으로).
 *
 * 재현한 문제:
 *  - 캐시 패널 라벨이 'Hit Rate'·'Creation / Read'·'stable'/'building' 영문 하드코딩이라 언어를 바꿔도 그대로였다.
 *  - 도구 표 머리(Tool·평균 응답·호출·토큰·기여도·오류)에 뜻 설명이 없었고, 'Tool'·'duration unavailable…' 은 영문 고정이었다.
 *  - 지표 줄 'P95' 라벨이 하드코딩이었다.
 *  - 이미 있던 툴팁도 개발자 말(tool_call·ended_at·SSE·green/orange·Write/Read·카탈로그·Task·서브에이전트·팬아웃·p95×2)로
 *    쓰여 비개발자가 읽을 수 없었다.
 *
 * 검증 핵심:
 *  - 컴포넌트는 라벨·툴팁을 언어리소스 키로 그린다(t stub `t:<key>` 로 키를 확인).
 *  - 다시 쓴 툴팁 문구에 개발자 말이 없고, 새 키가 4개 언어에 모두 있다.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CachePanel } from '../CachePanel';
import { ToolStatsMatrix } from '../ToolStatsMatrix';
import { TimelineMeta } from '../../../components/TimelineMeta';
import type { ToolStatRow } from '../tool-stats-sort';
import koUi from '../../../../locales/ko/ui.json';
import enUi from '../../../../locales/en/ui.json';
import jaUi from '../../../../locales/ja/ui.json';
import zhUi from '../../../../locales/zh/ui.json';

beforeEach(() => {
  (globalThis as { __setTestT?: (fn: (key: string) => string) => void }).__setTestT?.((key) => `t:${key}`);
});

type Ui = Record<string, any>;
const ALL: Array<[string, Ui]> = [['ko', koUi], ['en', enUi], ['ja', jaUi], ['zh', zhUi]];

// 렌더는 it 안에서 한다 — describe 본문은 beforeEach(t stub 주입)보다 먼저 실행된다.
describe('CachePanel — 라벨을 언어리소스로', () => {
  const render = (): string => renderToStaticMarkup(
    <CachePanel data={{ hitRate: 0.85, cacheReadTokens: 800, cacheCreationTokens: 200, totalInputTokens: 0 }} />,
  );
  it('적중률·쓰기/읽기 라벨이 키로 그려진다(영문 하드코딩 없음)', () => {
    const html = render();
    expect(html).toContain('t:ui:cache-panel.hit-rate.title');
    expect(html).toContain('t:ui:cache-panel.ratio.label');
    expect(html).not.toMatch(/>Hit Rate<|>Creation \/ Read</);
  });
  it('stable/building 대신 언어리소스 상태 문구', () => {
    expect(render()).toContain('t:ui:cache-panel.ratio.stable');
    const building = renderToStaticMarkup(
      <CachePanel data={{ hitRate: 0.5, cacheReadTokens: 50, cacheCreationTokens: 50, totalInputTokens: 0 }} />,
    );
    expect(building).toContain('t:ui:cache-panel.ratio.building');
  });
});

const TS_ROWS: ToolStatRow[] = [
  { tool_name: 'Bash', avg_duration_ms: 0, call_count: 10, total_tokens: 1000, pct_of_total_tokens: 40, error_count: 2 },
];

describe('ToolStatsMatrix — 열 머리 뜻 툴팁', () => {
  const render = (): string => renderToStaticMarkup(<ToolStatsMatrix stats={TS_ROWS} />);
  it('모든 열 머리에 data-tip(언어리소스 키)', () => {
    const html = render();
    for (const col of ['tool', 'avg', 'calls', 'tokens', 'pct', 'errors']) {
      expect(html).toMatch(new RegExp(`data-ts-sort="${col}"[^>]*data-tip="t:ui:tool-stats\\.col-${col}-title"`));
    }
  });
  it("'Tool' 열 이름과 '실행 시간 없음' 툴팁도 언어리소스", () => {
    const html = render();
    expect(html).toContain('t:ui:tool-stats.col-tool<');
    expect(html).toContain('t:ui:tool-stats.duration-unavailable');
    expect(html).not.toContain('duration unavailable for older data');
  });
});

describe('TimelineMeta — P95 라벨', () => {
  it('P95 라벨을 언어리소스 키로 그린다', () => {
    const html = renderToStaticMarkup(
      <TimelineMeta summary={{ totalSessions: 1, totalRequests: 1, totalTokens: 1, activeSessions: 0, avgDurationMs: null, p95DurationMs: 1200, errorRate: null }} />,
    );
    expect(html).toContain('t:ui:html.timeline-meta.p95-label');
  });
});

describe('툴팁 문구 — 개발자 말 없이, 4개 언어', () => {
  const PLAIN: Array<[string, RegExp]> = [
    ['stat-tooltip.avg-duration.desc', /tool_call|prompt|LLM/i],
    ['stat-tooltip.p95.desc', /tool_call|prompt|백분위|percentile|百分位/i],
    ['stat-tooltip.sessions.desc', /claude 명령|claude command|claude コマンド|claude 命令/i],
    ['cache-panel.hit-rate.desc', /green ·|orange ·|: red|プロンプト|提示词/i],
    ['cache-panel.ratio.desc', /Write|Read|stable|building/],
    ['meta-docs-view.card-used-title', /카탈로그|catalog|カタログ|目录/i],
    ['meta-docs-view.card-unused-title', /카탈로그|catalog|カタログ|目录/i],
    ['meta-docs-view.card-orphan-title', /카탈로그|catalog|カタログ|目录/i],
    ...['cat-Agent', 'cat-Skill', 'cat-MCP', 'cat-Native', 'anomaly'].map(
      (k): [string, RegExp] => [`obs-tooltip.${k}.desc`, /Task|SKILL\.md|[Ss]ub-agent|서브에이전트|サブエージェント|子代理|[Ff]an-out|팬아웃|ファンアウト|扇出|p95×2|Read ?\/ ?Write/],
    ),
  ];
  const at = (ui: Ui, path: string): unknown => path.split('.').reduce<any>((o, k) => o?.[k], ui);

  it.each(ALL)('%s — 다시 쓴 문구에 개발자 말이 없다', (_lang, ui) => {
    for (const [path, banned] of PLAIN) {
      const v = at(ui, path);
      expect(typeof v, path).toBe('string');
      expect(v as string, path).not.toMatch(banned);
    }
  });

  it.each(ALL)('%s — 새 키가 모두 있다', (_lang, ui) => {
    const keys = [
      'cache-panel.ratio.label', 'cache-panel.ratio.stable', 'cache-panel.ratio.building',
      'tool-stats.col-tool', 'tool-stats.duration-unavailable',
      ...['tool', 'avg', 'calls', 'tokens', 'pct', 'errors'].map((c) => `tool-stats.col-${c}-title`),
      'html.timeline-meta.p95-label',
    ];
    for (const k of keys) expect(at(ui, k), k).toBeTruthy();
  });
});
