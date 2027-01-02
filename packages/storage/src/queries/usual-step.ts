/**
 * 평소 속도 — 한 대화가 쓰는 동안 5분에 쓰는 양의 가운뎃값. 지난 30일을 훑어야 나오는 값이라 하루에 한 번만 센다.
 *
 * 쓰기 Worker 가 그날의 값을 적어 둔다(keepUsualStep). 읽는 연결은 쓰지 못한다 — 적힌 값이 없으면 직접 세어 하루 동안 들고 있는다.
 * 호출자: queries/picture-alive.ts / server runtime/usage-sync.ts
 */
import type { Database } from 'bun:sqlite';
import { USAGE_WEIGHT } from '../domain/usage-weight';
import { getMetadata, setMetadata } from './metadata';
import { localDayStart, median } from './request/token-usage';
import { covers } from './usage/api-calls';

export const STEP_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const USUAL_DAYS = 30;
const USUAL_MIN_DAYS = 7;
const KEY = 'usual_step';

interface Usual { day: number; step: number | null }
const usualOf = new WeakMap<Database, Usual>();

/** 기록이 이레가 안 되면 null. */
export function usualStep(db: Database, now: number): number | null {
  const day = localDayStart(now);
  const kept = usualOf.get(db);
  if (kept?.day === day) return kept.step;
  const usual = written(db, day) ?? count(db, day);
  if (usual) usualOf.set(db, usual);
  return usual?.step ?? null;
}

/** 오늘 값이 없으면 세어 적는다. 지난 기록을 채우는 중이면 적지 않는다. */
export function keepUsualStep(db: Database, now = Date.now()): void {
  const day = localDayStart(now);
  if (written(db, day)) return;
  const usual = count(db, day);
  if (usual) setMetadata(db, KEY, JSON.stringify(usual));
}

function written(db: Database, day: number): Usual | null {
  const raw = getMetadata(db, KEY);
  const usual = raw === null ? null : (JSON.parse(raw) as Usual);
  return usual?.day === day ? usual : null;
}

function count(db: Database, day: number): Usual | null {
  const from = day - USUAL_DAYS * DAY_MS;
  if (!covers(db, from)) return null;
  const { input, output, cacheCreation, cacheRead } = USAGE_WEIGHT;
  const steps = db.query(`
    SELECT ts / ${STEP_MS} AS step, SUM(tokens_input * ${input} + tokens_output * ${output} + cache_creation_tokens * ${cacheCreation} + cache_read_tokens * ${cacheRead}) AS weight
      FROM api_calls WHERE ts >= ? AND ts < ? AND session_id <> '' GROUP BY session_id, step HAVING weight > 0
  `).all(from, day) as Array<{ step: number; weight: number }>;
  const days = new Set(steps.map((s) => localDayStart(s.step * STEP_MS)));
  return { day, step: days.size >= USUAL_MIN_DAYS ? median(steps.map((s) => s.weight)) : null };
}
