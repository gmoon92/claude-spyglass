/**
 * meta-docs-components.test.tsx — 카탈로그/검색/필터/배지 마크업 계약 (P4-02)
 *
 * 원본 meta-docs-view.js renderHtml/rowHtml/thHtml/metaDocTypeBadge/renderFilters/searchHtml 의
 * 셀렉터 계약을 renderToStaticMarkup 으로 고정한다. 컨트롤드(props) — store 무참조 leaf.
 * getCollator(getLocale) 결정론을 위해 'en' 로케일 고정.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { i18next } from '../../../lib/i18n';
import { MetaDocsCatalog } from '../MetaDocsCatalog';
import { MetaDocTypeBadge } from '../MetaDocTypeBadge';
import { MetaDocsSearch } from '../MetaDocsSearch';
import { MetaDocsFilterBar } from '../MetaDocsFilterBar';
import type { MetaDocRow } from '../meta-docs-sort';

beforeAll(async () => { await i18next.changeLanguage('en'); });
afterAll(async () => { await i18next.changeLanguage('ko'); });

// 컴포넌트는 useTranslation 으로 t 를 자체 구독한다(prop 주입 폐기). 테스트 t 는 vitest.setup
//   __setTestT 로 주입 — 키 passthrough + vars 를 ` k=v` 로 부착(empty-project 가 project 주입 검증).
//   afterEach 자동 복원 대응으로 각 테스트 전 재주입.
beforeEach(() => {
  globalThis.__setTestT?.((key, vars) => {
    let out = key;
    if (vars) for (const [k, v] of Object.entries(vars)) out += ` ${k}=${String(v)}`;
    return out;
  });
});

const ROWS: MetaDocRow[] = [
  { id: 1, type: 'agent', name: 'designer', source: 'projectSettings', source_root: '/proj/a', file_path: '/proj/a/designer.md', invocations: 12, last_used_at: 1_700_000_000_000, total_tokens: 3400, description: 'desc here' },
  { id: 2, type: 'skill', name: 'committer', source: 'userSettings', source_root: null, invocations: 0, last_used_at: null, total_tokens: 0 },
  { id: null, type: 'skill', name: 'ghost', source: null, source_root: null, invocations: 3, last_used_at: 1_600_000_000_000, total_tokens: 10 },
];

// ── MetaDocTypeBadge ───────────────────────────────────────────────────────────
describe('MetaDocTypeBadge — 타입 칩 SSoT (view.js:811)', () => {
  it('agent → tool-chip-agent + Agent 아이콘 + AGENT 라벨', () => {
    const html = renderToStaticMarkup(<MetaDocTypeBadge type="agent" />);
    expect(html).toContain('tool-chip-agent');
    expect(html).toContain('meta-doc-type-agent');
    expect(html).toContain('AGENT');
    expect(html).toContain('tool-icon-agent'); // ToolIcon('Agent')
  });
  it('skill → tool-chip-skill + SKILL', () => {
    const html = renderToStaticMarkup(<MetaDocTypeBadge type="skill" />);
    expect(html).toContain('tool-chip-skill');
    expect(html).toContain('SKILL');
    expect(html).toContain('tool-icon-skill');
  });
  it('command → skill 색(금색 합류, view.js:815)', () => {
    const html = renderToStaticMarkup(<MetaDocTypeBadge type="command" />);
    expect(html).toContain('tool-chip-skill');
    expect(html).toContain('COMMAND');
  });
});

// ── MetaDocsCatalog ──────────────────────────────────────────────────────────────
describe('MetaDocsCatalog — 테이블 마크업 (view.js:682-704)', () => {
  it('빈 rows → state-empty (global)', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={[]} />);
    expect(html).toContain('state-empty');
    expect(html).not.toContain('meta-docs-table');
  });
  it('빈 rows + project 미매칭 → empty-project 안내', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={[]} project="myproj" matched={false} />);
    expect(html).toContain('state-empty');
    expect(html).toContain('myproj');
  });
  it('rows → meta-docs-table + 7 thead 컬럼(규칙 놓침 포함, 중단은 5.0.1 에서 숨김)', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} />);
    expect(html).toContain('meta-docs-table');
    expect((html.match(/data-meta-sort=/g) ?? []).length).toBe(7);
    expect(html).toContain('data-meta-sort="invocations"');
    expect(html).toContain('data-meta-sort="last_used_at"');
  });
  it('행 → meta-doc-row + data-type/data-name (view.js:786)', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} />);
    expect(html).toContain('data-name="designer"');
    expect(html).toContain('data-type="agent"');
  });
  it('orphan 행(id null) → meta-doc-orphan + 경로 라벨 (orphan 필터에서만 노출)', () => {
    // orphan 은 기본 all 목록에서 제외되므로 orphan 필터로 명시해야 노출된다.
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} display="orphan" />);
    expect(html).toContain('meta-doc-orphan');
    expect(html).toContain('meta-doc-source-orphan');
  });
  it('unused 행(inv 0, id!=null) → meta-doc-unused', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} />);
    expect(html).toContain('meta-doc-unused');
  });
  it('정렬 상태 prop → 해당 th aria-sort/sort-desc', () => {
    const html = renderToStaticMarkup(
      <MetaDocsCatalog rows={ROWS} sort={{ key: 'invocations', dir: 'desc' }} />,
    );
    expect(html).toContain('aria-sort="descending"');
    expect(html).toContain('sort-desc');
  });
  it('정렬 적용 → 행 순서 (invocations desc: designer(12),ghost(3),committer(0); 전체는 미등록 호출 포함)', () => {
    const html = renderToStaticMarkup(
      <MetaDocsCatalog rows={ROWS} sort={{ key: 'invocations', dir: 'desc' }} />,
    );
    const order = [...html.matchAll(/data-name="([^"]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(['designer', 'ghost', 'committer']);
  });
  it('display=unused 필터 → committer 만', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} display="unused" />);
    const order = [...html.matchAll(/data-name="([^"]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(['committer']);
  });
  it('searchTerm 필터 → 비매칭 행 hidden 속성 (view.js:1019 동치)', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} searchTerm="design" />);
    // designer 만 visible — committer·ghost(미등록 호출, 전체에 포함)는 hidden.
    expect(html).toContain('data-name="designer"');
    expect(html).toMatch(/data-name="committer"[^>]*hidden/);
    expect(html).toMatch(/data-name="ghost"[^>]*hidden/);
  });
});

// ── MetaDocsSearch ──────────────────────────────────────────────────────────────
describe('MetaDocsSearch — 검색 입력 (view.js:890, P2-08 SearchBox 재사용)', () => {
  it('value prop 반영 + 검색 input 렌더', () => {
    const html = renderToStaticMarkup(<MetaDocsSearch value="abc" placeholder="search…" clearLabel="clear" onSearch={() => {}} />);
    expect(html).toContain('feed-search-input');
    expect(html).toContain('value="abc"');
  });
  it('빈 value → clear 버튼 미노출(visible 없음)', () => {
    const html = renderToStaticMarkup(<MetaDocsSearch value="" placeholder="" clearLabel="clear" onSearch={() => {}} />);
    expect(html).not.toMatch(/feed-search-clear[^"]*visible/);
  });
});

// ── MetaDocsFilterBar ────────────────────────────────────────────────────────────
describe('MetaDocsFilterBar — 타입/표시/includeDeleted (view.js:836-908)', () => {
  it('type/display 그룹 + 버튼 셀렉터 (data-meta-filter)', () => {
    const html = renderToStaticMarkup(
      <MetaDocsFilterBar type="all" display="all" includeDeleted={false} />,
    );
    expect(html).toContain('data-meta-filter="type"');
    expect(html).toContain('data-meta-filter="display"');
    expect(html).toContain('meta-doc-filter-btn');
  });
  it('active type → 해당 버튼 active + aria-pressed', () => {
    const html = renderToStaticMarkup(
      <MetaDocsFilterBar type="agent" display="all" includeDeleted={false} />,
    );
    // agent 버튼이 active
    expect(html).toMatch(/data-value="agent"[^>]*class="[^"]*active|class="[^"]*active[^"]*"[^>]*data-value="agent"/);
  });
  it('includeDeleted 토글 체크박스 (data-meta-include-deleted)', () => {
    const html = renderToStaticMarkup(
      <MetaDocsFilterBar type="all" display="all" includeDeleted />,
    );
    expect(html).toContain('data-meta-include-deleted');
    expect(html).toContain('checked');
  });
  it('showOrphan 기본값(미지정) → orphan 버튼 노출 (기존 동작 보존)', () => {
    const html = renderToStaticMarkup(
      <MetaDocsFilterBar type="all" display="all" includeDeleted={false} />,
    );
    expect(html).toContain('data-value="orphan"');
  });
  it('showOrphan=false → orphan 버튼 숨김 (0건 시 노이즈 제거)', () => {
    const html = renderToStaticMarkup(
      <MetaDocsFilterBar type="all" display="all" includeDeleted={false} showOrphan={false} />,
    );
    expect(html).not.toContain('data-value="orphan"');
    // all/unused 는 그대로 노출
    expect(html).toContain('data-value="unused"');
  });
});

// ux-clarity 점검 M-2: 이름당 1행 — 같은 이름이 다른 경로에도 있으면 경로 열에 '+N' 과 경로 목록 툴팁.
describe('MetaDocsCatalog — 다른 정의 위치 표시', () => {
  it('sources 에 다른 경로가 있으면 +N 을 붙이고, 없으면 붙이지 않는다', () => {
    const shared: MetaDocRow = {
      id: 7, type: 'skill', name: 'commit', source: 'projectSettings', source_root: '/p/hub',
      file_path: '/p/hub/.claude/skills/commit/SKILL.md', invocations: 36,
      sources: [
        { id: 7, source: 'projectSettings', source_root: '/p/hub', file_path: '/p/hub/.claude/skills/commit/SKILL.md' },
        { id: 8, source: 'projectSettings', source_root: '/p/toy', file_path: '/p/toy/.claude/skills/commit/SKILL.md' },
      ],
    };
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={[shared, ROWS[0]]} />);
    expect(html.match(/meta-doc-other-locations/g)).toHaveLength(1);
    expect(html).toContain('+1');
    expect(html).toContain('ui:meta-docs-view.other-locations-tip count=1 list=/p/toy/.claude/skills/commit/SKILL.md');
  });
});

// ux-clarity 점검 M-5·M-6: '호출' 은 완료만 세고 실패는 따로, 토큰 열은 무엇의 토큰인지 밝힌다.
describe('MetaDocsCatalog — 실패 수와 토큰의 뜻', () => {
  const doc: MetaDocRow = {
    id: 9, type: 'skill', name: 'blog-editor', source: 'projectSettings', source_root: '/p/hub',
    file_path: '/p/hub/x/SKILL.md', invocations: 13, failures: 1, total_tokens: 500,
  };
  it('실패가 있으면 호출 수 옆에 따로 보인다(완료 13 · 실패 1)', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={[doc, ROWS[0]]} />);
    expect(html).toContain('>13<');
    expect(html.match(/meta-doc-failures/g)).toHaveLength(1);
    expect(html).toContain('ui:meta-docs-view.failures-label count=1');
    expect(html).toContain('ui:meta-docs-view.failures-tip count=1 attempts=14');
  });
  it('호출·토큰 열 머리에 뜻 툴팁을 단다', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={[doc]} />);
    expect(html).toContain('data-tip="ui:meta-docs-view.col-invocations-tip"');
    expect(html).toContain('data-tip="ui:meta-docs-view.col-total-tokens-tip"');
  });
  it('에이전트 행에는 하위 작업이 실제로 쓴 토큰을 따로 한 줄 보인다', () => {
    const agent: MetaDocRow = { ...ROWS[0], name: 'designer' };
    const agentTokens = new Map([['designer', { runs: 2, total: 1_500_000, input: 10, output: 20, cacheWrite: 30, cacheRead: 1_499_940 }]]);
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={[agent]} agentTokens={agentTokens} />);
    expect(html).toContain('meta-doc-agent-run-tokens');
    expect(html).toContain('ui:meta-docs-view.agent-run-tokens tokens=1.5M');
  });
});

// ux-clarity 점검 M-12: 빌트인·플러그인 호출은 '미등록 호출' 대신 '빌트인·플러그인' 으로 표시한다.
describe('MetaDocsCatalog — 빌트인·플러그인 표시', () => {
  it('Explore·플러그인 스킬은 external 라벨, 진짜 미등록은 orphan 라벨', () => {
    const rows: MetaDocRow[] = [
      { id: null, type: 'agent', name: 'Explore', invocations: 8 },
      { id: null, type: 'skill', name: 'git:commit', invocations: 3 },
      { id: null, type: 'skill', name: 'gpt-review', invocations: 2 },
    ];
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={rows} />);
    expect(html.match(/meta-doc-source-external"/g)).toHaveLength(2);
    expect(html.match(/meta-doc-source-orphan"/g)).toHaveLength(1);
    expect(html.match(/meta-doc-orphan/g)).toHaveLength(1); // 행 강조도 진짜 미등록만
  });
});
