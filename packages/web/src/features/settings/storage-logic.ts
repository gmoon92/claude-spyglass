/**
 * features/settings/storage-logic.ts — 설정 '저장 공간' 묶음(4.17 F30)의 줄 만들기(순수 함수).
 *
 * 데이터: GET /api/settings/storage(server runtime/storage-usage.ts collectStorageUsage).
 * 시안: 허브 .claude/docs/design/spyglass-layout/prototype.js settings() '저장 공간' 패널.
 *   본 줄 — 사용 · 압축 절약 · 디스크 여유 · 마지막 정리(시각 + 지운 세션 n개) · 보관(원본 n일, 일별 요약 365일)
 *   [자세히] — 항목별 크기 5개 + 하루 증가
 * 화면 문구 규칙: 한 줄 한 정보 — 값과 보조 문구를 칸으로 나누고 줄표·가운데점으로 잇지 않는다.
 * 빈 상태: 잴 수 없는 값(null) → "확인할 수 없음", 하루 증가 null(표본 7일 전) → "7일 뒤 표시", 정리 기록 없음 → "아직 정리 전".
 * 마지막 정리(5.1 B1 시안 prototype.js settings()): 정리 중 → "정리 중 · n/3 단계", 공간 되찾기 남음 → "되찾기 남음 · 방금 세션 n개 지움"(주의 색),
 *   그 밖 → 시각 · "n일 지난 세션 n개"(자동·수동 같은 꼴). 멈췄다 이어서 끝낸 정리면 아래에 정리 백업 줄(수·크기).
 * 일별 요약 365일은 서버 설계 고정값이라 문구에 둔다(원본 보관 일수만 서버 값 — 사용자 설정이 아니다, E3).
 */
import type { StatusLevel } from '../../lib/status-api';
import type { CleanupJob } from './cleanup-api';

const K = 'ui:settings-view.sheet.storage';

/** GET /api/settings/storage 응답 data — server runtime/storage-usage.ts StorageUsage 1:1. */
export interface StorageUsage {
  total_bytes: number;
  items: { db: number | null; wal: number | null; graph: number | null; archive: number | null; logs: number | null };
  saved_bytes: number | null;
  /** 압축 절약 상태(5.1.0) — computing 이면 아직 세는 중("계산 중"). 옛 서버는 없다. */
  saved_state?: 'ready' | 'stale' | 'computing';
  disk_free_bytes: number | null;
  daily_growth_bytes: number | null;
  last_cleanup: {
    at: number;
    deleted_sessions: number;
    freed_bytes: number | null;
    retention_days: number;
    /** 사용자가 연 오래된 기록 정리(5.1 B1). 옛 서버는 없다. */
    manual?: boolean;
    /** 기록은 지웠지만 공간 되찾기가 남음. */
    reclaim_pending?: boolean;
  } | null;
  /** 멈췄다 이어서 끝낸 정리가 남긴 백업 둘(total_bytes 에는 들지 않는다). 옛 서버는 없다. */
  kept_backups?: { count: number; bytes: number } | null;
  /** 진행 중이거나 마지막 오래된 기록 정리 작업(5.1 B1). 옛 서버는 없다. */
  cleanup_job?: CleanupJob | null;
}

/** 문구 키와 값 — t(key, vars). */
export interface TextRef {
  key: string;
  vars?: Record<string, unknown>;
}

/** 한 줄 — 이름 · 값 · 보조 문구 세 칸. 값은 이미 만든 글(value)이거나 문구 키(valueKey). */
export interface StorageRow {
  id: string;
  labelKey: string;
  value: string | null;
  valueKey: TextRef | null;
  sub: TextRef | null;
  /** 값 색 — good(아낀 공간), warn·error(디스크 판정), null(기본). */
  tone: 'warn' | 'error' | null;
  /** 위 줄에 딸린 보조 줄(들여 쓰고 작게) — 압축으로 아낀 공간은 1차 숫자(사용)의 보조다. */
  secondary?: boolean;
  /** 이름 칸 툴팁 문구 키. */
  tipKey?: string;
  /** 값이 아직 없다 — 이름은 그대로 두고 값 자리만 스켈레톤으로 그린다. */
  pending?: boolean;
}

export interface StorageRowOptions {
  /** 상태 API disk 판정 level — 디스크 여유 색. 모르면 'ok'. */
  diskLevel: StatusLevel;
  /** 진단(/api/settings/diag retention.days) 보관 일수 — 정리 기록이 없을 때 쓴다. 모르면 null. */
  retentionDays: number | null;
  /** 진단을 아직 읽는 중 — 보관 일수를 「확인할 수 없음」이라고 하지 않는다. */
  retentionPending?: boolean;
  fmtSize: (bytes: number) => string;
  fmtTime: (ts: number) => string;
}

const UNKNOWN: TextRef = { key: `${K}.unknown` };

function row(id: string, labelKey: string, rest: Partial<Omit<StorageRow, 'id' | 'labelKey'>> = {}): StorageRow {
  return { id, labelKey, value: null, valueKey: null, sub: null, tone: null, ...rest };
}

/** 크기 줄 — null 이면 "확인할 수 없음". */
function sizeRow(id: string, labelKey: string, bytes: number | null, fmt: (b: number) => string, tone: StorageRow['tone'] = null): StorageRow {
  return bytes == null ? row(id, labelKey, { valueKey: UNKNOWN }) : row(id, labelKey, { value: fmt(bytes), tone });
}

