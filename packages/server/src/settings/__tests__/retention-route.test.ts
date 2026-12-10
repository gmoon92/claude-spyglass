/**
 * retention-route.test.ts — 보관 기간(F12): /api/settings/retention 과 diag retention 이 같은 값(원본·요약)을 준다.
 * 날짜 필터 '전체' 의 "보관 기간 전체(30일)", 세션 목록 끝 "30일보다 오래된 세션은 요약만 남습니다" 의 일수 출처.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '@spyglass/storage';
import { settingsRouter } from '../../routes/settings';

const saved = { r: process.env.SPYGLASS_RETENTION_DAYS, s: process.env.SPYGLASS_SUMMARY_RETENTION_DAYS };
afterEach(() => {
  if (saved.r === undefined) delete process.env.SPYGLASS_RETENTION_DAYS; else process.env.SPYGLASS_RETENTION_DAYS = saved.r;
  if (saved.s === undefined) delete process.env.SPYGLASS_SUMMARY_RETENTION_DAYS; else process.env.SPYGLASS_SUMMARY_RETENTION_DAYS = saved.s;
});

async function get(path: string): Promise<Record<string, unknown>> {
  const db = new Database(':memory:');
  runMigrations(db);
  const url = new URL(`http://localhost${path}`);
  const res = await settingsRouter(new Request(url), db);
  if (!(res instanceof Response)) throw new Error(`${path} 를 처리하지 않았다`);
  const body = (await res.json()) as { data: Record<string, unknown> };
  db.close();
  return body.data;
}

describe('보관 기간', () => {
  it('기본값 — 원본 30일, 요약 365일', async () => {
    delete process.env.SPYGLASS_RETENTION_DAYS;
    delete process.env.SPYGLASS_SUMMARY_RETENTION_DAYS;
    expect(await get('/api/settings/retention')).toEqual({ days: 30, summaryDays: 365 });
  });

  it('설정값을 그대로 준다(화면은 이 값으로 문구를 만든다)', async () => {
    process.env.SPYGLASS_RETENTION_DAYS = '14';
    process.env.SPYGLASS_SUMMARY_RETENTION_DAYS = '180';
    expect(await get('/api/settings/retention')).toEqual({ days: 14, summaryDays: 180 });
  });
});
