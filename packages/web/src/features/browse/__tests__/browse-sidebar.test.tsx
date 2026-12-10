/**
 * browse-sidebar.test.tsx — BrowseSidebar 마크업 계약(관측 카드는 5.0.0 에서 뺌)
 *
 * 원본: index.html <aside class="left-panel"> 골격 + obs-panel.js 통계카드 3종.
 *
 * 전략(sidebar.test 선례 + 무 DOM 하네스):
 *  - 마크업/셀렉터 계약: renderToStaticMarkup 으로 검증(useEffect 미발화 → fetch/resize 리스너 부착 0).
 *  - 관측 카드 3종(cardBurnRate/cardCacheHealth/cardLivePulse)이 더는 없는지(5.0.0).
 *  - 리사이저 핸들(.panel-resize-handle / .panel-vertical-handle)·left-panel 골격 셀렉터 보존.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BrowseSidebar } from '../BrowseSidebar';

// SessionRow/fmtRelative 가 i18next.t 참조 → 기본 t(passthrough)는 vitest.setup 가 담당.
beforeAll(() => {
  (globalThis as unknown as { window?: object }).window =
    ((globalThis as unknown as { window?: object }).window as never) ?? ({} as never);
});
afterAll(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

// i18n 은 BrowseSidebar 가 useTranslation 으로 직접 구독(무전역 labeler 폐기). vitest.setup 기본 t 는
//   key passthrough → 힌트/세션카운트 단언은 ui.left-panel.* 키로(보간 검증은 __setTestT 주입 케이스).

function render(extra: { sessionsLoading?: boolean } = {}): string {
  return renderToStaticMarkup(
    <BrowseSidebar
      {...extra}
      projects={[{ project_name: 'alpha', total_tokens: 1000, active_count: 2 }]}
      sessions={[]}
      selectedProject={null}
      selectedSession={null}
    />,
  );
}

describe('BrowseSidebar — left-panel 골격 + 리사이저 셀렉터 계약', () => {
  it('left-panel aside 와 수평 리사이저 핸들을 렌더한다', () => {
    const html = render();
    expect(html).toContain('class="left-panel"');
    expect(html).toContain('data-testid="browse-sidebar"');
    expect(html).toContain('class="panel-resize-handle"');
  });

  it('수직 분할 핸들은 프로젝트 ↔ 세션 하나뿐이다(관측 카드를 빼며 세션 ↔ 카드 핸들도 뺐다)', () => {
    const html = render();
    expect(html).toContain('id="panelVerticalHandle"');
    expect(html).not.toContain('id="panelVerticalHandleBottom"');
    expect(html.match(/class="panel-vertical-handle"/g)?.length).toBe(1);
  });

  it('프로젝트 섹션과 세션 섹션을 별도 panel-section 두 벌로 분리한다', () => {
    const html = render();
    expect(html).toContain('id="browserProjectsSection"');
    expect(html).toContain('class="browser-projects-table"');
    expect(html).toContain('id="browserProjectsBody"');
    expect(html).toContain('id="browserSessionsSection"');
    expect(html).toContain('id="browserSessionsBody"');
  });

  it('세션 섹션은 panel-header(panel-label + sessionPaneHint)를 가진다', () => {
    const html = render();
    expect(html).toContain('class="panel-header"');
    expect(html).toContain('class="panel-label"');
    expect(html).toContain('id="sessionPaneHint"');
    // 미선택 프로젝트 = 모든 프로젝트 → ui.left-panel.all-sessions 힌트(useTranslation 직접 구독).
    expect(html).toContain('ui:left-panel.all-sessions');
  });

  it('미선택 프로젝트일 때 세션 hint 가 "모든 프로젝트 · n개" 다', () => {
    const html = render();
    expect(html).toContain('ui:left-panel.all-sessions');
    expect(html).not.toContain('ui:left-panel.select-project');
  });

  it('세션 첫 응답 전에는 hint 가 스켈레톤 — "모든 프로젝트 · 0개" 를 가짜 값으로 보이지 않는다(H1)', () => {
    const html = render({ sessionsLoading: true });
    expect(html).not.toContain('ui:left-panel.all-sessions');
    expect(html).toMatch(/id="sessionPaneHint"[^>]*>\s*<[^>]*class="sk /);
  });

  it('floating anomaly badge 는 hidden 으로 마운트된다(원본 ADR-006)', () => {
    const html = render();
    expect(html).toContain('id="anomalyBadge"');
    expect(html).toContain('hidden');
  });
});

describe('BrowseSidebar — 프로젝트 테이블 thead-browse(colgroup + 3컬럼 헤더)', () => {
  it('browser-projects-table 에 colgroup + thead.thead-browse 를 렌더한다(레거시 골격)', () => {
    const html = render();
    // colgroup 3컬럼 + thead-browse 1행.
    expect(html).toContain('<colgroup>');
    expect(html).toContain('class="thead-browse"');
    // thead 가 tbody(browserProjectsBody) 보다 먼저 등장(헤더 → 행 순서).
    expect(html.indexOf('thead-browse')).toBeLessThan(html.indexOf('id="browserProjectsBody"'));
  });

  it('thead-browse 라벨이 i18n 키(ui.html.left-panel.th-*)로 해석된다', () => {
    // 테스트 스텁 I18n.t 는 key passthrough → tt() 가 키를 그대로 반환하는지로 i18n 경로 입증.
    const html = render();
    expect(html).toContain('ui:html.left-panel.th-project');
    expect(html).toContain('ui:html.left-panel.th-session');
    expect(html).toContain('ui:html.left-panel.th-token');
  });

  it('세션 panel-label 이 i18n 키(ui.html.session-panel.label)로 해석된다', () => {
    const html = render();
    expect(html).toContain('ui:html.session-panel.label');
  });

  it('i18next.t 가 번역값을 주면 thead/panel-label 이 그 값으로 렌더된다', () => {
    // 로케일 해석 입증: 임시로 테스트 t 를 한국어 값 반환으로 교체(vitest.setup __setTestT).
    const dict: Record<string, string> = {
      'ui:html.left-panel.th-project': '프로젝트',
      'ui:html.left-panel.th-session': '세션',
      'ui:html.left-panel.th-token': '토큰',
      'ui:html.session-panel.label': '세션',
    };
    globalThis.__setTestT?.((key) => dict[key] ?? key);
    try {
      const html = render();
      expect(html).toContain('>프로젝트</th>');
      expect(html).toContain('>토큰</th>');
      expect(html).toContain('class="panel-label">세션</span>');
    } finally {
      globalThis.__resetTestT?.();
    }
  });

  it('chromeLabels prop 이 주어지면 i18n 해석보다 우선한다(호출처 override 계약)', () => {
    const html = renderToStaticMarkup(
      <BrowseSidebar
        projects={[{ project_name: 'alpha', total_tokens: 1000, active_count: 2 }]}
        sessions={[]}
        selectedProject={null}
        selectedSession={null}
          chromeLabels={{ thProject: 'P!', thSession: 'S!', thToken: 'T!', sessionPanelLabel: 'SP!' }}
      />,
    );
    expect(html).toContain('>P!</th>');
    expect(html).toContain('>S!</th>');
    expect(html).toContain('>T!</th>');
    expect(html).toContain('class="panel-label">SP!</span>');
  });
});

describe('BrowseSidebar — 업데이트 배지 없음(주 화면 v4 T-3: 상단 줄 한 곳)', () => {
  it('사이드바 아래 버전 배지(.left-panel-footer)를 그리지 않는다', () => {
    const html = render();
    expect(html).not.toContain('left-panel-footer');
    expect(html).not.toContain('update-badge');
  });
});

describe('BrowseSidebar — 세션 hint(선택 프로젝트)', () => {
  it('선택 프로젝트가 있으면 sessionCount(project, n) 힌트를 표시한다', () => {
    // 보간 vars(project/count) 전달을 검증 — __setTestT 로 키→`count:{project}:{count}` 매핑 주입.
    globalThis.__setTestT?.((key, vars) =>
      key === 'ui:left-panel.session-count' ? `count:${vars?.project}:${vars?.count}` : key,
    );
    try {
      const html = renderToStaticMarkup(
        <BrowseSidebar
          projects={[{ project_name: 'alpha', total_tokens: 1000, active_count: 2 }]}
          sessions={[
            { id: 's1', project_name: 'alpha' },
            { id: 's2', project_name: 'alpha' },
            { id: 's3', project_name: 'beta' },
          ]}
          selectedProject="alpha"
          selectedSession={null}
            />,
      );
      // alpha 세션 2개만 카운트.
      expect(html).toContain('count:alpha:2');
    } finally {
      globalThis.__resetTestT?.();
    }
  });
});

// 5.0.0 기획 대장 결정(msg_bd1060428541): 홈 왼쪽 아래 관측 카드 3개(토큰 최근 24시간 · 캐시 적중률 · 마지막 활동)를 뺀다.
// 원 토큰이 1차 크기로 다시 보여 D1 과 어긋나고, '사용량 오늘' 과 숫자가 헷갈리며, 캐시 적중률은 자세히와 겹쳤다.
describe('BrowseSidebar — 관측 카드 없음(5.0.0)', () => {
  it('왼쪽 패널 아래에 관측 카드 칸이 없고, 세션 목록이 마지막 칸이다', () => {
    const html = render();
    for (const id of ['panelTools', 'obsPanel', 'cardBurnRate', 'cardCacheHealth', 'cardLivePulse']) {
      expect(html).not.toContain(`id="${id}"`);
    }
    expect(html).not.toContain('data-obs-tooltip');
    expect(html).not.toContain('ui:obs-panel.');
    // 세션 섹션은 그대로 있다.
    expect(html).toContain('id="browserSessionsSection"');
  });
});
