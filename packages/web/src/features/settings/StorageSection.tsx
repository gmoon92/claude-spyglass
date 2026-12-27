/**
 * features/settings/StorageSection.tsx — 설정 한 장의 '저장 공간' 묶음(4.17 F30). 줄 만들기는 storage-logic.ts.
 *
 * 화면: 본 줄(사용·압축 절약·디스크 여유·마지막 정리·보관) + [자세히] 펼침(항목별 크기·하루 증가).
 *   한 줄은 이름 · 값 · 보조 문구 세 칸이다(가운데점·줄표로 잇지 않는다 — 시안 v4 문구 규칙).
 * 데이터는 SettingsSheet 가 따로 읽는다(GET /api/settings/storage — 크기를 재느라 느릴 수 있어 다른 줄을 막지 않게).
 * [오래된 기록 정리…](5.1 B1)는 [자세히] 안 맨 아래 — 누르면 SettingsSheet 가 CleanupDialog 를 연다. 정리 중이면 "정리 중" 단추로 바뀌고
 * 누르면 창 대신 알림 한 줄(시안 prototype.js settings() — 창을 닫아도 정리는 계속되고 마지막 정리 줄이 단계를 보인다).
 */
import type { ReactElement, ReactNode } from 'react';
import { Chevron } from '../../components/design-system/icons/Chevron';
import { ShellIcon } from '../../app/shell/ShellIcon';
import { SkeletonText } from '../../components/Skeleton';
import { pendingStorageRows, type StorageRow, type TextRef } from './storage-logic';

const K = 'ui:settings-view.sheet.storage';

type T = (key: string, vars?: Record<string, unknown>) => string;

export interface StorageSectionProps {
  t: T;
  /** 줄 — 응답이 오기 전이면 null. */
  rows: { main: StorageRow[]; detail: StorageRow[] } | null;
  loading: boolean;
  /** 읽지 못함 — "저장 공간을 확인할 수 없습니다" 한 줄(빈 표처럼 보이지 않게). */
  failed: boolean;
  /** 오래된 기록 정리가 도는 중 — 단추가 "정리 중" 으로 바뀐다. */
  cleanupRunning?: boolean;
  /** [오래된 기록 정리…] — 없으면 단추를 두지 않는다(옛 서버). */
  onCleanup?: () => void;
  /** 카드 머리 오른쪽 — 언제 값인지·다시 읽지 못함. */
  note?: ReactNode;
  /** 정리 결과·안내 한 줄(정리 끝·정리 중·진단 복사). */
  notice?: string | null;
}

const text = (t: T, ref: TextRef | null): string => (ref ? t(ref.key, ref.vars) : '');

function Rows({ t, rows }: { t: T; rows: StorageRow[] }): ReactElement {
  return (
    <dl className="storage-kv">
      {rows.map((r) => (
        <div className={`storage-kv-row${r.secondary ? ' storage-kv-row--secondary' : ''}`} key={r.id} data-storage-row={r.id} {...(r.pending ? { 'data-skeleton-row': '' } : {})}>
          <dt className="storage-kv-label" data-tip={r.tipKey ? t(r.tipKey) : undefined}>{t(r.labelKey)}</dt>
          {/* 글자 값(아직 정리 전·확인할 수 없음)은 본문 글꼴 — 고정폭이면 한글 글자 사이가 벌어진다(5.1 C9). */}
          <dd className={`storage-kv-value${r.value == null && !r.pending ? ' storage-kv-value--text' : ''}${r.tone ? ` storage-kv-value--${r.tone}` : ''}`}>{r.pending ? <SkeletonText width={64} /> : r.value ?? text(t, r.valueKey)}</dd>
          <dd className="storage-kv-sub">{text(t, r.sub)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function StorageSection({ t, rows: ready, loading, failed, cleanupRunning = false, onCleanup, note, notice = null }: StorageSectionProps): ReactElement {
  // 응답 전에도 같은 줄을 그리고 값만 비운다 — 값이 와도 줄이 그대로다.
  const rows = ready ?? (loading ? pendingStorageRows() : null);
  return (
    <section className="settings-sheet-section settings-card" id="storage" aria-labelledby="sheet-storage-title" data-storage-section>
      <h3 className="settings-section-title" id="sheet-storage-title">{t(`${K}.title`)}</h3>
      {ready ? note : null}
      {!ready && loading ? <span className="sr-only" role="status">{t(`${K}.loading`)}</span> : null}
      {rows ? (
        <>
          <Rows t={t} rows={rows.main} />
          {notice ? <p className="storage-note" role="status" data-cleanup-notice>{notice}</p> : null}
          <details className="settings-details storage-details">
            <summary><Chevron className="ds-chevron settings-details-chevron" size={10} />{t(`${K}.details`)}</summary>
            <Rows t={t} rows={rows.detail} />
            {onCleanup ? (
              <p className="storage-actions">
                <button type="button" className="control quiet" data-cleanup-open={cleanupRunning ? 'running' : 'idle'} onClick={onCleanup}>
                  <ShellIcon name={cleanupRunning ? 'clock' : 'folder'} />
                  <span>{t(cleanupRunning ? `${K}.cleanup.running-button` : `${K}.cleanup.open`)}</span>
                </button>
              </p>
            ) : null}
          </details>
        </>
      ) : failed ? (
        <p className="storage-note" role="status">{t(`${K}.failed`)}</p>
      ) : null}
    </section>
  );
}
