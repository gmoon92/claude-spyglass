/**
 * config/domains/hook — Claude Code 수집 훅 설정(`spyglass.hook.*`).
 *
 * 책임: 이 도메인의 키·기본값·타입·설명·옛 환경변수 이름만 선언한다.
 *   수집 훅(hooks/spyglass-collect.sh)은 셸이라 아직 옛 환경변수·spyglass.properties 를 읽는다 — 이전은 다음 작업.
 * 의존성: ../schema.
 * 호출 흐름: registry.ts → loader.ts → settings.ts 호환층 → server hook 설치·collect 스크립트 기본값 검사.
 */

import { defineConfigDomain } from '../schema';

export const hookConfig = defineConfigDomain({
  prefix: 'hook',
  title: '수집 훅',
  properties: {
    'env-keys': { legacyEnv: 'SPYGLASS_HUB_ENV_KEYS', type: 'list', description: '수집 훅이 서버로 넘길 환경변수 허용 목록(쉼표 구분)' },
    timeout: { legacyEnv: 'SPYGLASS_TIMEOUT', type: 'int', default: '6', description: '수집 훅의 서버 요청 타임아웃(초). 서버가 쓰기 잠금을 기다리는 5초보다 길게 둔다' },
  },
});
