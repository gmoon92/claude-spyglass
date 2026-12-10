/**
 * P3(5.0.1) — 서버가 ?reminders=new 로 '그 턴에 처음 나온 리마인더 블록'만 보내도
 * 화면의 computeNewRemindersByTurn 결과(턴별 신규 리마인더 Map)가 원문 그대로일 때와 같다.
 * 실데이터 모양: 같은 리마인더 묶음이 수십 턴에 반복되고, 중간에 새 블록이 섞이며, 한 턴 안에 같은 블록이 두 번 나오기도 한다.
 * 줄이는 함수는 서버와 같은 packages/types/src/system-reminder.ts keepNewReminderBlocks(단일 출처).
 */
import { describe, it, expect } from 'vitest';
import { keepNewReminderBlocks } from '../../../../types/src/system-reminder';
import { computeNewRemindersByTurn } from '../system-reminder';

const block = (body: string): string => `<system-reminder>\n${body}\n</system-reminder>\n\n`;
const A = 'Note: the file "a.md" was read or changed before this conversation was summarized.';
const B = 'As you answer the user\'s questions, you can use the following context:\n# claudeMd\n규칙 본문';
const C = 'The user sent a new message while you were working.';
const D = 'Contents of rules/x.md:\n긴 규칙';

function realisticTurns(): Array<{ turn_id: string; turn_index: number; system_reminder: string | null }> {
  const out: Array<{ turn_id: string; turn_index: number; system_reminder: string | null }> = [];
  for (let i = 1; i <= 40; i++) {
    let raw: string | null = block(A) + block(B);
    if (i >= 12) raw += block(C);
    if (i === 20) raw += block(D) + block(D); // 한 턴 안 중복
    if (i >= 25) raw += block(D);
    if (i % 9 === 0) raw = null; // 리마인더 없는 턴
    out.push({ turn_id: `s-T${i}`, turn_index: i, system_reminder: raw });
  }
  return out.reverse(); // 응답 순서가 시간 역순이어도
}

describe('keepNewReminderBlocks — 화면 Map 동일성', () => {
  it('반복 리마인더를 줄인 응답으로도 턴별 신규 리마인더 Map 이 같다', () => {
    const full = realisticTurns();
    const reduced = keepNewReminderBlocks(full);
    expect(computeNewRemindersByTurn(reduced)).toEqual(computeNewRemindersByTurn(full));
  });
  it('처음 나온 턴만 리마인더를 싣고, 반복 턴은 비운다', () => {
    const reduced = keepNewReminderBlocks(realisticTurns());
    const byId = new Map(reduced.map((t) => [t.turn_id, t.system_reminder]));
    expect(byId.get('s-T1')).toContain(A);
    expect(byId.get('s-T1')).toContain(B);
    expect(byId.get('s-T2')).toBeNull();
    expect(byId.get('s-T12')).toContain(C);
    expect(byId.get('s-T12')).not.toContain(A);
    expect(byId.get('s-T20')?.split(D).length).toBe(2); // 한 번만
    expect(byId.get('s-T25')).toBeNull();
  });
  it('입력 순서와 턴의 다른 필드는 그대로', () => {
    const full = realisticTurns();
    const reduced = keepNewReminderBlocks(full);
    expect(reduced.map((t) => t.turn_id)).toEqual(full.map((t) => t.turn_id));
    expect(full[full.length - 1].system_reminder).toContain(A); // 입력은 바꾸지 않는다
  });
});
