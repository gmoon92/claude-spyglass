/**
 * runtime/install-layout.ts — 이 서버가 어떤 설치 형태로 돌고 있는지, 그에 따른 경로를 정하는 단일 출처.
 *
 * 설치 형태(업데이트 채널)와 경로:
 *   | 채널     | 누가 띄우나                     | 소스·훅 위치                                          | 업데이트            |
 *   |----------|----------------------------------|-------------------------------------------------------|---------------------|
 *   | git      | 저장소 클론(bun run dev/start)   | sourceRoot() — 서버 코드 위치 기준 저장소 루트          | POST /api/update(git pull) |
 *   | brew     | Formula wrapper·brew services    | SPYGLASS_HOOKS_ROOT=opt_share/spyglass/hooks(Formula) | brew upgrade        |
 *   | packaged | 데스크톱 앱(server-process.js)   | SPYGLASS_HOOKS_ROOT=Resources/app/hooks               | 앱 자동 업데이트     |
 *   brew·packaged 의 SPYGLASS_UPDATE_CHANNEL·SPYGLASS_HOOKS_ROOT 는 패키징이 주입하는 내부 값이다(사용자 설정 키 아님).
 *
 * 왜 cwd 가 아닌가: 예전엔 git 판 위치를 process.cwd() 로 정했다. 데스크톱 dev 는 서버를 cwd 없이 띄우고, 사용자는 다른 폴더에서
 *   `bun run <repo>/packages/server/src/index.ts start` 를 실행할 수 있다 — 그러면 훅 경로(settings.json SPYGLASS_DIR)와
 *   git pull 대상이 엉뚱한 폴더가 됐다. brew 서비스의 cwd 는 HOMEBREW_PREFIX(Homebrew 자체 git 저장소)다.
 *
 * 호출: settings/claude-hooks(훅 경로), routes/version(채널·업데이트·shallow), runtime/boot-prereqs(부팅 보강 여부),
 *   settings/graph-db-installer(그래프 DB 설치 위치), status/collect(상태 한 줄).
 */

import { fileURLToPath } from 'node:url';
import { config } from '@spyglass/types';

export type UpdateChannel = 'git' | 'brew' | 'packaged';

/** 주입값 → 채널. brew·packaged 외에는(없음·옛 값 포함) git. */
export function normalizeChannel(v: string | undefined | null): UpdateChannel {
  return v === 'brew' || v === 'packaged' ? v : 'git';
}

/** 현재 채널 — release.update-channel(SPYGLASS_UPDATE_CHANNEL, Formula·데스크톱이 주입). */
export function resolveUpdateChannel(): UpdateChannel {
  return normalizeChannel(config.release.updateChannel);
}

/**
 * git 판 저장소 루트 — 이 파일 위치(runtime → src → server → packages → root) 기준이라 cwd 와 무관하다.
 * brew·packaged 의 단일 실행 파일에서는 가상 경로(/$bunfs/...)라 의미가 없다 — git 채널에서만 쓴다.
 */
export function sourceRoot(): string {
  return fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\/$/, '');
}