/** 마지막 정리 줄 — 도는 정리 > 되찾기 남음 > 마지막 결과 > 아직 정리 전. */
function lastCleanupRow(u: StorageUsage, o: StorageRowOptions): StorageRow {
  const job = u.cleanup_job;
  const last = u.last_cleanup;
  if (job?.state === 'running') {
    return row('last-cleanup', `${K}.last-cleanup`, {
      valueKey: { key: `${K}.cleanup.last-running` },
      sub: { key: `${K}.cleanup.last-step`, vars: { step: job.step } },
    });
  }
  if (!last) return row('last-cleanup', `${K}.last-cleanup`, { valueKey: { key: `${K}.not-cleaned` } });
  if (last.reclaim_pending) {
    return row('last-cleanup', `${K}.last-cleanup`, {
      valueKey: { key: `${K}.cleanup.last-reclaim-pending` },
      sub: { key: `${K}.cleanup.last-reclaim-pending-sub`, vars: { count: last.deleted_sessions } },
      tone: 'warn',
    });
  }
  return row('last-cleanup', `${K}.last-cleanup`, {
    value: o.fmtTime(last.at),
    sub: { key: `${K}.cleaned-older`, vars: { days: last.retention_days, count: last.deleted_sessions } },
  });
}

export function storageRows(u: StorageUsage, o: StorageRowOptions): { main: StorageRow[]; detail: StorageRow[] } {
  const diskTone = o.diskLevel === 'ok' ? null : o.diskLevel;
  const cleanup = u.last_cleanup;
  // 수동 정리의 일수는 그때 고른 기간이다 — 보관 정책(원본 n일)은 자동 정리 기록·진단 값만 쓴다(한 번 정리 뒤에도 정책은 그대로, E3).
  const days = (cleanup && !cleanup.manual ? cleanup.retention_days : null) ?? o.retentionDays;

  const main: StorageRow[] = [
    row('used', `${K}.used`, { value: o.fmtSize(u.total_bytes) }),
    // 압축으로 아낀 공간 — 사용 아래 보조 줄(기획 결정: 1차 숫자는 사용). 같은 내용 한 번만 저장(CAS)으로 줄인 크기.
    // 서버가 배경에서 세는 중(값 없음)이면 "확인할 수 없음" 이 아니라 "계산 중"(5.1.0 — 세기를 기다리지 않는다).
    {
      ...(u.saved_bytes == null && u.saved_state === 'computing'
        ? row('saved', `${K}.saved`, { valueKey: { key: `${K}.computing` } })
        : sizeRow('saved', `${K}.saved`, u.saved_bytes, o.fmtSize, null)),
      secondary: true,
      tipKey: 'ui:help.glossary.compression-saved.desc',
    },
    sizeRow('disk-free', `${K}.disk-free`, u.disk_free_bytes, o.fmtSize, diskTone),
    lastCleanupRow(u, o),
    // 정리했는데 덜 비어 보이는 까닭 — 백업 둘이 자리를 차지할 때만 둔다.
    ...(u.kept_backups ? [row('cleanup-backups', `${K}.cleanup-backups`, {
      valueKey: { key: `${K}.cleanup-backups-value`, vars: { count: u.kept_backups.count, size: o.fmtSize(u.kept_backups.bytes) } },
      sub: { key: `${K}.cleanup-backups-sub` },
      secondary: true,
      tipKey: `${K}.cleanup-backups-tip`,
    })] : []),
    row('retention', `${K}.retention`, {
      valueKey: days != null ? { key: `${K}.retention-raw`, vars: { days } } : UNKNOWN,
      sub: { key: `${K}.retention-summary` },
      ...(days == null && o.retentionPending ? { pending: true } : {}),
    }),
  ];

  const items = u.items;
  const detail: StorageRow[] = [
    sizeRow('db', `${K}.item.db`, items.db, o.fmtSize),
    sizeRow('wal', `${K}.item.wal`, items.wal, o.fmtSize),
    sizeRow('graph', `${K}.item.graph`, items.graph, o.fmtSize),
    sizeRow('archive', `${K}.item.archive`, items.archive, o.fmtSize),
    sizeRow('logs', `${K}.item.logs`, items.logs, o.fmtSize),
    u.daily_growth_bytes == null
      ? row('daily-growth', `${K}.daily-growth`, { valueKey: { key: `${K}.growth-pending` } })
      : row('daily-growth', `${K}.daily-growth`, { valueKey: { key: `${K}.growth-value`, vars: { size: o.fmtSize(u.daily_growth_bytes) } } }),
  ];
  return { main, detail };
}

const EMPTY_USAGE: StorageUsage = {
  total_bytes: 0,
  items: { db: null, wal: null, graph: null, archive: null, logs: null },
  saved_bytes: null,
  disk_free_bytes: null,
  daily_growth_bytes: null,
  last_cleanup: null,
};

/** 응답 전의 줄 — 실제와 같은 이름·순서로 두고 값만 비운다. 값이 와도 줄이 움직이지 않는다. */
export function pendingStorageRows(): { main: StorageRow[]; detail: StorageRow[] } {
  const { main, detail } = storageRows(EMPTY_USAGE, { diskLevel: 'ok', retentionDays: null, fmtSize: () => '', fmtTime: () => '' });
  const wait = (r: StorageRow): StorageRow => ({ ...r, value: null, valueKey: null, sub: r.id === 'retention' ? r.sub : null, pending: true });
  return { main: main.map(wait), detail: detail.map(wait) };
}
