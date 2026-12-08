/**
 * config/domains/storage — 저장소 보관·정리 설정(`spyglass.storage.*`). 보존 일수·Archive·VACUUM·디스크 여유.
 *
 * 책임: 이 도메인의 키·기본값·타입·설명·옛 환경변수 이름만 선언한다.
 * 의존성: ../schema.
 * 호출 흐름: registry.ts → loader.ts → settings.ts 호환층 → storage 패키지의 보존·정리 작업.
 */

import { defineConfigDomain } from '../schema';

export const storageConfig = defineConfigDomain({
  prefix: 'storage',
  title: '저장소',
  properties: {
    'retention-days': { featured: true, legacyEnv: 'SPYGLASS_RETENTION_DAYS', type: 'int', default: '30', description: '원본 보존 일수. 지나면 삭제' },
    'archive-days': { featured: true, legacyEnv: 'SPYGLASS_ARCHIVE_DAYS', type: 'int', default: '7', description: '이 일수가 지난 데이터는 DB 에서 압축 Archive 파일로 옮긴다(보존 일수보다 작아야 함). 0 이면 끔' },
    'summary-retention-days': { legacyEnv: 'SPYGLASS_SUMMARY_RETENTION_DAYS', type: 'int', default: '365', description: '허브 요약 테이블 보존 일수' },
    'vacuum-full-threshold-mb': { legacyEnv: 'SPYGLASS_VACUUM_FULL_THRESHOLD_MB', type: 'int', default: '256', description: 'auto_vacuum 이 FULL 인 DB 에서 full VACUUM 을 할 빈 공간 임계(MB)' },
    'disk-min-free-mb': { legacyEnv: 'SPYGLASS_DISK_MIN_FREE_MB', type: 'int', default: '200', description: '남은 디스크가 이보다 작으면 비필수 쓰기 중단(MB)' },
    'disk-warn-free-mb': { legacyEnv: 'SPYGLASS_DISK_WARN_FREE_MB', type: 'int', default: '1024', description: '남은 디스크 경고 기준(MB)' },
  },
});
