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
import { LANGS, loadLocale, msg } from '../../../test-support/locales';
import { RequestTableHead } from '../../../components/render/RequestTableHead';
import { TypeBadge } from '../../../components/render/badges';
import { MetaDocTypeBadge } from '../../meta-docs/MetaDocTypeBadge';

beforeEach(() => {
  (globalThis as { __setTestT?: (fn: (key: string) => string) => void }).__setTestT?.((key) => `t:${key}`);
});

type Ui = Record<string, string>;
const ALL: Array<[string, Ui]> = LANGS.map((l) => [l, loadLocale(l, 'ui')]);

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

describe("도구 탭 '토큰' — 대시보드 토큰과 다른 뜻을 라벨·툴팁에 밝힌다(ux-clarity 결정1)", () => {
  // 도구 행 토큰 = 그 도구를 실행한 응답의 입력+출력(캐시 제외). 같은 응답은 도구마다 한 번(storage response-key).
  const DIFF: Record<string, { label: RegExp; cache: RegExp; dashboard: RegExp }> = {
    ko: { label: /응답/, cache: /캐시 쓰기·읽기/, dashboard: /대시보드 '토큰'/ },
    en: { label: /[Rr]esponse/, cache: /[Cc]ache write and cache read/, dashboard: /dashboard 'Tokens'/ },
    ja: { label: /応答/, cache: /キャッシュ書き込み・キャッシュ読み取り/, dashboard: /ダッシュボードの「トークン」/ },
    zh: { label: /响应/, cache: /缓存写入和缓存读取/, dashboard: /仪表盘的「词元」/ },
  };
  it.each(LANGS)('%s', (lang) => {
    expect(msg(lang, 'ui:tool-stats.col-tokens')).toMatch(DIFF[lang].label);
    const tip = msg(lang, 'ui:tool-stats.col-tokens-title') ?? '';
    expect(tip).toMatch(DIFF[lang].cache);
    expect(tip).toMatch(DIFF[lang].dashboard);
    expect(msg(lang, 'ui:tool-stats.col-pct-title')).toMatch(DIFF[lang].label);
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
  const at = (ui: Ui, key: string): unknown => ui[key];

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

// ux-clarity D-17: 상단 '평균'·P95 는 도구 실행 시간(aggregate-latency.ts, type='tool_call' AND event_type='tool')이다.
//   81d632d 가 툴팁을 "사용자 입력 응답 시간" 으로 잘못 확정한 적이 있어 라벨·툴팁이 도구 실행을 말하는지 고정한다.
describe('평균·P95 — 실제 값(도구 실행 시간)에 맞는 라벨·툴팁', () => {
  const TOOL = { ko: /도구/, en: /tool/i, ja: /ツール/, zh: /工具/ };
  const USER_INPUT = { ko: /사용자 입력/, en: /user input/i, ja: /ユーザー入力/, zh: /用户输入/ };
  for (const lang of LANGS) {
    it(`${lang}: 라벨·툴팁이 도구 실행을 말하고 '사용자 입력 응답' 이라 하지 않는다`, () => {
      const texts = [
        'html.timeline-meta.avg-label',
        'html.timeline-meta.p95-label',
        'stat-tooltip.avg-duration.title',
        'stat-tooltip.avg-duration.desc',
        'stat-tooltip.p95.desc',
      ].map((k) => msg(lang, k, 'ui') ?? `(없음: ${k})`);
      for (const s of texts) {
        expect(s, s).toMatch(TOOL[lang]);
        expect(s, s).not.toMatch(USER_INPUT[lang]);
      }
    });
  }
});

// ux-clarity D5 남은 것: 요청 표 입력·출력·캐시 머리, 타입 배지, 프로젝트·세션 머리, 세션 번호, SYSTEM 라이브러리 열, 턴 번호,
//   메타 문서 종류 배지에 뜻 툴팁을 단다. 개발자 말 툴팁 3개(cwd 재스캔, system 배열 idx[0], user(global))는 쉬운 말로.

describe('D5 — 남은 용어 툴팁', () => {
  it('요청 표 입력·출력·캐시 머리에 툴팁', () => {
    const html = renderToStaticMarkup(<table><RequestTableHead /></table>);
    for (const c of ['in', 'out', 'cache']) {
      expect(html).toContain(`data-cell="${c}" style="text-align:right" data-tip="t:ui:html.requests-panel.col-${c}-tip"`);
    }
  });

  it('타입 배지·메타 문서 종류 배지 툴팁은 이름이 아니라 뜻', () => {
    expect(renderToStaticMarkup(<TypeBadge type="tool_call" />)).toContain('data-tip="t:badges:renderers.type.tool-call-tip"');
    expect(renderToStaticMarkup(<MetaDocTypeBadge type="command" />)).toContain('data-tip="t:ui:meta-docs-view.type-tip-command"');
  });

  it('새 툴팁 키가 4개 언어에 있고, 개발자 말이 없다', () => {
    const DEV = /cwd|idx\[|system 배열|system array|system 配列|system 数组|user\(global\)/i;
    const KEYS = [
      'ui:html.requests-panel.col-in-tip', 'ui:html.requests-panel.col-out-tip', 'ui:html.requests-panel.col-cache-tip',
      'ui:html.left-panel.th-project-tip', 'ui:html.left-panel.th-session-tip', 'ui:html.left-panel.session-id-tip',
      'ui:html.left-panel.sync-title', 'ui:left-panel.global-row-title', 'ui:llm-input.segment-count-title',
      'ui:syslib.col-hash-tip', 'ui:syslib.col-segments-tip', 'ui:syslib.col-refs-tip',
      'ui:detail-view.turn-marker-tip',
      'ui:meta-docs-view.type-tip-agent', 'ui:meta-docs-view.type-tip-skill', 'ui:meta-docs-view.type-tip-command',
      ...['prompt', 'tool-call', 'system', 'response'].map((k) => `badges:renderers.type.${k}-tip`),
    ];
    for (const lang of LANGS) {
      for (const key of KEYS) {
        const s = msg(lang, key);
        expect(s, `${lang} ${key}`).toBeTruthy();
        expect(s, s).not.toMatch(DEV);
      }
    }
  });
});
