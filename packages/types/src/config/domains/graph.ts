/**
 * config/domains/graph — 그래프 DB(LadybugDB) 설정(`spyglass.graph.*`).
 *
 * 책임: 이 도메인의 키·기본값·타입·설명만 선언한다. 해석은 loader.ts 가 한다.
 *   새로 생긴 키라 옛 환경변수 이름이 없다 — legacyEnv 에 새 이름을 그대로 적는다(템플릿이 "예전 이름" 을 생략).
 *
 * 그래프 모드(off/shadow/primary)는 v4.3.x 에서 없앴다(그래프는 항상 켜짐) — 여기에 다시 두지 않는다.
 *   `~/.spyglass/config/server-config.json` 에는 지금 영속 필드가 없다(storage-graph runtime/config-file.ts).
 *
 * 의존성: ../schema.
 * 호출 흐름: registry.ts → loader.ts → app-config.ts(config.graph.*) → server settings/graph-db-installer.ts.
 */

import { defineConfigDomain } from '../schema';

export const graphConfig = defineConfigDomain({
  prefix: 'graph',
  title: '그래프 DB',
  properties: {
    'install-timeout-seconds': {
      legacyEnv: 'SPYGLASS_GRAPH_INSTALL_TIMEOUT_SECONDS',
      type: 'int',
      default: '180',
      description: '설정 화면에서 그래프 엔진(LadybugDB)을 설치할 때 기다리는 최대 시간(초). 느린 네트워크면 늘린다',
    },
  },
});
