/**
 * features/settings/storage-logic.ts — 설정 '저장 공간' 묶음(4.17 F30)의 줄 만들기(순수 함수).
 *
 * 데이터: GET /api/settings/storage(server runtime/storage-usage.ts collectStorageUsage).
 * 시안: 허브 .claude/docs/design/spyglass-layout/prototype.js settings() '저장 공간' 패널.
 *   본 줄 — 사용 · 압축 절약 · 디스크 여유 · 마지막 정리(시각 + 지운 세션 n개) · 보관(원본 n일, 일별 요약 365일)
 *   [자세히] — 항목별 크기 5개 + 하루 증가
 * 화면 문구 규칙: 한 줄 한 정보 — 값과 보조 문구를 칸으로 나누고 줄표·가운데점으로 잇지 않는다.
 * 빈 상태: 잴 수 없는 값(null) → "확인할 수 없음", 하루 증가 null(표본 7일 전) → "7일 뒤 표시", 정리 기록 없음 → "아직 정리 전".
 * 일별 요약 365일은 서버 설계 고정값이라 문구에 둔다(원본 보관 일수만 서버 값 — 사용자 설정이 아니다, E3).
 */
import type { StatusLevel } from '../../lib/status-api';

const K = 'ui:settings-view.sheet.storage';

/** GET /api/settings/storage 응답 data — server runtime/storage-usage.ts StorageUsage 1:1. */
export interface StorageUsage {
  total_bytes: number;
  items: { db: number | null; wal: number | null; graph: number | null; archive: number | null; logs: number | null };
  saved_bytes: number | null;
  disk_free_bytes: number | null;
  daily_growth_bytes: number | null;
  last_cleanup: { at: number; deleted_sessions: number; freed_bytes: number | null; retention_days: number } | null;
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
  tone: 'good' | 'warn' | 'error' | null;
  /** 위 줄에 딸린 보조 줄(들여 쓰고 작게) — 압축으로 아낀 공간은 1차 숫자(사용)의 보조다. */
  secondary?: boolean;
  /** 이름 칸 툴팁 문구 키. */
  tipKey?: string;
}

export interface StorageRowOptions {
  /** 상태 API disk 판정 level — 디스크 여유 색. 모르면 'ok'. */
  diskLevel: StatusLevel;
  /** 진단(/api/settings/diag retention.days) 보관 일수 — 정리 기록이 없을 때 쓴다. 모르면 null. */
  retentionDays: number | null;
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

export function storageRows(u: StorageUsage, o: StorageRowOptions): { main: StorageRow[]; detail: StorageRow[] } {
  const diskTone = o.diskLevel === 'ok' ? null : o.diskLevel;
  const cleanup = u.last_cleanup;
  const days = cleanup?.retention_days ?? o.retentionDays;

  const main: StorageRow[] = [
    row('used', `${K}.used`, { value: o.fmtSize(u.total_bytes) }),
    // 압축으로 아낀 공간 — 사용 아래 보조 줄(기획 결정: 1차 숫자는 사용). 같은 내용 한 번만 저장(CAS)으로 줄인 크기.
    { ...sizeRow('saved', `${K}.saved`, u.saved_bytes, o.fmtSize, 'good'), secondary: true, tipKey: 'ui:help.glossary.compression-saved.desc' },
    sizeRow('disk-free', `${K}.disk-free`, u.disk_free_bytes, o.fmtSize, diskTone),
    cleanup
      ? row('last-cleanup', `${K}.last-cleanup`, {
          value: o.fmtTime(cleanup.at),
          sub: { key: `${K}.cleaned-sessions`, vars: { count: cleanup.deleted_sessions } },
        })
      : row('last-cleanup', `${K}.last-cleanup`, { valueKey: { key: `${K}.not-cleaned` } }),
    row('retention', `${K}.retention`, {
      valueKey: days != null ? { key: `${K}.retention-raw`, vars: { days } } : UNKNOWN,
      sub: { key: `${K}.retention-summary` },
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
