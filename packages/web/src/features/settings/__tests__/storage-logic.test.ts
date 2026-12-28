/**
 * storage-logic.test.ts — 설정 저장 공간 묶음(F30) 줄 만들기. 시안 v4 prototype.js settings() '저장 공간'.
 *
 * 줄: 사용 · 압축 절약 · 디스크 여유 · 마지막 정리(시각 + 지운 세션 n개) · 보관(원본 n일, 일별 요약 365일).
 * [자세히]: 항목별 크기 5개 + 하루 증가.
 * 빈 상태: 하루 증가 null → "7일 뒤 표시", 잴 수 없는 항목 → "확인할 수 없음", 정리 기록 없음 → "아직 정리 전".
 * 디스크 여유 색은 상태 API disk 판정 level 을 그대로 쓴다.
 */
import { describe, expect, it } from 'vitest';
import { storageRows, type StorageUsage } from '../storage-logic';

const K = 'ui:settings-view.sheet.storage';
const fmtSize = (n: number) => `${n}B`;
const fmtTime = (ts: number) => `T${ts}`;
const FULL: StorageUsage = {
  total_bytes: 1000,
  items: { db: 600, wal: 50, graph: 100, archive: 200, logs: 50 },
  saved_bytes: 5000,
  disk_free_bytes: 9000,
  daily_growth_bytes: 12,
  last_cleanup: { at: 777, deleted_sessions: 12, freed_bytes: 300, retention_days: 30 },
};
const rows = (u: StorageUsage, over: Partial<Parameters<typeof storageRows>[1]> = {}) =>
  storageRows(u, { diskLevel: 'ok', retentionDays: 30, fmtSize, fmtTime, ...over });

describe('storageRows — 본 줄', () => {
  it('사용·압축 절약·디스크 여유·마지막 정리·보관 순서, 값과 보조 문구', () => {
    const { main } = rows(FULL);
    expect(main.map((r) => r.id)).toEqual(['used', 'saved', 'disk-free', 'last-cleanup', 'retention']);
    expect(main[0]).toMatchObject({ labelKey: `${K}.used`, value: '1000B', tone: null });
    // 압축으로 아낀 공간은 1차 숫자(사용) 아래 보조 줄 + 툴팁(기획 결정 msg_40eaff73a547).
    expect(main[1]).toMatchObject({ value: '5000B', tone: null, secondary: true, tipKey: 'ui:help.glossary.compression-saved.desc' });
    expect(main[0].secondary).toBeFalsy();
    expect(main[2]).toMatchObject({ value: '9000B', tone: null });
    expect(main[3]).toMatchObject({ value: 'T777', sub: { key: `${K}.cleaned-older`, vars: { days: 30, count: 12 } } });
    expect(main[4]).toMatchObject({ valueKey: { key: `${K}.retention-raw`, vars: { days: 30 } }, sub: { key: `${K}.retention-summary` } });
  });

  it('정리 기록이 없으면 "아직 정리 전", 잴 수 없는 압축 절약·디스크 여유는 "확인할 수 없음"', () => {
    const { main } = rows({ ...FULL, last_cleanup: null, saved_bytes: null, disk_free_bytes: null });
    const by = Object.fromEntries(main.map((r) => [r.id, r]));
    expect(by['last-cleanup']).toMatchObject({ value: null, valueKey: { key: `${K}.not-cleaned` }, sub: null });
    expect(by.saved).toMatchObject({ value: null, valueKey: { key: `${K}.unknown` }, tone: null });
    expect(by['disk-free']).toMatchObject({ value: null, valueKey: { key: `${K}.unknown` } });
  });

  it('디스크 여유 색은 disk 판정 level(주의·문제)', () => {
    expect(rows(FULL, { diskLevel: 'warn' }).main[2].tone).toBe('warn');
    expect(rows(FULL, { diskLevel: 'error' }).main[2].tone).toBe('error');
  });

  it('보관 일수는 서버 값 — 정리 기록의 retention_days 가 먼저, 없으면 진단의 보관 기간', () => {
    expect(rows({ ...FULL, last_cleanup: { ...FULL.last_cleanup!, retention_days: 14 } }, { retentionDays: 30 }).main[4].valueKey).toMatchObject({ vars: { days: 14 } });
    expect(rows({ ...FULL, last_cleanup: null }, { retentionDays: 45 }).main[4].valueKey).toMatchObject({ vars: { days: 45 } });
    expect(rows({ ...FULL, last_cleanup: null }, { retentionDays: null }).main[4]).toMatchObject({ valueKey: { key: `${K}.unknown` } });
  });
});

