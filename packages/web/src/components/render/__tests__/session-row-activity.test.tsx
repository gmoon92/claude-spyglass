/**
 * SessionRow 둘째 줄 — 세션 한 일 요약(4.17 F08, ADR-007).
 *
 *  - "파일 12개 수정", "명령 40번", "웹 3번" 을 각각 한 칸(가운데점으로 잇지 않는다). 0 인 칸은 그리지 않는다.
 *  - 값을 받기 전(null)·도구 없는 세션(모두 0)은 줄을 비워 두되 자리는 남긴다 — 값이 들어올 때 높이가 흔들리지 않게.
 *  - activity 를 넘기지 않으면(undefined) 줄 자체가 없다 — 기존 골든 스냅샷과 같은 마크업.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SessionRow } from '../SessionRow';

const s = { id: 'abcdef0123456789', started_at: Date.now() - 60_000, live_state: 'ended', total_tokens: 10 };
const t = (k: string, v?: Record<string, unknown>) => `${k}:${v?.count ?? ''}`;

describe('SessionRow — 한 일 요약 줄', () => {
  it('세 칸을 각각 그린다', () => {
    const html = renderToStaticMarkup(SessionRow({ s, isSelected: false, t, activity: { files_edited: 12, commands: 40, web: 3, duration_ms: 1 } }));
    expect(html).toContain('class="sess-row-activity"');
    expect(html.match(/class="sess-row-activity-cell"/g)).toHaveLength(3);
    expect(html).toContain('session:rows.activity.files:12');
    expect(html).toContain('session:rows.activity.commands:40');
    expect(html).toContain('session:rows.activity.web:3');
    expect(html).not.toContain('·');
  });

  it('0 인 칸은 그리지 않는다', () => {
    const html = renderToStaticMarkup(SessionRow({ s, isSelected: false, t, activity: { files_edited: 0, commands: 2, web: 0, duration_ms: 1 } }));
    expect(html.match(/class="sess-row-activity-cell"/g)).toHaveLength(1);
    expect(html).toContain('session:rows.activity.commands:2');
  });

  it('값 받기 전(null)·도구 없는 세션은 빈 줄로 자리만 남긴다', () => {
    for (const activity of [null, { files_edited: 0, commands: 0, web: 0, duration_ms: 5 }]) {
      const html = renderToStaticMarkup(SessionRow({ s, isSelected: false, t, activity }));
      expect(html).toContain('class="sess-row-activity"');
      expect(html).not.toContain('sess-row-activity-cell');
    }
  });

  it('activity 를 넘기지 않으면 줄이 없다(기존 마크업 그대로)', () => {
    expect(renderToStaticMarkup(SessionRow({ s, isSelected: false, t }))).not.toContain('sess-row-activity');
  });
});

describe('SessionRow — 한 일 줄 위치(시안: 제목 → 한 일)', () => {
  it('제목(첫 사람 입력) 줄 바로 아래에 온다', () => {
    const html = renderToStaticMarkup(SessionRow({
      s: { ...s, first_human_prompt: { text: '배포 전 집계 다시 확인' } } as never, isSelected: false, t,
      activity: { files_edited: 1, commands: 0, web: 0, duration_ms: 1 },
    }));
    const iTitle = html.indexOf('sess-row-preview');
    const iWork = html.indexOf('sess-row-activity');
    expect(iTitle).toBeGreaterThan(0);
    expect(iWork).toBeGreaterThan(iTitle);
  });
});
