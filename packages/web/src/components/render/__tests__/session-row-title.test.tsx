/**
 * 세션 목록 행 미리보기 = 첫 사람 입력 (4.17 F31). 상세 머리와 같은 글(server pickFirstHumanPrompt).
 *
 * 고정하는 것:
 *  - first_human_prompt.text 가 있으면 그 글을 미리보기로(옛 first_prompt_payload 보다 먼저).
 *  - null 이면 '자동 입력만 있는 세션'(흐린 칸), 옛 첫 프롬프트를 보이지 않는다.
 *  - 필드가 없으면(옛 서버) 예전처럼 first_prompt_payload 에서 꺼낸다.
 * 상세 머리 칸(SessionTitleText)도 같은 세 상태를 그린다.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SessionRow } from '../SessionRow';
import { SessionTitleText } from '../../../features/session-detail/SessionTitleText';

const t = (k: string) => k;
const base = { id: 'abcdef12-0000', started_at: 1, ended_at: 1, first_prompt_payload: JSON.stringify({ prompt: 'You have 1 orchestration message.' }) };
const row = (extra: Record<string, unknown>) => renderToStaticMarkup(SessionRow({ s: { ...base, ...extra } as never, isSelected: false, t }));

describe('SessionRow — 첫 사람 입력 미리보기', () => {
  it('first_human_prompt 글을 쓴다', () => {
    const html = row({ first_human_prompt: { text: '결제 모듈 테스트 정리' } });
    expect(html).toContain('결제 모듈 테스트 정리');
    expect(html).not.toContain('orchestration');
  });

  it('null 이면 자동 입력만 있는 세션', () => {
    const html = row({ first_human_prompt: null });
    expect(html).toContain('sess-row-preview is-auto');
    expect(html).toContain('ui:detail-view.auto-only-title');
    expect(html).not.toContain('orchestration');
  });

  it('필드가 없으면 예전처럼 첫 프롬프트', () => {
    expect(row({})).toContain('You have 1 orchestration message.');
  });
});

describe('SessionTitleText — 상세 머리 제목 칸', () => {
  const render = (title: Parameters<typeof SessionTitleText>[0]['title']) =>
    renderToStaticMarkup(<SessionTitleText title={title} className="detail-session-title" />);
  it('세 상태', () => {
    expect(render({ state: 'text', text: '배포 점검' })).toBe('<span class="detail-session-title" data-tip="배포 점검">배포 점검</span>');
    expect(render({ state: 'none' })).toBe('<span class="detail-session-title is-auto">ui:detail-view.auto-only-title</span>');
    expect(render({ state: 'unknown' })).toBe('');
  });
});
