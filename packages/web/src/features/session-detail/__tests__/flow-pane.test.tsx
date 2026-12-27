/**
 * flow-pane.test.tsx — FlowPane 조립체 + SessionLog.flowPane 슬롯 결합 (P3-06)
 *
 * 검증:
 *  - flow-pane <section data-region="flow"> 골격(원본 turn-views.js:982-999) + #turnList(5.2 세로 턴 목록).
 *  - 모든 턴의 칩 — 목록 동작은 turn-list.test.tsx 가 본다.
 *  - SessionLog 의 flowPane 슬롯에 주입 시 flow-pane 이 log-pane 보다 앞에 온다(SSoT 슬롯 계약).
 */
import './_dom-stub';
import { describe, it, expect, beforeAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FlowPane } from '../FlowPane';
import { SessionLog } from '../SessionLog';

// 칩 점프 ref — 렌더 스모크엔 타깃이 없으므로 null ref 스코프(chip-jump 안전 no-op).
const noopChipRefs = { logBodyRef: { current: null }, detailRootRef: { current: null } };

beforeAll(() => {
  // 루트 bun test(jsdom 부재)용 window 보장. i18n 은 vitest.setup 의 기본 t(passthrough)가 담당.
  (globalThis as any).window = (globalThis as any).window ?? {};
});

const r = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

function tool(id: string, tool_name: string, extra: Record<string, unknown> = {}) {
  return { id, type: 'tool_call', turn_id: 't1', timestamp: '2026-04-28T10:01:00Z', tool_name, ...extra };
}

const turns: any = [
  {
    turn_id: 't1',
    turn_index: 2,
    prompt: { preview: 'active prompt' },
    summary: { tokens_input: 10, tokens_output: 20, total_tokens: 30, tool_call_count: 7 },
    items: [{ kind: 'tool', request: tool('a1', 'Read') }],
  },
  {
    turn_id: 't0',
    turn_index: 1,
    prompt: { preview: 'older prompt' },
    summary: { total_tokens: 10 },
    items: [{ kind: 'tool', request: tool('a0', 'Bash') }],
  },
];

describe('FlowPane 골격', () => {
  it('flow-pane section + #turnList + flow-head 포함', () => {
    const html = r(<FlowPane turns={turns} activeTurnId="t1" sessionTotalTokens={40} chipRefs={noopChipRefs} />);
    expect(html).toContain('class="flow-pane"');
    expect(html).toContain('data-region="flow"');
    expect(html).toContain('id="turnList"');
    expect(html).toContain('id="flowHeadActive"');
    // 활성 턴 메타 — 복잡도 mid(tool_call_count 7), 비용 30/40=75%.
    expect(html).toContain('complexity-mid');
    expect(html).toMatch(/<span id="fhCost"[^>]*>75%<\/span>/); // D5: 비중 뜻 툴팁(data-tip) 속성 허용
  });

  it('턴을 불러오는 중이면 목록 자리에 불러오는 중을 그린다 — 턴이 없는 세션과 구분(5.3.2)', () => {
    const list = (loading: boolean): string => r(<FlowPane turns={[]} loading={loading} activeTurnId={null} sessionTotalTokens={0} chipRefs={noopChipRefs} />);
    expect(list(true)).toMatch(/id="turnList"[^>]*aria-busy="true"/);
    expect(list(true)).toContain('sk-line');
    expect(list(false)).not.toMatch(/aria-busy|sk-line/);
  });

  it('고른 턴(is-selected) + 모든 턴의 칩 줄', () => {
    const html = r(<FlowPane turns={turns} activeTurnId="t1" sessionTotalTokens={40} chipRefs={noopChipRefs} />);
    expect(html).toContain('class="turn is-selected" data-turn="t1"');
    expect((html.match(/class="chip-row"/g) ?? []).length).toBe(2);
    expect(html).toContain('data-chip-key="tool:Read"');
    expect(html).toContain('data-chip-key="tool:Bash"');
  });

  it('프롤로그 도구가 있으면 턴 목록 위에 「첫 입력 전 도구 n」 한 줄(5.2 S22 — 옛 prologue 카드 자리)', () => {
    const prologue: any = [{ id: 'p1', type: 'tool_call', tool_name: 'Read', timestamp: '2026-04-28T09:00:00Z' }];
    const html = r(<FlowPane turns={turns} activeTurnId="t1" sessionTotalTokens={40} chipRefs={noopChipRefs} prologue={prologue} />);
    const prologueIdx = html.indexOf('class="prologue-line"');
    const listIdx = html.indexOf('class="turn-list"');
    expect(prologueIdx).toBeGreaterThan(html.indexOf('class="flow-pane"'));
    expect(prologueIdx).toBeLessThan(listIdx);
    expect(html).not.toContain('turn-prologue-card');
  });

  it('활성 reminder 가 있으면 fhExtra 안에 sysrem 칩', () => {
    const html = r(
      <FlowPane turns={turns} activeTurnId="t1" sessionTotalTokens={40} chipRefs={noopChipRefs} activeReminders={['rem one']} />,
    );
    expect(html).toContain('id="turn-sysrem-chip-2"'); // 활성 turn_index 2
  });
});

describe('SessionLog.flowPane 슬롯 결합', () => {
  it('flow-pane 이 log-pane 보다 앞에 렌더된다', () => {
    const flowPane = <FlowPane turns={turns} activeTurnId="t1" sessionTotalTokens={40} chipRefs={noopChipRefs} />;
    const html = r(<SessionLog activeTurn={turns[0]} flowPane={flowPane} />);
    const flowIdx = html.indexOf('class="flow-pane"');
    const logIdx = html.indexOf('class="log-pane"');
    expect(flowIdx).toBeGreaterThanOrEqual(0);
    expect(logIdx).toBeGreaterThan(flowIdx);
    // log-pane 표 골격(col-resize 안정 노드)도 함께.
    expect(html).toContain('id="turnLogTable"');
    expect(html).toContain('id="turnLogBody"');
  });
});
