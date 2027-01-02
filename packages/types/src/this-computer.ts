/**
 * this-computer.ts — 패널 「이 컴퓨터」(T23)가 읽는 값의 모양.
 *   GET /api/this-computer              → ThisComputer
 *   GET /api/this-computer/pid?id=<대화> → { pid: number | null } 그 대화를 여는 Claude Code 의 프로세스 번호. 모르면 null
 *
 * 묻는 때에만 잰다. 지나온 값은 서버의 메모리에만 있고, 묻는 화면이 없으면 늘지 않는다.
 * 시각은 ms, 메모리는 byte, 쓴 몫은 이 컴퓨터의 모든 코어를 100 으로 본 값이다.
 * 메모리는 프로세스마다의 값을 더한 것이라 함께 쓰는 만큼 겹쳐 세어진다 — 화면은 「약」을 붙인다.
 * 재지 못한 값은 null 이고 0 이 아니다. 가리기를 켜면 화면이 숨길 글: name, project, doing.
 *
 * longResting 은 「다듬기」의 오래 대기하는 대화다. 웹은 이 꾸러미에서 값을 가져오지 못해 computer-rows.ts 에 같은 것을 둔다. 같은지는 시험이 본다.
 *
 * 의존성: 타입뿐(웹 번들에도 들어간다).
 */
import type { ContextBasis } from './context';

/** working: 일하는 중, waiting: 내 답이나 허락을 기다림, idle: 쉬는 중 */
export type ComputerTalkState = 'working' | 'waiting' | 'idle';

/** 대화가 켠 것 가운데 같은 프로그램끼리 더한 것. */
export interface ComputerProgram {
  /** 실행 파일의 이름. 경로와 명령의 내용은 없다. */
  name: string;
  count: number;
  cpu: number;
  memory: number;
}

export interface ComputerTalk {
  sessionId: string;
  /** 대화 이름 — 내가 처음 한 말. 기록이 없으면 null. */
  name: string | null;
  project: string | null;
  projectAliasNo: number | null;
  /** 가리기를 켰을 때 이름 대신 보일 대화 번호. */
  aliasNo: number | null;
  state: ComputerTalkState | null;
  /** 이 상태가 시작된 때. 일하는 중이면 그 일을 시킨 때다. */
  since: number | null;
  /** 지금 다루는 파일이나 명령. 일하는 중일 때만. */
  doing: string | null;
  /** 담을 수 있는 길이 가운데 지금 쓴 몫(0~1). 잰 적이 없으면 null. */
  full: number | null;
  /** full 을 나눈 값. */
  basis: ContextBasis | null;
  /** 이 대화가 켠 것까지 더한 값. */
  cpu: number | null;
  memory: number | null;
  /** 많이 쓰는 것부터. Claude 자신도 들어 있다. */
  programs: ComputerProgram[];
  /** ThisComputer.hour 와 같은 차례의 상태. 그때 없던 대화면 null. */
  path: Array<ComputerTalkState | null>;
}

export interface ThisComputer {
  asOf: number;
  /** 이 컴퓨터의 메모리 전부. */
  memory: number;
  /** 모든 프로그램이 쓰는 몫. */
  all: number | null;
  /** Claude 의 대화가 쓰는 몫. 도는 대화가 없으면 0, 알 수 없으면 null. */
  claude: number | null;
  /** 지난 한 시간, 1분마다의 평균. 재지 않은 분은 줄이 없다 — 시각으로 자리를 잡는다. */
  hour: Array<{ at: number; all: number; claude: number | null }>;
  /** 일하는 것, 나를 기다리는 것, 쉬는 것 차례. 그 안에서 많이 쓰는 것부터. */
  talks: ComputerTalk[];
}

const LONG_REST_MS = 3 * 3_600_000;

/** 세 시간 넘게 쉬면서 메모리를 쥔 대화. */
export function longResting({ talks, asOf }: Pick<ThisComputer, 'talks' | 'asOf'>): { talks: ComputerTalk[]; memory: number } {
  const held = talks.filter((t) => t.state === 'idle' && t.memory !== null && t.since !== null && asOf - t.since >= LONG_REST_MS);
  return { talks: held, memory: held.reduce((sum, t) => sum + (t.memory ?? 0), 0) };
}
