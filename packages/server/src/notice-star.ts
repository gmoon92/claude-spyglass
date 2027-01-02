/**
 * notice-star.ts — GitHub 별을 부탁하는 카드를 지금 보여도 되나, 몇 번 보였나
 *
 * 앱과 브라우저가 함께 쓰는 서버에 남긴다. 그래서 한 사람에게 모두 두 번이고, 두 곳에 함께 뜨지 않는다.
 * 화면만 아는 조건(무엇을 보고 있나, 급한 안내가 있나)은 web features/star/use-star.ts 가 본다.
 * 별을 눌렀는지는 묻지 않는다. 저장소를 열었으면 끝난 것으로 친다.
 */
import type { Database } from 'bun:sqlite';
import { countRecordDays, getMetadata, localDay, setMetadata } from '@spyglass/storage';

const KEY = 'notice.star';
const RECORD_DAYS_OVER = 7;
const OPEN_DAYS = 3;
const AGAIN_MS = 30 * 86_400_000;
const TIMES = 2;

interface StarState {
  /** 화면을 연 날의 수와 그 마지막 날. */
  days: number;
  lastDay: string;
  /** 마지막으로 본 버전과 그것을 처음 본 날. 업데이트한 날에는 부탁하지 않는다. */
  version: string;
  versionDay: string;
  shown: number;
  /** 마지막으로 보였거나 미룬 때. */
  at: number;
  over: boolean;
}
const NEW: StarState = { days: 0, lastDay: '', version: '', versionDay: '', shown: 0, at: 0, over: false };

function read(db: Database): StarState {
  try { return { ...NEW, ...JSON.parse(getMetadata(db, KEY) ?? '{}') as Partial<StarState> }; } catch { return NEW; }
}
const write = (db: Database, state: StarState): void => setMetadata(db, KEY, JSON.stringify(state));

function isDue(db: Database, s: StarState, now: number): boolean {
  if (s.over || s.shown >= TIMES || s.days < OPEN_DAYS || s.versionDay === localDay(now)) return false;
  if (s.shown > 0 && now - s.at < AGAIN_MS) return false;
  return countRecordDays(db) > RECORD_DAYS_OVER;
}

/** 오늘 화면을 열었다. 부탁해도 되는 날이면 true. */
export function openStarDay(db: Database, version: string, now = Date.now()): boolean {
  const s = read(db), day = localDay(now);
  const next = {
    ...s,
    ...(s.lastDay !== day && { days: s.days + 1, lastDay: day }),
    ...(s.version !== version && { version, versionDay: day }),
  };
  if (next.lastDay !== s.lastDay || next.version !== s.version) write(db, next);
  return isDue(db, next, now);
}

/** 카드를 띄우기 바로 앞에 부른다. 띄워도 되면 세고 몇 번째인지 답한다. 먼저 물은 창만 띄운다. */
export function takeStarTurn(db: Database, now = Date.now()): number | null {
  const s = read(db);
  if (!isDue(db, s, now)) return null;
  write(db, { ...s, shown: s.shown + 1, at: now });
  return s.shown + 1;
}

/** 카드를 닫았다. opened 는 저장소를 열고 닫은 것이다. */
export function closeStar(db: Database, opened: boolean, now = Date.now()): void {
  const s = read(db);
  write(db, { ...s, at: now, over: s.over || opened || s.shown >= TIMES });
}
