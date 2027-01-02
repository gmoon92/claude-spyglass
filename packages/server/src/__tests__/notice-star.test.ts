/** GitHub 별 카드 — 언제 처음 나오고, 몇 번까지 나오고, 언제 끝나나. 시각은 넣어 주고 기록은 지어낸 것이다. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '@spyglass/storage';
import { closeStar, openStarDay, takeStarTurn } from '../notice-star';
import { noticeStarRouter } from '../routes/notice-star';

const DAY = 86_400_000;
const START = new Date('2030-03-01T12:00:00').getTime();
let db: Database;

beforeEach(() => { db = new Database(':memory:'); runMigrations(db); });
afterEach(() => db.close());

function records(days: number, project = ''): void {
  const columns = (db.query('PRAGMA table_info(day_totals)').all() as Array<{ name: string; notnull: number; type: string }>).filter((c) => c.notnull);
  for (let i = 0; i < days; i += 1) {
    const row = columns.map((c) => c.name === 'day' ? `2030-02-${String(i + 1).padStart(2, '0')}` : c.name === 'project_name' ? project : c.type === 'TEXT' ? '{}' : 1);
    db.query(`INSERT INTO day_totals (${columns.map((c) => c.name).join()}) VALUES (${columns.map(() => '?').join()})`).run(...row);
  }
}
/** 사흘을 열고 그 사흘째의 시각을 답한다. */
function threeDays(from = START): number {
  for (let d = 0; d < 3; d += 1) openStarDay(db, '5.9.0', from + d * DAY);
  return from + 2 * DAY;
}

describe('처음 나오는 날', () => {
  it('기록이 여드레, 연 날이 사흘이면 나온다', () => {
    records(8);
    expect([0, 1, 2].map((d) => openStarDay(db, '5.9.0', START + d * DAY))).toEqual([false, false, true]);
  });

  it('기록이 이레까지면 나오지 않는다. 프로젝트마다의 줄은 날로 세지 않는다', () => {
    records(7);
    records(7, 'sample');
    expect(takeStarTurn(db, threeDays())).toBeNull();
  });

  it('하루에 여러 번 열어도 하루다', () => {
    records(8);
    for (let i = 0; i < 5; i += 1) expect(openStarDay(db, '5.9.0', START + i * 60_000)).toBe(false);
  });

  it('업데이트한 날에는 나오지 않고 이튿날 나온다', () => {
    records(8);
    const third = threeDays();
    expect(openStarDay(db, '5.9.1', third)).toBe(false);
    expect(takeStarTurn(db, third)).toBeNull();
    expect(openStarDay(db, '5.9.1', third + DAY)).toBe(true);
  });
});

describe('모두 두 번이 끝', () => {
  it('앱과 브라우저가 함께 물으면 먼저 물은 쪽만 띄운다', () => {
    records(8);
    const now = threeDays();
    expect([takeStarTurn(db, now), takeStarTurn(db, now)]).toEqual([1, null]);
  });

  it('미루면 30일 뒤에 한 번 더, 그 뒤로는 나오지 않는다', () => {
    records(8);
    const now = threeDays();
    takeStarTurn(db, now);
    closeStar(db, false, now + DAY);
    expect(takeStarTurn(db, now + 30 * DAY)).toBeNull();
    expect(takeStarTurn(db, now + 31 * DAY)).toBe(2);
    expect(takeStarTurn(db, now + 400 * DAY)).toBeNull();
  });

  it('누르지 않고 둔 것도 한 번으로 센다', () => {
    records(8);
    const now = threeDays();
    takeStarTurn(db, now);
    expect(takeStarTurn(db, now + 29 * DAY)).toBeNull();
    expect(takeStarTurn(db, now + 30 * DAY)).toBe(2);
  });

  it('저장소를 열었으면 첫 번째에서 끝난다', () => {
    records(8);
    const now = threeDays();
    takeStarTurn(db, now);
    closeStar(db, true, now);
    expect(openStarDay(db, '5.9.0', now + 60 * DAY)).toBe(false);
  });
});

it('주소: 모르는 일이면 400, 아직 때가 아니면 띄우지 않는다', async () => {
  const post = (did?: string): Promise<Response | null> => noticeStarRouter(new Request('http://localhost/api/notice/star', { method: 'POST', body: JSON.stringify({ did }) }), db);
  expect((await post())?.status).toBe(400);
  expect(await (await post('open'))?.json()).toEqual({ success: true, data: { due: false } });
  expect(await (await post('show'))?.json()).toEqual({ success: true, data: { turn: null } });
  expect(await noticeStarRouter(new Request('http://localhost/api/notice/star'), db)).toBeNull();
});
