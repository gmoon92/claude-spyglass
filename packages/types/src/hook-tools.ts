/**
 * hook-tools.ts — 훅·도구별 시간과 토큰(L24). GET /api/hook-tools → HookToolsAnswer. 30일.
 *
 * 시각과 시간은 ms, 토큰은 모두 어림이다. 기록에 없는 값은 null 이고 0 으로 적지 않는다. 서버는 문장을 만들지 않는다.
 * 명령은 비밀번호와 키를 가려 보낸다. 이름 가리기를 켜면 화면이 숨길 글: HookRow.name, HookRow.command,
 *   HookRow.tools 의 mcp__서버__도구, ToolServer.name, ServerTool.name.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

/** 누르면 열 요청. */
export interface HookToolsAt { at: number; sessionId: string; turnId: string | null }

export interface ServerTool {
  /** 서버 이름을 뗀 도구 이름. */
  name: string;
  chars: number;
  /** 이 도구가 실린 요청에서의 크기. 영어가 아닌 글이 많아 어림할 수 없으면 null. */
  tokens: number | null;
  /** 실패한 호출도 센다. */
  uses: number;
  /** 마지막으로 끝까지 간 호출. 모두 실패했으면 null. */
  last: HookToolsAt | null;
}

export interface ToolServer {
  /** MCP 서버의 이름. 기본 도구는 null. */
  name: string | null;
  /** 요청마다 차지하는 몫 — 최근 7일 대화들의 평균이라 모두 더하면 tokens 다. 어림할 수 있는 도구가 하나도 없으면 null. */
  tokens: number | null;
  /** 어림할 수 없어 합계에서 뺀 설명의 글자 수. 없으면 0. */
  left_out: number;
  uses: number;
  /** 쓴 적이 없고 지켜본 지 30일이 안 됐으면 처음 본 때. 「30일」 대신 이때부터로 말한다. */
  since: number | null;
  /** 큰 것부터. */
  tools: ServerTool[];
}

export interface HookSlow extends HookToolsAt { ms: number; late: boolean }

/** 실행이 빠짐없이 기록된 훅에만 있다. */
export interface HookTimes {
  runs: number;
  median: number;
  /** 느린 5% 가 시작되는 값. */
  p95: number;
  /** 가장 큰 값. */
  top: number;
  total: number;
  /** 이 훅이 없으면 줄어드는 기다린 시간의 최대. */
  without: number;
  /** 그림의 점. 작은 것부터 고르게 고른 값이고 마지막은 top 이다. */
  dots: number[];
}

export interface HookRow {
  id: string;
  /** Claude Code 의 이름 그대로(PreToolUse …). */
  event: string;
  /** 줄에 적을 짧은 이름. 폴더를 뗀 명령이다. */
  name: string;
  command: string;
  /** 어느 도구의 앞뒤에서 기록됐나. 도구의 훅이 아니면 빈다. */
  tools: string[];
  late: number;
  /** null 이면 조용히 끝난 실행이 기록에 없는 훅이다. 시간 초과만 말한다. */
  times: HookTimes | null;
  /** 오래 걸린 것부터. times 가 null 이면 시간 초과만. */
  slow: HookSlow[];
}

export interface HookToolsAnswer {
  asOf: number;
  /** 지난 기록을 아직 모으는 중인가. 그동안은 값이 모자란다. 모으기는 이 주소를 처음 부른 때부터라 첫 답은 늘 true 다. */
  filling: boolean;
  /** 기록이 30일보다 짧으면 처음 기록의 때. */
  since: number | null;
  /** 한 요청에 실린 도구 설명(평균)과, 그 가운데 30일 동안 한 번도 쓰지 않은 서버의 몫. 볼 대화가 없으면 null. */
  tokens: number | null;
  unused: number;
  /** 평균을 낸 대화의 수. */
  talks: number;
  /** 쓰지 않은 것이 먼저, 그 안에서 큰 것부터. */
  servers: ToolServer[];
  /** 훅을 기다린 시간. 기록된 것만 더해 「적어도」다. */
  waited: number;
  /** 그림의 눈금이 담을 가장 큰 값. 그릴 훅이 없으면 0. */
  top: number;
  /** times 가 있는 것이 먼저(합계가 큰 것부터), 그다음 시간 초과가 많은 것부터. */
  hooks: HookRow[];
}
