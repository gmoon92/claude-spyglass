/**
 * 도구 탭 빈 상태 — 결과 0건('데이터가 없습니다')과 읽지 못함('불러오기 실패 + 다시 시도')을 다르게 보인다.
 * 기획 결정(msg_1b7ebdf0b7b7): 5.0.0 에서도 도구 탭을 한 문구로 뭉뚱그리지 않는다. CON-019.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToolStatsMatrix } from '../ToolStatsMatrix';

describe('ToolStatsMatrix — 0건과 읽지 못함', () => {
  it('0건이면 데이터 없음', () => {
    const h = renderToStaticMarkup(<ToolStatsMatrix stats={[]} />);
    expect(h).toContain('ui:tool-stats.no-data');
    expect(h).not.toContain('ui:load-failed.message');
  });
  it('읽지 못함이면 불러오기 실패와 다시 시도', () => {
    const h = renderToStaticMarkup(<ToolStatsMatrix stats={null} failed onRetry={() => {}} />);
    expect(h).toContain('ui:load-failed.message');
    expect(h).toContain('ui:load-failed.retry');
    expect(h).not.toContain('ui:tool-stats.no-data');
  });
});
