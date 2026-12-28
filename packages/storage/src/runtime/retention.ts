import { config, configDefaults, configRaw } from '@spyglass/types';
/**
 * retention.ts — 데이터 보존 기간 단일 SSoT.
 *
 * 책임:
 *   SQLite RDB 와 그래프 DB(LadybugDB) 가 *동일한 cutoff* 로 데이터를 정리하도록 retention
 *   일수를 한 곳에서 결정한다. RDB 측 `maintenance.ts` 와 graph 측 `deleteOldGraphData`
 *   는 본 모듈의 `getRetentionCutoffTs()` 를 호출하므로, retention 기간 변경 시 본 파일만
 *   수정하면 양쪽이 자동으로 같이 움직인다.
 *
 * 값: application.yml `spyglass.storage.retention-days`(환경변수 SPYGLASS_STORAGE_RETENTION_DAYS 로 덮음).
 *   기본값 숫자는 types config/domains 에만 적고, 여기 DEFAULT_* 는 그 값을 그대로 노출한다.
 *
 *   설정값이 0 이하 / non-numeric 이면 default 폴백 — 잘못된 값으로 인한 *전체 데이터 즉시
 *   삭제* 사고 방지.
 *
 * @see packages/server/src/runtime/maintenance.ts — 일별 스케줄러 호출자
 * @see packages/storage-graph/src/queries/retention.ts — 그래프 cutoff 적용 SoT
 */

/** 기본 보존 기간(30일) — spyglass.storage.retention-days 의 선언 기본값. */
export const DEFAULT_RETENTION_DAYS: number = configDefaults.storage.retentionDays;

/**
 * env 변수에서 retention 일수를 읽어 반환. 잘못된 값(음수/0/non-numeric) 은 default 폴백.
 *
 *   - 음수: 미래 cutoff → 전체 데이터 즉시 삭제 위험 → 폴백.
 *   - 0: 모든 데이터 즉시 삭제 위험 → 폴백.
 *   - 비숫자: parseInt 가 NaN → 폴백.
 */
export function getRetentionDays(): number {
  const raw = config.storage.retentionDays;
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_RETENTION_DAYS;
}

/**
 * 현재 시각 기준 retention cutoff 타임스탬프(ms) 반환.
 *
 *   `now - retentionDays * 24h` 이전의 데이터가 삭제 대상.
 *   `now` 인자는 단위 테스트에서 결정론적 cutoff 검증용 — 운영 코드는 기본값(Date.now()) 사용.
 */
export function getRetentionCutoffTs(now: number = Date.now()): number {
  return now - getRetentionDays() * 24 * 60 * 60 * 1000;
}

// =============================================================================
// Archive/ELK 경계 (roadmap Phase 5-7, ADR storage-evolution-adr-archive.md A2)
// =============================================================================

/**
 * Warm Archive 경계 일수. **기본 7일**(설정 SSoT `SPYGLASS_ARCHIVE_DAYS`, 2026-12-07 결정).
 *
 * 보존 30일 + Archive 7일 = 최근 7일만 DB(Hot), 7~30일은 날짜별 압축 Archive 파일(Warm).
 * 처음엔 "프로덕션 실측 후 켠다"로 꺼 뒀지만 켤 조건을 추적하는 장치가 없어 한 번도 켜지지 않았다 —
 * 옵션 게이트 대신 기본 동작으로 두고, 안전은 이주 회귀 테스트(archive-*-merge.test.ts)가 지킨다.
 * 유효 조건: 정수 && `0 < N < retentionDays`(retention 이내여야 Warm 구간이 성립).
 * 0·음수·non-numeric·retention 이상이면 null → 이주 안 함(읽기 병합은 항상 동작).
 *
 * @returns 경계 일수 또는 null(비활성)
 */
export function getArchiveDays(): number | null {
  // 기본 7일(설정 SSoT) — 0 이하·비정수·보존 일수 이상이면 끔.
  // 빈 값·비정수도 "끔" 이어야 하므로(SPYGLASS_ARCHIVE_DAYS= 로 끈다) 변환 전 문자열을 본다.
  const raw = parseInt(configRaw.storage.archiveDays ?? '', 10);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return raw < getRetentionDays() ? raw : null;
}

/**
 * Archive 경계 타임스탬프(ms). 이 시각 이전(&& retention 이후 생존) 데이터가 이주 후보.
 * 비활성이면 null. `now` 인자는 테스트 결정론용.
 *
 * ⚠️ UTC 일 경계 floor(파일=하루, hour 버킷 무분할 불변식)는 이주 로직(단계2)이 적용한다 —
 *    여기서는 raw 경계만 반환.
 */
export function getArchiveCutoffTs(now: number = Date.now()): number | null {
  const days = getArchiveDays();
  return days == null ? null : now - days * 24 * 60 * 60 * 1000;
}

/**
 * 파일 로그 버킷(`~/.spyglass/logs/{hook-raw,server,collect}/YYYY-MM-DD.*`) 보존 기간 기본값.
 *
 *   이들 로그는 모두 write-only 디버그 안전망(replay/적재 코드 없음, DB 소스 아님)이며
 *   DIAG 활성 시에만 기록된다. 영구 자산이 아니므로 RDB(30일)보다 짧게 잡아 디스크 비대화를 막는다.
 *   server·collect 운영 로그도 raw 원장과 동일 정책을 공유한다(maintenance prune SSoT).
 */
export const DEFAULT_RAW_LOG_RETENTION_DAYS: number = configDefaults.logging.rawLogRetentionDays;

/**
 * 파일 로그 버킷 보존 일수. `SPYGLASS_RAW_LOG_RETENTION_DAYS` 오버라이드 — 이 env 하나가
 * hook-raw·server·collect 버킷 전체를 제어한다. 잘못된 값(0/음수/non-numeric)은 default 폴백.
 */
export function getRawLogRetentionDays(): number {
  const raw = config.logging.rawLogRetentionDays;
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_RAW_LOG_RETENTION_DAYS;
}

/**
 * raw 원장 버킷 cutoff 타임스탬프(ms). 이 시각 이전에 끝난 버킷이 삭제 대상.
 */
export function getRawLogRetentionCutoffTs(now: number = Date.now()): number {
  return now - getRawLogRetentionDays() * 24 * 60 * 60 * 1000;
}

/**
 * 허브 요약 테이블(usage_by_session_hour 등) 보존 기간 기본값 — 원본(30일)과 별개.
 *
 *   요약은 세션·시간 단위로 접힌 작은 행이라 길게 둬도 부담이 적고, 30일 넘는 추이(주간·월간
 *   업무일지)를 남기는 것이 존재 이유다. `SPYGLASS_SUMMARY_RETENTION_DAYS` 로 덮어쓴다.
 */
export const DEFAULT_SUMMARY_RETENTION_DAYS: number = configDefaults.storage.summaryRetentionDays;

/** 요약 테이블 보존 일수. 잘못된 값(0/음수/non-numeric)은 default 폴백. */
export function getSummaryRetentionDays(): number {
  const raw = config.storage.summaryRetentionDays;
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_SUMMARY_RETENTION_DAYS;
}
