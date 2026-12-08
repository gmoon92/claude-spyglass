/**
 * config/domains/tui — 터미널 UI 설정(`spyglass.tui.*`).
 *
 * 책임: 이 도메인의 키·기본값·타입·설명·옛 환경변수 이름만 선언한다.
 * 의존성: ../schema.
 * 호출 흐름: registry.ts → loader.ts → settings.ts 호환층 → packages/tui.
 */

import { defineConfigDomain } from '../schema';

export const tuiConfig = defineConfigDomain({
  prefix: 'tui',
  title: '터미널 UI',
  properties: {
    'api-url': { legacyEnv: 'SPYGLASS_API_URL', type: 'string', description: 'TUI 가 붙을 서버 주소. 없으면 http://127.0.0.1:<서버 포트>' },
    project: { legacyEnv: 'SPYGLASS_PROJECT', type: 'string', description: 'TUI 가 보여줄 프로젝트. 없으면 현재 폴더' },
    'all-projects': { legacyEnv: 'SPYGLASS_ALL_PROJECTS', type: 'flag', description: '1 이면 TUI 가 전체 프로젝트를 보여줌' },
    'no-motion': { legacyEnv: 'SPYGLASS_NO_MOTION', type: 'flag', description: '1 이면 TUI 애니메이션 끔' },
  },
});
