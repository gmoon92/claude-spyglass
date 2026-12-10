/**
 * 관계 그래프 처음 보기 — 폭에 맞춤·글자 11px 이상·높이 노드에 맞춤 (5.0.1 #3, 디자이너 3 msg_8a513b29f83f)
 *
 * 재현한 문제(1440, 실데이터):
 *  - 노드가 -206~1895px 에 걸쳐 절 폭 1075px 를 넘고 첫 노드가 왼쪽에서 잘렸다(중심·이웃만 맞추는 처음 보기).
 *  - 노드 글자 CSS 10~11px 에 축소가 걸려 실제 약 7px.
 *  - 높이가 노드와 상관없이 고정이라 아래 약 250px 가 비었다.
 * 규칙: 전체가 읽을 수 있는 배율(READABLE_ZOOM) 이상으로 들어가면 전체 맞춤. 아니면 그 배율로 첫 열부터(왼쪽 잘림 없음),
 *  중심 노드가 오른쪽 밖이면 중심이 보이도록만 민다. 노드 글자 × READABLE_ZOOM ≥ 11px. 높이는 노드 높이 × 배율 + 여백.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { READABLE_ZOOM, initialViewport, fittedFlowHeight } from '../flow-adapter';

const box = (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h });

describe('initialViewport', () => {
  it('전체가 읽을 수 있는 배율 이상으로 들어가면 전체 맞춤(가운데)', () => {
    const v = initialViewport(box(0, 0, 800, 200), { width: 1075, height: 380 }, box(300, 50, 180, 56), 16);
    expect(v.zoom).toBeGreaterThanOrEqual(READABLE_ZOOM);
    expect(v.zoom).toBeLessThanOrEqual(1);
    // 그래프 왼쪽 끝이 화면 안
    expect(0 * v.zoom + v.x).toBeGreaterThanOrEqual(16 - 0.5);
    expect(800 * v.zoom + v.x).toBeLessThanOrEqual(1075 - 16 + 0.5);
  });
  it('너무 넓으면 읽을 수 있는 배율로 첫 열부터 — 첫 노드가 잘리지 않는다', () => {
    const v = initialViewport(box(-206, 0, 2100, 200), { width: 1075, height: 380 }, box(400, 50, 180, 56), 16);
    expect(v.zoom).toBe(READABLE_ZOOM);
    expect(-206 * v.zoom + v.x).toBeCloseTo(16, 5);
  });
  it('첫 열부터 두면 중심이 오른쪽 밖일 때는 중심이 보이도록만 민다', () => {
    const v = initialViewport(box(0, 0, 3000, 200), { width: 1075, height: 380 }, box(1800, 50, 180, 56), 16);
    expect((1800 + 180) * v.zoom + v.x).toBeCloseTo(1075 - 16, 5);
  });
});

describe('fittedFlowHeight', () => {
  it('노드 높이 × 배율 + 위아래 여백 + 도구줄, 기본 높이를 넘지 않고 최소 높이 아래로 가지 않는다', () => {
    expect(fittedFlowHeight(100, 1, { toolbar: 48, pad: 16, min: 200, max: 380 })).toBe(200);
    expect(fittedFlowHeight(200, 1, { toolbar: 48, pad: 16, min: 200, max: 380 })).toBe(280);
    expect(fittedFlowHeight(600, 1, { toolbar: 48, pad: 16, min: 200, max: 380 })).toBe(380);
  });
});

describe('노드 글자 — 읽을 수 있는 배율에서 11px 이상', () => {
  const css = readFileSync(join(__dirname, '../../../../assets/css/flow-diagram.css'), 'utf8');
  const px = (sel: string): number => {
    const m = css.match(new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{[^}]*font-size:\\s*(\\d+)px`));
    return m ? Number(m[1]) : NaN;
  };
  it.each(['.node.is-spoke .body .title', '.node.is-spoke .body .sub'])('%s', (sel) => {
    expect(px(sel) * READABLE_ZOOM).toBeGreaterThanOrEqual(11);
  });
});
