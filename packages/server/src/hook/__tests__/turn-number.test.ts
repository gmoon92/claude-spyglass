/**
 * 턴 번호는 다시 쓰지 않는다 — 보존 정리가 옛 요청을 지운 세션을 이어 써도 이미 쓴 번호가 나오지 않는다.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession, deleteOldData, upsertTurnHitSummary } from '@spyglass/storage';
import { assignTurnId } from '../turn';

const DAY = 86_400_000;
const now = Date.now();
let dir: string;
let sdb: SpyglassDatabase;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'turn-number-'));
  sdb = new SpyglassDatabase({ dbPath: join(dir, 't.db'), autoInit: true });
  createSession(sdb.instance, { id: 's', project_name: 'p', started_at: now - 60 * DAY });
});
afterEach(() => { sdb.close(); rmSync(dir, { recursive: true, force: true }); });

function prompt(daysAgo: number): string {
  const turnId = assignTurnId(sdb.instance, 's');
  createRequest(sdb.instance, { id: `prompt-${turnId}`, session_id: 's', timestamp: now - daysAgo * DAY, type: 'prompt', event_type: 'prompt', turn_id: turnId });
  return turnId;
}
const cleanUp = (): number => deleteOldData(sdb.instance, now - 30 * DAY);

it('빈 세션은 1 부터, 열 번째 다음은 열한 번째다', () => {
  expect(Array.from({ length: 11 }, () => prompt(1))).toEqual(Array.from({ length: 11 }, (_, i) => `s-T${i + 1}`));
});

it('옛 프롬프트가 지워져도 남은 턴의 번호를 다시 쓰지 않는다', () => {
  for (const daysAgo of [40, 40, 40, 1, 1]) prompt(daysAgo);
  cleanUp();
  expect(prompt(0)).toBe('s-T6');
});

it('프롬프트만 지워지고 그 턴의 도구 행이 남은 경우에도 다시 쓰지 않는다', () => {
  const turnId = prompt(31);
  createRequest(sdb.instance, { id: 'tool-1', session_id: 's', timestamp: now - 29 * DAY, type: 'tool_call', event_type: 'tool', turn_id: turnId });
  cleanUp();
  expect(prompt(0)).toBe('s-T2');
});

it('요청이 모두 지워진 세션을 이어 써도 남아 있는 옛 판정의 번호를 다시 쓰지 않는다', () => {
  const turnId = prompt(40);
  upsertTurnHitSummary(sdb.instance, [{
    session_id: 's', turn_id: turnId, turn_at: now - 40 * DAY, origin: 'human', doc: 'd', kind: 'skill', verdict: 'manual', excerpt: null,
  }], now);
  cleanUp(); // 세션 행도 지워진다. 저장할 때는 ensureSession 이 다시 만든다
  expect(assignTurnId(sdb.instance, 's')).toBe('s-T2');
});