describe('storageRows — [자세히]', () => {
  it('항목별 크기 5개 + 하루 증가', () => {
    const { detail } = rows(FULL);
    expect(detail.map((r) => r.id)).toEqual(['db', 'wal', 'graph', 'archive', 'logs', 'daily-growth']);
    expect(detail[0]).toMatchObject({ labelKey: `${K}.item.db`, value: '600B' });
    expect(detail[5]).toMatchObject({ labelKey: `${K}.daily-growth`, valueKey: { key: `${K}.growth-value`, vars: { size: '12B' } } });
  });

  it('잴 수 없는 항목은 "확인할 수 없음", 하루 증가 null 은 "7일 뒤 표시"', () => {
    const { detail } = rows({ ...FULL, items: { ...FULL.items, graph: null }, daily_growth_bytes: null });
    expect(detail.find((r) => r.id === 'graph')).toMatchObject({ value: null, valueKey: { key: `${K}.unknown` } });
    expect(detail.find((r) => r.id === 'daily-growth')).toMatchObject({ value: null, valueKey: { key: `${K}.growth-pending` } });
  });
});

describe('storageRows — 마지막 정리와 오래된 기록 정리(5.1 B1)', () => {
  const job = (over: Partial<NonNullable<StorageUsage['cleanup_job']>> = {}): NonNullable<StorageUsage['cleanup_job']> => ({
    id: 1, days: 7, cutoff: 1, state: 'running', step: 2, failed_step: null, error: null, started_at: 1, finished_at: null,
    expected_sessions: 3, deleted_sessions: null, backup: null, backup_skipped: false, freed_bytes: null, unreclaimed_bytes: null,
    reclaim: null, reclaim_only: false, ...over,
  });
  const last = (u: StorageUsage) => rows(u).main.find((r) => r.id === 'last-cleanup')!;

  it('정리 중이면 "정리 중" · "n/3 단계"', () => {
    expect(last({ ...FULL, cleanup_job: job() })).toMatchObject({
      valueKey: { key: `${K}.cleanup.last-running` }, sub: { key: `${K}.cleanup.last-step`, vars: { step: 2 } },
    });
  });

  it('멈췄다 이어서 끝낸 정리가 백업 둘을 남겼으면 수와 크기를 마지막 정리 아래에 둔다. 그 밖에는 줄이 없다', () => {
    const ids = (u: StorageUsage) => rows(u).main.map((r) => r.id);
    expect(ids({ ...FULL, kept_backups: null })).not.toContain('cleanup-backups');
    const u: StorageUsage = { ...FULL, kept_backups: { count: 2, bytes: 640 } };
    expect(ids(u).slice(ids(u).indexOf('last-cleanup'))).toEqual(['last-cleanup', 'cleanup-backups', 'retention']);
    expect(rows(u).main.find((r) => r.id === 'cleanup-backups')).toMatchObject({
      valueKey: { key: `${K}.cleanup-backups-value`, vars: { count: 2, size: '640B' } }, sub: { key: `${K}.cleanup-backups-sub` },
    });
  });

  it('공간 되찾기가 남았으면 "되찾기 남음"(주의 색) · "방금 세션 n개 지움"', () => {
    const u: StorageUsage = { ...FULL, last_cleanup: { ...FULL.last_cleanup!, deleted_sessions: 41, manual: true, reclaim_pending: true } };
    expect(last(u)).toMatchObject({
      valueKey: { key: `${K}.cleanup.last-reclaim-pending` }, tone: 'warn',
      sub: { key: `${K}.cleanup.last-reclaim-pending-sub`, vars: { count: 41 } },
    });
  });

  it('수동으로 7일을 지운 뒤에도 보관 줄은 정책(진단 보관 기간)을 보인다', () => {
    const u: StorageUsage = { ...FULL, last_cleanup: { ...FULL.last_cleanup!, retention_days: 7, manual: true } };
    const main = rows(u, { retentionDays: 30 }).main;
    expect(main.find((r) => r.id === 'last-cleanup')).toMatchObject({ sub: { key: `${K}.cleaned-older`, vars: { days: 7, count: 12 } } });
    expect(main.find((r) => r.id === 'retention')).toMatchObject({ valueKey: { key: `${K}.retention-raw`, vars: { days: 30 } } });
  });
});

describe('storageRows — 압축 절약 계산 중(5.1.0)', () => {
  it('서버가 아직 세는 중이면 "계산 중", 세지 못한 것(상태 없음)은 그대로 "확인할 수 없음"', () => {
    const saved = (u: StorageUsage) => rows(u).main.find((r) => r.id === 'saved')!;
    expect(saved({ ...FULL, saved_bytes: null, saved_state: 'computing' })).toMatchObject({ valueKey: { key: `${K}.computing` }, secondary: true });
    expect(saved({ ...FULL, saved_bytes: null })).toMatchObject({ valueKey: { key: `${K}.unknown` } });
    // 이전 값을 주며 다시 세는 중(stale)이면 값을 그대로 보인다.
    expect(saved({ ...FULL, saved_bytes: 5000, saved_state: 'stale' })).toMatchObject({ value: '5000B' });
  });
});
