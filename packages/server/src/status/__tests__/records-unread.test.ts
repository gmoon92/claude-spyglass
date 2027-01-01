/** records-unread.test.ts — 기록을 못 읽은 것과 기록이 없는 것은 답이 다르다. */
import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import { SpyglassDatabase } from '@spyglass/storage';
import { collectStatusInputs } from '../collect';
import { NO_DB_FACTS, readStatusDbFacts } from '../db-facts';
import { evaluateStatus } from '../evaluate';

setDefaultTimeout(30_000); // 빈 DB 를 처음부터 만든다 — 기계가 바쁘면 기본 5초를 넘긴다
const NOW = Date.now();
const last = (r: ReturnType<typeof evaluateStatus>) => r.items.find((i) => i.id === 'hooks')!.detail.lastEventAt;

describe('recordsUnread', () => {
  it('못 읽으면 true, 읽었는데 하나도 없으면 false', async () => {
    const db = new SpyglassDatabase({ dbPath: ':memory:', autoInit: true });
    const unread = evaluateStatus(await collectStatusInputs(db.instance, NOW, NO_DB_FACTS));
    const none = evaluateStatus(await collectStatusInputs(db.instance, NOW, readStatusDbFacts(db.instance, NOW)));
    db.close();
    expect([unread.recordsUnread, last(unread)]).toEqual([true, null]);
    expect([none.recordsUnread, last(none)]).toEqual([false, null]);
  });
});
