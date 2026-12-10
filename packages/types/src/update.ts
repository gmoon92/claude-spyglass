/**
 * update.ts — 업데이트 흐름 계약: `GET /api/version` 응답의 `update` 묶음.
 *
 * 왜 하나로 모으나: 설치 방식(git·brew·데스크톱 앱)마다 화면이 "v 사용 가능"·"brew upgrade"·"설치됨 · 재시작 필요" 처럼
 *   제각각이었다. 서버가 한 곳(packages/server/src/update/decide.ts)에서 판정해 웹·데스크톱이 같은 말을 하게 한다.
 *   기획: 허브 `.claude/docs/spyglass/ux-clarity/update-flow-plan.md` 3·5·8절.
 *
 * 화면 규칙(요약):
 *   - state 'available' = 지금 누르면 끝까지 갈 수 있는 새 버전이 있다 → 배지 "업데이트 있음 · {version}".
 *     이미 설치가 끝나 다시 시작만 남은 경우(pending)도 똑같이 'available' — "설치됨 · 재시작 필요" 같은 말을 쓰지 않는다.
 *   - 'none' 은 아무것도 보이지 않는다. blocked(tap 미반영 등)가 있어도 'none' 이다 — 설치할 수 없는 릴리스는 보이지 않는다.
 *   - 확인 실패(checkStatus 'failed')는 업데이트 상태가 아니다 — 이 묶음에 넣지 않는다(설정 버전 줄의 보조 문구).
 *   - "물어본 버전"·"본 버전"(완료 띠) 기록은 이 묶음이 아니라 `/api/update/prompt`(routes/update-prompt.ts)가 맡는다.
 *   - 데스크톱 앱 안에서는 앱 다리(window.electronAPI.update.getState) 값이 이 묶음보다 우선한다 — 같은 UpdateInfo 모양.
 *   - POST /api/update 가 진행 중일 때 다시 부르면 202 + `{ data: { update } }`(state 'installing') — 오류가 아니다.
 *
 * 하위 호환: 기존 필드(currentVersion·runningVersion·restartRequired·updateChannel …)는 그대로 둔다.
 *   데스크톱 server-version.js 가 currentVersion·updateChannel 을 읽는다.
 */

/** 화면이 보일 상태. */
export type UpdateState =
  /** 할 일 없음(최신·확인 전·설치할 수 없는 릴리스). */
  | 'none'
  /** 새 버전이 있고 지금 누르면 끝까지 갈 수 있다(이미 설치돼 다시 시작만 남은 경우 포함). */
  | 'available'
  /** [지금 업데이트] 진행 중 — step 으로 단계를 보인다. 다른 탭·앱에서 시작했어도 같다. */
  | 'installing'
  /** 마지막 시도가 실패했다 — 지금 버전은 그대로 쓸 수 있다. 다시 시도하면 'installing'. */
  | 'failed';

/**
 * [지금 업데이트] 가 하는 일 — 화면은 이것으로 버튼·안내를 고른다.
 *   install-restart : 서버가 내려받기·설치·다시 시작을 모두 한다(POST /api/update). git·brew 채널.
 *   restart         : 설치는 끝났다 — 다시 시작만(POST /api/update 가 판단). pending 참고.
 *   app             : 데스크톱 앱이 한다(서버 채널 packaged). 앱 안이면 다리 apply(), 브라우저면 command 를 복사하게.
 *   download        : 자동 설치를 할 수 없다(DMG 직접 설치) — downloadUrl 을 연다. 데스크톱 다리가 준다(서버는 만들지 않음).
 *   command         : 서버가 스스로 할 수 없다 — command 를 복사해 터미널에서.
 */
export type UpdateAction = 'install-restart' | 'restart' | 'app' | 'download' | 'command';

/** 진행 단계 — 이미 설치된 경우(restart)는 'restart' 만 지난다. */
export type UpdatePhase = 'download' | 'install' | 'restart';

/** 실패 이유 — 화면 문구 키를 고른다. */
export type UpdateFailReason =
  /** git: 저장소에 로컬 변경이 있어 pull 하지 않았다. */
  | 'local-changes'
  /** git pull 실패. */
  | 'pull-failed'
  /** bun install 실패(git) — 옛 버전으로 계속 돈다. */
  | 'install-failed'
  /** brew upgrade 실패(권한·네트워크 등) — 옛 버전으로 계속 돈다. */
  | 'brew-failed'
  /** 다시 시작을 시작했는데 90초 안에 새 버전이 뜨지 않았다. */
  | 'restart-timeout'
  | 'other';

/** 새 버전이 있지만 지금은 할 수 없는 이유 — 이때 state 는 'none'(화면에 안 보임). 진단용. */
export type UpdateBlockedReason =
  /** brew tap 이 아직 그 버전을 모른다(릴리스 직후). 다음 확인 때 다시 본다. */
  | 'tap-not-ready';

/** 이미 설치가 끝나 다시 시작만 남은 까닭 — 확인 창 본문 한 줄을 고른다. */
export type UpdatePending =
  /** 새 버전이 디스크에 있다(git pull·터미널 brew upgrade 뒤, 또는 self-restart 실패). */
  | 'installed'
  /** 비정상 부팅으로 데이터 정리(마이그레이션)가 밀렸다 — "데이터 정리를 마치려면 다시 시작합니다". */
  | 'migration';

export interface UpdateInfo {
  state: UpdateState;
  /** 업데이트하면 실행될 버전, 태그 모양('v4.16.2'). state 'none' 이면 null. */
  version: string | null;
  /** 지금 실행 중인 버전, 태그 모양('v4.16.1'). 확인 창 "지금 v4.16.1 → v4.16.2", 실패 문구 "지금 버전(v4.16.1)". */
  current: string;
  /** [지금 업데이트] 가 하는 일. state 'none' 이면 null. */
  action: UpdateAction | null;
  /** 터미널에서 같은 일을 하는 한 줄 명령 — action 'command'·'app'(브라우저)·실패 [명령 복사] 에 쓴다. 없으면 null. */
  command: string | null;
  /** action 'download' 일 때 열 페이지. 아니면 null. */
  downloadUrl: string | null;
  /** 다시 시작만 남았으면 그 까닭. 내려받기부터 해야 하면 null. */
  pending: UpdatePending | null;
  /** 새 버전이 있지만 할 수 없는 이유(state 는 'none'). 없으면 null. */
  blocked: UpdateBlockedReason | null;
  /** spyglass 프록시를 거쳐 요청 중인 Claude 세션 수 — 확인 창 주의 띠(0 이면 띠 없음). */
  activeSessions: number;
  /** state 'installing' 의 지금 단계. 아니면 null. */
  phase: UpdatePhase | null;
  /** state 'failed' 의 이유와 출력 끝(최대 40줄, "자세히"). 아니면 null. */
  failure: { reason: UpdateFailReason; log: string[] } | null;
  /**
   * 방금 끝난 업데이트 — 다시 시작 뒤 첫 화면에 "v4.16.2 로 업데이트했습니다" 띠를 한 번 보이는 근거.
   * 완료 후 24시간 동안 남는다. 띠를 닫았는지(본 버전)는 /api/update/prompt 가 기록한다.
   */
  done: { from: string; to: string; at: number } | null;
  /** 바뀐 점 링크 — version 의 GitHub 릴리스 페이지. version 이 없으면 null. */
  releaseUrl: string | null;
}
