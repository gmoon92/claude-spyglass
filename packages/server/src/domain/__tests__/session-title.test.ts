/**
 * pickFirstHumanPrompt — 세션 머리 제목 = 첫 사람 입력 (4.17 F31, dev-plan 6-4).
 *
 * 고정하는 것:
 *  - 사람(human) 후보는 그대로, 분류 전(NULL) 후보는 hook/prompt-origin.ts 규칙으로 갈라 사람일 때만 고른다.
 *  - 제목 글은 앞쪽 system-reminder 와 태그를 걷고 공백을 한 칸으로 줄여 TITLE_MAX 자까지.
 *  - 글이 비거나(이미지만·태그만) 풀 수 없으면(text=null) 다음 후보로 넘어간다. 없으면 null.
 */

import { describe, expect, test } from 'bun:test';
import { pickFirstHumanPrompt, TITLE_MAX } from '../session-title';

const c = (request_id: string, text: string | null, prompt_origin: 'human' | null = 'human', timestamp = 1) =>
  ({ request_id, text, prompt_origin, timestamp });

describe('pickFirstHumanPrompt', () => {
  test('분류 전 후보가 자동 입력 꼴이면 건너뛰고, 사람 입력 꼴이면 고른다', () => {
    expect(pickFirstHumanPrompt([
      c('n1', 'You have 1 orchestration message. Run `orca ...`', null),
      c('n2', '<task-notification>done</task-notification>', null),
      c('n3', '배포 스크립트를 점검해 줘', null),
    ])).toEqual({ request_id: 'n3', timestamp: 1, text: '배포 스크립트를 점검해 줘' });
  });

  test('앞쪽 system-reminder·태그를 걷고 공백을 줄인다', () => {
    const r = pickFirstHumanPrompt([
      c('h1', '<system-reminder>ctx</system-reminder>\n  <command-name>/commit</command-name>\n\n  메시지  정리'),
    ]);
    expect(r?.text).toBe('/commit 메시지 정리');
  });

  test('TITLE_MAX 자를 넘으면 자른다', () => {
    const r = pickFirstHumanPrompt([c('h1', '가'.repeat(TITLE_MAX + 50))]);
    expect(r?.text).toHaveLength(TITLE_MAX);
  });

  test('글이 비거나 풀 수 없는 후보는 건너뛰고, 사람 입력이 없으면 null', () => {
    expect(pickFirstHumanPrompt([c('h1', null), c('h2', '<image/>'), c('h3', '세 번째')])?.request_id).toBe('h3');
    expect(pickFirstHumanPrompt([c('n1', '[SYSTEM NOTIFICATION] x', null)])).toBeNull();
    expect(pickFirstHumanPrompt([])).toBeNull();
  });
});
