/**
 * flow-meta-characterization.test.tsx — FlowHead/PrologueCard/SystemReminderChip/SessionBadges
 * 특성화 테스트 (P3-06).
 *
 * 배경(§8 — 직접 export oracle 부재):
 *  - 원본 updateFlowHead/renderPrologueCardHtml/buildSystemReminderChip/updateSessionBadges 는
 *    turn-views.js module-private(또는 DOM 변이) 라 직접 oracle 비교가 불가능하다.
 *  - 대신 원본 소스의 분기/마크업을 1:1 미러한 **특성화(characterization)** 로 핵심 불변식을 고정한다:
 *      id/class 골격, 복잡도 톤·비용% 계산식, reminder N=0 미렌더, maxCost/topTool 집계.
 *  - 칩 6분기 자체의 렌더 동치는 turn-spine-equivalence.test.tsx 가 exported oracle 로 보증.
 */
import './_dom-stub';
import { describe, it, expect, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve as resolvePath } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';

// P5-07: Bun.file(...).text() (bun 전용) → Node fs 포팅. Vitest 는 `new URL(rel, import.meta.url)` 의
//   상대경로를 http base 로 재작성하므로, 테스트 파일 file:// URL 만 변환 후 path.resolve 로 대상 지정.
const readSource = (rel: string): string =>
  readFileSync(resolvePath(dirname(fileURLToPath(import.meta.url)), rel), 'utf8');
import { FlowHead } from '../FlowHead';
import { PrologueCard } from '../PrologueCard';
import { SystemReminderChip } from '../SystemReminderChip';
import { SessionBadges } from '../SessionBadges';

// 테스트 t — useTranslation 출력 고정(vitest.setup __setTestT). afterEach 자동 복원 대응으로 각 테스트 전 재주입.
beforeEach(() => {
  globalThis.__setTestT?.((key, vars) => (vars ? `${key}(${JSON.stringify(vars)})` : key));
});

const r = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

// ── FlowHead ──────────────────────────────────────────────────────────────────

describe('FlowHead — 복잡도/비용 분기(updateFlowHead turn-views.js:340-364)', () => {
  it('toolCount>15 → complexity-high(warn)', () => {
    const turn: any = { prompt: { preview: 'p' }, summary: { tool_call_count: 16, total_tokens: 50 } };
    const html = r(<FlowHead activeTurn={turn} sessionTotalTokens={100} />);
    expect(html).toContain('id="fhComplexity"');
    expect(html).toContain('data-tone="warn"');
    expect(html).toContain('complexity-high');
    expect(html).toMatch(/<span id="fhCost"[^>]*>50%<\/span>/); // D5: 비중 뜻 툴팁(data-tip) 속성 허용
  });

  it('5<toolCount<=15 → complexity-mid(info)', () => {
    const turn: any = { prompt: { preview: 'p' }, summary: { tool_call_count: 8, total_tokens: 25 } };
    const html = r(<FlowHead activeTurn={turn} sessionTotalTokens={100} />);
    expect(html).toContain('data-tone="info"');
    expect(html).toContain('complexity-mid');
    expect(html).toMatch(/<span id="fhCost"[^>]*>25%<\/span>/); // D5: 비중 뜻 툴팁(data-tip) 속성 허용
  });

  it('toolCount<=5 → 빈 라벨 + display:none', () => {
    const turn: any = { prompt: { preview: 'p' }, summary: { tool_call_count: 2, total_tokens: 0 } };
    const html = r(<FlowHead activeTurn={turn} sessionTotalTokens={100} />);
    expect(html).toContain('data-tone="neutral"');
    expect(html).toMatch(/id="fhComplexity"[^>]*style="display:none"|style="display:none"[^>]*id="fhComplexity"/);
  });

  it('sessionTotalTokens=0 → 비용 —', () => {
    const turn: any = { prompt: { preview: 'p' }, summary: { tool_call_count: 0, total_tokens: 0 } };
    const html = r(<FlowHead activeTurn={turn} sessionTotalTokens={0} />);
    expect(html).toMatch(/<span id="fhCost"[^>]*>—<\/span>/); // D5: 비중 뜻 툴팁(data-tip) 속성 허용
  });

  it('activeTurn=null → IN/OUT — 골격 유지', () => {
    const html = r(<FlowHead activeTurn={null} sessionTotalTokens={0} />);
    expect(html).toContain('id="fhTokIn">—');
    expect(html).toContain('id="fhTokOut">—');
    expect(html).toContain('id="flowHeadActive"');
  });

  it('extra 슬롯이 fhExtra 안에 주입된다', () => {
    const turn: any = { prompt: { preview: 'p' }, summary: { tool_call_count: 0, total_tokens: 0 } };
    const html = r(<FlowHead activeTurn={turn} sessionTotalTokens={1} extra={<span className="MARK" />} />);
    expect(html).toMatch(/id="fhExtra"[^>]*>.*class="MARK"/);
  });
});

// ── PrologueCard ────────────────────────────────────────────────────────────

