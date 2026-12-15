/**
 * usage-top-title.test.tsx — 홈 비싼 세션 제목 = 목록·상세와 같은 세션 제목 (5.1 C10, F31 · 디자이너 차이 6)
 *
 * 배경: UsageInsights titleOf 가 first_prompt_payload 첫 줄을 썼다. 목록(SessionRow)·상세 머리는 서버 first_human_prompt
 *   (features/session-detail/session-title sessionTitleOf)를 써서, 첫 입력이 자동 입력(명령·알림)인 세션은 홈에서만 다른 제목이 보였다.
 * 지키는 것: 사람 입력이 있으면 그 글, 자동 입력만이면 목록과 같은 대체 문구, 필드가 없는 옛 서버면 예전처럼 첫 입력 첫 줄.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { UsageToday } from '../../../lib/usage-insights-api';
import { UsageTopList } from '../UsageInsights';

beforeEach(() => {
  globalThis.__setTestT?.((key: string) => key);
});

const data: UsageToday = {
  weight: 3, tokens: 3, typicalWeight: null, ratio: null, daysOfHistory: 1,
  days: [{ dayStart: 0, weight: 3, tokens: 3, sessions: 3 }],
  topSessions: [
    { sessionId: 's-human', weight: 3, tokens: 1 },
    { sessionId: 's-auto', weight: 2, tokens: 1 },
    { sessionId: 's-old', weight: 1, tokens: 1 },
  ],
} as unknown as UsageToday;

const AUTO_PAYLOAD = JSON.stringify({ prompt: '<command-name>/clear</command-name>' });
const sessions = [
  { id: 's-human', first_prompt_payload: AUTO_PAYLOAD, first_human_prompt: { text: '배포 전 집계 확인' } },
  { id: 's-auto', first_prompt_payload: AUTO_PAYLOAD, first_human_prompt: null },
  { id: 's-old', first_prompt_payload: JSON.stringify({ prompt: '옛 서버 첫 입력' }) },
];

const titles = (html: string) => [...html.matchAll(/class="usage-top-text">([^<]*)</g)].map((m) => m[1]);

describe('홈 비싼 세션 제목 (C10)', () => {
  it('목록과 같은 세션 제목을 쓴다 — 사람 입력 / 자동 입력만 대체 문구 / 옛 서버 첫 줄', () => {
    const html = renderToStaticMarkup(<UsageTopList top={data.topSessions} sessions={sessions} onOpenSession={() => {}} />);
    expect(titles(html)).toEqual(['배포 전 집계 확인', 'ui:detail-view.auto-only-title', '옛 서버 첫 입력']);
  });
});
