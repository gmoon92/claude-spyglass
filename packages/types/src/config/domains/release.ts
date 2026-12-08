/**
 * config/domains/release — 설치 형태·버전 표기 설정(`spyglass.release.*`). 자동 업데이트 경로 결정에 쓴다.
 *
 * 책임: 이 도메인의 키·기본값·타입·설명·옛 환경변수 이름만 선언한다.
 * 의존성: ../schema.
 * 호출 흐름: registry.ts → loader.ts → settings.ts 호환층 → server 업데이트 확인·데스크톱 번들.
 */

import { defineConfigDomain } from '../schema';

export const releaseConfig = defineConfigDomain({
  prefix: 'release',
  title: '배포·업데이트',
  properties: {
    'update-channel': { legacyEnv: 'SPYGLASS_UPDATE_CHANNEL', type: 'string', description: '설치 형태(git|tarball|desktop) — 자동 업데이트 경로 결정' },
    'app-version': { legacyEnv: 'SPYGLASS_APP_VERSION', type: 'string', description: '앱 버전 표기 덮어쓰기(데스크톱 번들용)' },
    'update-check-interval-minutes': {
      legacyEnv: 'SPYGLASS_RELEASE_UPDATE_CHECK_INTERVAL_MINUTES',
      type: 'int',
      default: '60',
      description: '새 버전(GitHub 태그)을 확인하는 주기(분)',
    },
  },
});