describe('PrologueCard — renderPrologueCardHtml(turn-views.js:758)', () => {
  it('빈 prologue → null(빈 마크업)', () => {
    // useTranslation(훅) 사용 → 컴포넌트로 렌더해야 한다(직접 함수 호출 시 invalid hook call).
    //   null 반환은 renderToStaticMarkup 에서 빈 문자열.
    expect(r(<PrologueCard prologue={[]} />)).toBe('');
    expect(r(<PrologueCard prologue={null} />)).toBe('');
  });

  it('행마다 prologue-row + data-type + 시간, transcript 소스 태그', () => {
    const prologue: any = [
      { id: 'x1', type: 'tool_call', tool_name: 'Read', source: 'transcript-assistant-text', timestamp: '2026-04-28T10:00:00Z' },
      { id: 'x2', type: 'response', source: 'log', timestamp: '2026-04-28T10:01:00Z' },
    ];
    const html = r(<PrologueCard prologue={prologue} />);
    expect(html).toContain('class="turn-prologue-card"');
    expect((html.match(/class="prologue-row"/g) || []).length).toBe(2);
    expect(html).toContain('data-type="tool_call"');
    expect(html).toContain('data-type="response"');
    expect(html).toContain('prologue-source-tag'); // transcript + log 둘 다 태그
  });
});

// ── SystemReminderChip ────────────────────────────────────────────────────────

describe('SystemReminderChip — buildSystemReminderChip(turn-views.js:794)', () => {
  it('reminders 빈/null → null(빈 마크업)', () => {
    // useTranslation(훅) 사용 → 컴포넌트로 렌더(직접 함수 호출 금지). null 반환은 빈 문자열.
    expect(r(<SystemReminderChip turnIndex={1} reminders={[]} />)).toBe('');
    expect(r(<SystemReminderChip turnIndex={1} reminders={null} />)).toBe('');
  });

  // P5: 팝오버는 createPortal(client-only)로 body 에 렌더되므로 SSR(renderToStaticMarkup)엔 안 나온다.
  //   칩 + 팝오버 본문 동치는 jsdom client mount 로 검증한다(마크업 1:1 동일, 렌더 경로만 client).
  it('N>0 → 칩 id/popover id/count + pre 본문(client portal)', () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<SystemReminderChip turnIndex={7} reminders={['alpha', 'beta']} />));
    const chip = document.getElementById('turn-sysrem-chip-7')!;
    const pop = document.getElementById('turn-sysrem-popover-7')!;
    expect(chip).toBeTruthy();
    expect(pop).toBeTruthy();
    expect(chip.getAttribute('data-sysrem-toggle')).toBe('turn-sysrem-popover-7');
    expect(chip.getAttribute('aria-controls')).toBe('turn-sysrem-popover-7');
    expect(chip.querySelector('.turn-system-reminder-count')!.textContent).toBe('2');
    expect(pop.querySelectorAll('.turn-system-reminder-item').length).toBe(2);
    expect(pop.textContent).toContain('alpha');
    expect(pop.textContent).toContain('beta');
    act(() => root.unmount());
    document.body.innerHTML = '';
  });

  it('reminder 본문은 escape 된다(XSS 가드)', () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<SystemReminderChip turnIndex={1} reminders={['<script>x</script>']} />));
    const pop = document.getElementById('turn-sysrem-popover-1')!;
    // React 텍스트 노드라 <script> 는 실제 자식 엘리먼트가 아니라 텍스트로만 존재(주입 차단).
    expect(pop.querySelector('script')).toBeNull();
    expect(pop.querySelector('.turn-system-reminder-item')!.textContent).toBe('<script>x</script>');
    act(() => root.unmount());
    document.body.innerHTML = '';
  });
});

// ── SessionBadges (순환 차단 포함) ──────────────────────────────────────────────

describe('SessionBadges — updateSessionBadges(turn-views.js:839) + 순환 차단', () => {
  const turns: any = [
    { turn_index: 1, summary: { total_tokens: 100 }, tool_calls: [{ tool_name: 'Read' }, { tool_name: 'Read' }] },
    { turn_index: 2, summary: { total_tokens: 300 }, tool_calls: [{ tool_name: 'Bash' }] },
  ];

  it('sessionTotalTokens<=0 → hidden', () => {
    const html = r(<SessionBadges badgeTurns={turns} sessionTotalTokens={0} />);
    expect(html).toContain('detail-agg-badges--hidden');
    expect(html).not.toContain('detail-agg-badge ds-badge');
  });

  it('최고비용 turn(2) + 최다호출 tool(Read×2) 뱃지', () => {
    // 테스트 t 의 vars JSON 직렬화 후 React 텍스트 노드라 " → &quot; 로 escape 된다.
    const html = r(<SessionBadges badgeTurns={turns} sessionTotalTokens={400} />);
    expect(html).toContain('max-cost-badge');
    expect(html).toContain('&quot;n&quot;:2'); // turn_index 2 가 최고 비용
    expect(html).toContain('top-tool-badge');
    expect(html).toContain('&quot;name&quot;:&quot;Read&quot;');
    expect(html).toContain('&quot;count&quot;:2');
  });

  it('detail-view 를 import 하지 않는다(순환 차단 — 소스 정적 확인)', async () => {
    const src = readSource('../SessionBadges.tsx');
    expect(src).not.toMatch(/from ['"].*detail-view/);
    expect(src).not.toMatch(/import.*applyBloatedSysHeader/);
  });
});
