/**
 * use-tooltip.test.tsx — TooltipLayer(B-1 React Portal) + tooltip-store(A-2 point-hover) 동작 검증.
 *
 * 배경:
 *  - B-1: 과거 useTooltip() 훅은 document.createElement/appendChild/innerHTML 로 floating 툴팁을
 *    명령형 생성했다. TooltipLayer 는 createPortal(document.body) 로 .stat-tooltip/.cache-tooltip 을
 *    선언적으로 렌더한다 — body 에 Portal 노드가 붙고 cleanup 시 사라지는지(라이프사이클) 검증.
 *  - A-2: 차트 데이터 포인트 호버는 document CustomEvent 가 아니라 stores/tooltip-store 구독으로
 *    표시된다 — store.setPointHover/clearPointHover 가 Portal 표시/숨김을 구동하는지 검증.
 *  - 설명 툴팁: document 위임([data-stat-tooltip]/.cache-cell)이 hover 시 Portal 을 띄우는지 검증.
 *
 * 검증 방식: jsdom 라이브 마운트(react-dom/client + act). vitest.setup.ts 가 i18next.t 를 window.I18n.t
 *   로 위임하므로, 키 → 한국어 stub 로 본문 텍스트를 단정한다(키 부재 시 passthrough).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../test-support/ensure-dom';
import { TooltipLayer } from '../use-tooltip';
import { useTooltipStore } from '../../stores/tooltip-store';
import type { CtxPointHoverDetail } from '../../features/dashboard/context-chart-data';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LABELS: Record<string, string> = {
  'ui:stat-tooltip.point-hover.title': '__TURN__',
  'ui:stat-tooltip.point-hover.accumulated': '__ACC__',
  'ui:chart.count-unit': '__COUNT__',
  'ui:stat-tooltip.sessions.title': '__SESS_TITLE__',
  'ui:stat-tooltip.sessions.desc': '__SESS_DESC__',
};

beforeEach(() => {
  // useTranslation(t) 가 LABELS 를 해석하도록 테스트 t 를 주입(vitest.setup __setTestT). 미스 키는 passthrough.
  //   afterEach 가 기본 t 로 자동 복원하므로 각 테스트 전 재주입한다.
  globalThis.__setTestT?.((key) => LABELS[key] ?? key);
  // jsdom 은 innerWidth/innerHeight 를 제공(기본 1024x768). offsetWidth/Height 는 0 → fallback 폭 사용.
});

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  useTooltipStore.setState({ pointHover: null });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

const ctxDetail: CtxPointHoverDetail = {
  turnIndex: 3,
  formattedValue: '12.0K',
  formattedDelta: null,
  windowLabel: null,
  windowModel: null,
  usagePercent: null,
  clientX: 100,
  clientY: 200,
};

describe('TooltipLayer — Portal 라이프사이클(B-1)', () => {
  it('초기엔 body 에 .stat-tooltip/.cache-tooltip Portal 이 없다(호버 전)', () => {
    act(() => root.render(<TooltipLayer />));
    expect(document.querySelector('.stat-tooltip')).toBeNull();
    expect(document.querySelector('.cache-tooltip')).toBeNull();
  });

  it('createElement/appendChild/innerHTML 명령형 흔적 없이 createPortal 로 렌더(소스 정적 가드)', async () => {
    // B-1 핵심: imperative DOM 제거 + createPortal 도입. 소스 텍스트로 회귀를 고정한다.
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, resolve } = await import('node:path');
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../use-tooltip.tsx'), 'utf8');
    expect(src).toContain('createPortal');
    // 실제 호출/대입 구문만 가드(주석 산문의 'createElement/appendChild/innerHTML' 언급은 제외).
    expect(src).not.toMatch(/\.createElement\(/);
    expect(src).not.toMatch(/\.appendChild\(/);
    expect(src).not.toMatch(/\.innerHTML\s*=/);
  });
});

describe('TooltipLayer — point-hover store 구독(A-2)', () => {
  it('store.setPointHover(ctx) → .stat-tooltip Portal 에 누적 본문 표시', () => {
    act(() => root.render(<TooltipLayer />));
    act(() => useTooltipStore.getState().setPointHover({ kind: 'ctx', detail: ctxDetail }));
    const el = document.querySelector('.stat-tooltip');
    expect(el).not.toBeNull();
    expect(el!.textContent).toContain('__ACC__'); // accumulated 본문
    expect(el!.querySelector('.stat-tooltip-title')?.textContent).toBe('__TURN__');
  });

  it('detail.compaction 이 있으면 압축 전→후 줄을 덧붙인다(측정 대기면 pending 문구)', () => {
    act(() => root.render(<TooltipLayer />));
    act(() => useTooltipStore.getState().setPointHover({
      kind: 'ctx', detail: { ...ctxDetail, compaction: { trigger: 'auto', pre: '965.9K (97%)', post: '67.2K (7%)' } },
    }));
    expect(document.querySelector('.stat-tooltip')!.textContent).toContain('ui:stat-tooltip.point-hover.compaction');
    act(() => useTooltipStore.getState().setPointHover({
      kind: 'ctx', detail: { ...ctxDetail, compaction: { trigger: 'auto', pre: '965.9K (97%)', post: null } },
    }));
    expect(document.querySelector('.stat-tooltip')!.textContent).toContain('ui:stat-tooltip.point-hover.compaction-pending');
  });

  it('store.clearPointHover() → Portal 숨김(다음 설명 툴팁 복원 가능 상태)', () => {
    act(() => root.render(<TooltipLayer />));
    act(() => useTooltipStore.getState().setPointHover({ kind: 'ctx', detail: ctxDetail }));
    expect(document.querySelector('.stat-tooltip')).not.toBeNull();
    act(() => useTooltipStore.getState().clearPointHover());
    expect(document.querySelector('.stat-tooltip')).toBeNull();
  });

  it('timeline kind → 시각 라벨 + count 본문', () => {
    act(() => root.render(<TooltipLayer />));
    act(() =>
      useTooltipStore.getState().setPointHover({
        kind: 'timeline',
        detail: { label: '10:30', count: 7, clientX: 50, clientY: 60 },
      }),
    );
    const el = document.querySelector('.stat-tooltip');
    expect(el).not.toBeNull();
    expect(el!.querySelector('.stat-tooltip-title')?.textContent).toBe('10:30');
    expect(el!.textContent).toContain('__COUNT__');
  });
});

describe('TooltipLayer — 설명 툴팁 document 위임', () => {
  it('[data-stat-tooltip] mouseover → .stat-tooltip Portal 에 title/desc', () => {
    const trigger = document.createElement('div');
    trigger.setAttribute('data-stat-tooltip', 'sessions');
    document.body.appendChild(trigger);
    act(() => root.render(<TooltipLayer />));
    act(() => {
      trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 10, clientY: 10 }));
    });
    const el = document.querySelector('.stat-tooltip');
    expect(el).not.toBeNull();
    expect(el!.querySelector('.stat-tooltip-title')?.textContent).toBe('__SESS_TITLE__');
    expect(el!.textContent).toContain('__SESS_DESC__');
  });

  it('.cache-cell mouseover → .cache-tooltip Portal 에 Read/Write 행', () => {
    const cell = document.createElement('div');
    cell.className = 'cache-cell';
    cell.setAttribute('data-cache-read', '1500');
    cell.setAttribute('data-cache-write', '300');
    document.body.appendChild(cell);
    // 토큰 수 문구만 값이 보이게 돌려주는 테스트 t(나머지는 키 그대로).
    globalThis.__setTestT?.((key, vars) => (key === 'ui:html.requests-panel.cache-tip-tokens' ? `${String(vars?.n)} tok` : key));
    act(() => root.render(<TooltipLayer />));
    act(() => {
      cell.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 10, clientY: 10 }));
    });
    const el = document.querySelector('.cache-tooltip');
    expect(el).not.toBeNull();
    // 문구는 언어리소스 키로 그린다(테스트 t 는 키를 돌려주고 {{n}} 만 채운다).
    expect(el!.textContent).toContain('ui:html.requests-panel.cache-tip-title');
    expect(el!.textContent).toContain('ui:html.requests-panel.cache-tip-read');
    expect(el!.textContent).toContain('ui:html.requests-panel.cache-tip-write'); // write>0 → 쓰기 행
    expect(el!.textContent).toContain('1,500 tok'); // fmtNum(en-US)
    expect(el!.textContent).toContain('300 tok');
    expect(el!.textContent).not.toContain('Prompt Cache');
  });

  it('point-hover 활성 중엔 설명 툴팁 mouseover 를 억제(레거시 _pointHoverActive)', () => {
    const trigger = document.createElement('div');
    trigger.setAttribute('data-stat-tooltip', 'sessions');
    document.body.appendChild(trigger);
    act(() => root.render(<TooltipLayer />));
    act(() => useTooltipStore.getState().setPointHover({ kind: 'ctx', detail: ctxDetail }));
    // 포인트호버 표시 중 — 설명 트리거 hover 가 들어와도 수치 툴팁이 유지되어야 한다(억제).
    act(() => {
      trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 10, clientY: 10 }));
    });
    const el = document.querySelector('.stat-tooltip');
    expect(el!.querySelector('.stat-tooltip-title')?.textContent).toBe('__TURN__'); // 포인트호버 본문 유지
  });
});

describe('TooltipLayer — React #185(Maximum update depth) 회귀 가드', () => {
  // 배경: useLayoutEffect([tip]) 가 repositionFromCursor → setPos 를 호출하는데, positionAtCursor 가 매 호출
  //   새 {x,y} 를 반환한다. bail 을 setPos updater *안*에서 (`setPos(prev => prev===next? prev: next)`) 하면,
  //   같은 값이어도 setState 호출 자체가 nested-update 로 enqueue 되어 (React 가 같은 값인지 알려면 렌더 패스를
  //   스케줄해야 함) update depth 가 쌓이고, data-tip 밀집 화면(메타 문서 카탈로그) 진입 시 #185 흰 화면이 됐다.
  //   수정: bail 을 updater 밖(lastPosRef)에서 — 좌표 불변이면 setPos 를 *호출하지 않는다*(enqueue 방지).

  it('ref-guard 정적 계약 — 좌표 불변 시 setPos 미호출(updater 안 함수형 bail 금지)', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, resolve } = await import('node:path');
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../use-tooltip.tsx'), 'utf8');
    // ref-guard 존재: lastPosRef 로 직전 좌표를 들고, 동일하면 early-return(setState enqueue 자체 차단).
    expect(src).toContain('lastPosRef');
    expect(src).toMatch(/if\s*\(last\s*&&\s*last\.x === next\.x\s*&&\s*last\.y === next\.y\)\s*return/);
    // 회귀 금지: repositionFromCursor 가 함수형 updater 로 bail(`setPos((prev) => ... ? prev : next)`)하면
    //   enqueue 를 못 막아 #185 가 재발한다. 그 패턴이 없어야 한다.
    expect(src).not.toMatch(/setPos\(\(prev\)\s*=>/);
  });

  it('data-tip 트리거 위 동일 좌표 mousemove 60회 — 폭주 없이 툴팁 유지', () => {
    const trigger = document.createElement('button');
    trigger.setAttribute('data-tip', '동일 좌표 반복 호버');
    document.body.appendChild(trigger);
    act(() => root.render(<TooltipLayer />));
    // 최초 진입 → 툴팁 표시(pos 1회 설정).
    act(() => {
      trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 10, clientY: 10 }));
    });
    expect(document.querySelector('.stat-tooltip')).not.toBeNull();
    // 동일 좌표 mousemove 60회 — ref-guard 가 없으면(또는 updater-bail 회귀 시) setPos 누적 → 무한 리렌더로
    //   act 가 #185 를 throw 한다. 통과 = enqueue 가 좌표 불변 시 차단됨을 의미.
    act(() => {
      for (let i = 0; i < 60; i++) {
        trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 10 }));
      }
    });
    const el = document.querySelector('.stat-tooltip');
    expect(el).not.toBeNull();
    expect(el!.textContent).toContain('동일 좌표 반복 호버'); // raw data-tip desc 유지
  });
});

// 5.0.0 셸 동작(디자이너 4 반복 동작 대조): 툴팁을 띄운 채 경로가 바뀌면(뒤로 가기·레일 이동) 트리거가 사라져
// mouseout 이 오지 않고 공용 툴팁이 새 화면에 남았다. AppShell 이 location.key 를 closeKey 로 넘기면 바뀔 때 한 곳에서 닫는다.
describe('TooltipLayer — 창의 테마', () => {
  it('body 에 그려지는 상자에도 창이 쓰는 테마의 속성을 단다', () => {
    act(() => root.render(<TooltipLayer theme={{ 'data-theme': 'stone', 'data-mode': 'dark' }} />));
    act(() => useTooltipStore.getState().setPointHover({ kind: 'ctx', detail: ctxDetail }));
    expect(document.querySelector('.stat-tooltip')!.getAttribute('data-theme')).toBe('stone');
    expect(document.querySelector('.stat-tooltip')!.getAttribute('data-mode')).toBe('dark');
  });
});

describe('TooltipLayer — 경로가 바뀌면 닫는다', () => {
  let host: HTMLElement;
  let r: Root;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); r = createRoot(host); });
  afterEach(() => { act(() => r.unmount()); host.remove(); useTooltipStore.getState().clearPointHover(); });

  it('data-tip-cut 은 글이 잘렸을 때만 뜬다', () => {
    const trigger = document.createElement('button');
    trigger.setAttribute('data-tip', '아주 긴 대화의 이름');
    trigger.setAttribute('data-tip-cut', '');
    const name = trigger.appendChild(document.createElement('span'));
    document.body.appendChild(trigger);
    act(() => r.render(<TooltipLayer />));
    const over = (): void => act(() => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 5, clientY: 5 })); });
    over();
    expect(document.querySelector('.stat-tooltip')).toBeNull();
    Object.defineProperty(name, 'scrollWidth', { value: 200 });
    over();
    expect(document.querySelector('.stat-tooltip')!.textContent).toContain('아주 긴 대화의 이름');
    trigger.remove();
  });

  it('data-tip 툴팁이 떠 있어도 closeKey 가 바뀌면 사라진다', () => {
    const trigger = document.createElement('button');
    trigger.setAttribute('data-tip', '경로 바뀌기 전 툴팁');
    document.body.appendChild(trigger);
    act(() => r.render(<TooltipLayer closeKey="k1" />));
    act(() => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 10, clientY: 10 })); });
    expect(document.querySelector('.stat-tooltip')).not.toBeNull();
    trigger.remove(); // 새 화면 — 트리거가 DOM 에서 빠져 mouseout 이 오지 않는다
    act(() => r.render(<TooltipLayer closeKey="k2" />));
    expect(document.querySelector('.stat-tooltip')).toBeNull();
  });

  it('차트 점 툴팁(pointHover)도 closeKey 가 바뀌면 지운다', () => {
    act(() => r.render(<TooltipLayer closeKey="k1" />));
    act(() => useTooltipStore.getState().setPointHover({ kind: 'timeline', detail: { label: '10:30', count: 7, clientX: 50, clientY: 60 } }));
    expect(document.querySelector('.stat-tooltip')).not.toBeNull();
    act(() => r.render(<TooltipLayer closeKey="k2" />));
    expect(document.querySelector('.stat-tooltip')).toBeNull();
    expect(useTooltipStore.getState().pointHover).toBeNull();
  });
});

// 5.0.0 최종 검증 실패(검증 대장 msg_1965a1c41df2): 한도 칸을 누르면 팝오버가 열리는데, 누르기 직전 마우스를 올려 뜬
// 단추 툴팁이 그대로 남아 팝오버 첫 줄을 덮었다. 누르면(pointerdown) 떠 있던 설명 툴팁을 닫는다 — 팝오버를 여는 모든 단추에 같은 규칙.
describe('TooltipLayer — 누르면 닫는다', () => {
  let host: HTMLElement;
  let r: Root;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); r = createRoot(host); });
  afterEach(() => { act(() => r.unmount()); host.remove(); });

  it('data-tip 툴팁이 떠 있을 때 어디든 누르면 사라진다', () => {
    const trigger = document.createElement('button');
    trigger.setAttribute('data-tip', '목 17:00 다시 참');
    document.body.appendChild(trigger);
    act(() => r.render(<TooltipLayer />));
    act(() => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 10, clientY: 10 })); });
    expect(document.querySelector('.stat-tooltip')).not.toBeNull();
    act(() => { trigger.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(document.querySelector('.stat-tooltip')).toBeNull();
    // 누르면 단추에 초점이 간다(pointerdown → focus → click) — 키보드 초점 툴팁이 다시 뜨면 안 된다
    act(() => { trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(document.querySelector('.stat-tooltip')).toBeNull();
    trigger.remove();
  });
});

describe('TooltipLayer — 키보드 초점 툴팁은 그대로', () => {
  let host: HTMLElement;
  let r: Root;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); r = createRoot(host); });
  afterEach(() => { act(() => r.unmount()); host.remove(); });
  it('누르지 않고 초점만 오면(Tab) 툴팁이 뜬다', () => {
    const trigger = document.createElement('button');
    trigger.setAttribute('data-tip', '키보드 초점');
    document.body.appendChild(trigger);
    act(() => r.render(<TooltipLayer />));
    act(() => { trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(document.querySelector('.stat-tooltip')).not.toBeNull();
    trigger.remove();
  });
});


describe('TooltipLayer — 너비를 끄는 동안', () => {
  it('지나가는 곳의 설명을 띄우지 않고, 놓으면 다시 띄운다', () => {
    const trigger = document.createElement('button');
    trigger.setAttribute('data-tip', '지나가는 단추');
    document.body.appendChild(trigger);
    act(() => root.render(<TooltipLayer />));
    const over = () => act(() => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 10, clientY: 10 })); });
    document.documentElement.setAttribute('data-drag-cursor', 'col-resize');
    over();
    expect(document.querySelector('.stat-tooltip')).toBeNull();
    document.documentElement.removeAttribute('data-drag-cursor');
    over();
    expect(document.querySelector('.stat-tooltip')).not.toBeNull();
  });
});
