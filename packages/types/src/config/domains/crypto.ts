/**
 * config/domains/crypto — 본문 at-rest 암호화 설정(`spyglass.crypto.*`).
 *
 * 책임: 이 도메인의 키·기본값·타입·설명·옛 환경변수 이름만 선언한다. 키 값은 secret(describeSettings 가 가림).
 * 의존성: ../schema.
 * 호출 흐름: registry.ts → loader.ts → settings.ts 호환층 → storage 암호화 모듈.
 */

import { defineConfigDomain } from '../schema';

export const cryptoConfig = defineConfigDomain({
  prefix: 'crypto',
  title: '암호화',
  properties: {
    encryption: { featured: true, legacyEnv: 'SPYGLASS_ENCRYPTION', type: 'flag', description: 'on 이면 본문 at-rest 암호화(AES-256-GCM)' },
    key: { legacyEnv: 'SPYGLASS_ENCRYPTION_KEY', type: 'string', secret: true, description: '암호화 키(base64 32B). 없으면 키 파일' },
  },
});
