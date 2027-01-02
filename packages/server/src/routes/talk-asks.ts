/**
 * /api/talks/* 라우트 — 대화의 「자세히」. 답의 모양은 @spyglass/types talk-asks.ts.
 *
 *   - GET /api/talks/asks?id=          → 내가 한 부탁 모두, 새것부터
 *   - GET /api/talks/did?id=           → 부탁마다 한 일. 긴 대화를 처음 읽을 때 느려서 글과 나눴다
 *   - GET /api/talks/steps?id=&turn=   → 펼친 부탁의 단계. turn 은 턴이나 부탁의 id. 모르는 턴이면 404
 *   - GET /api/talks/turn?id=&turn=    → 차례 하나의 내 말, 한 일, 답, 쓴 양. turn 은 턴의 id. 모르는 턴이면 404
 *   - GET /api/talks/step?id=&step=&at= → 한 일 하나에 넣은 것과 받은 것. step 과 at 은 turn 이 준 단계의 id 와 시각. 모르는 단계면 404
 *   - GET /api/talks/tools?id=         → 도구마다 부른 횟수와 걸린 시간, 가장 오래 걸린 하나
 *   - GET /api/talks/tool-turns?id=&tool=&from=&to= → from 번째부터 to 번째까지의 차례 가운데 그 도구(TalkTool.key, 여럿 가능)를 쓴 것
 *   - GET /api/talks/subagents?id=     → 서브에이전트에게 맡긴 일마다의 쓴 양, 걸린 시간, 모델, 맡긴 요청
 *   - GET /api/talks/reads?id=         → 실린 규칙 파일과 불린 스킬
 *   - GET /api/talks/length?id=        → 대화 길이
 *   - GET /api/talks/raw?id=           → 마지막으로 보낸 글의 끝부분
 *
 * 의존성: domain/talk-asks.ts
 */
import { getTalkReads, getTalkStep, getTalkSubagents, getTalkTools, getTalkToolTurns } from '@spyglass/storage';
import { didOf, lengthOf, listAsks, rawOf, stepsOf, turnOf } from '../domain/talk-asks';
import { jsonResponse, type RouteHandler } from './_shared';

export const talkAsksRouter: RouteHandler = (_req, db, url, path, method) => {
  const what = /^\/api\/talks\/(asks|did|steps|step|turn|tools|tool-turns|subagents|reads|length|raw)$/.exec(path)?.[1];
  if (!what || method !== 'GET') return null;
  const id = url.searchParams.get('id');
  const turn = url.searchParams.get('turn');
  const needsTurn = what === 'steps' || what === 'turn';
  if (!id || (needsTurn && !turn)) return jsonResponse({ success: false, error: needsTurn ? 'id and turn are required' : 'id is required' }, 400);
  const step = url.searchParams.get('step');
  const at = Number(url.searchParams.get('at') || NaN);
  if (what === 'step' && (!step || !Number.isSafeInteger(at))) return jsonResponse({ success: false, error: 'id, step and at are required' }, 400);
  const [from, to] = [Number(url.searchParams.get('from') ?? 1), Number(url.searchParams.get('to') ?? NaN)];
  const tools = url.searchParams.getAll('tool');
  if (what === 'tool-turns' && (tools.length === 0 || !Number.isSafeInteger(from) || from < 1 || !Number.isSafeInteger(to))) return jsonResponse({ success: false, error: 'id, tool, from and to are required' }, 400);
  const answer = (data: object | null): Response =>
    data ? jsonResponse({ success: true, data }) : jsonResponse({ success: false, error: what === 'step' ? 'Step not found' : 'Turn not found' }, 404);
  switch (what) {
    case 'asks': return answer({ rows: listAsks(db, id).reverse() });
    case 'did': return answer({ did: didOf(db, id, Date.now()) });
    case 'steps': return answer(stepsOf(db, id, turn!, Date.now()));
    case 'turn': return answer(turnOf(db, id, turn!));
    case 'step': return answer(getTalkStep(db, id, step!, at));
    case 'tools': return answer(getTalkTools(db, id));
    case 'tool-turns': return answer(getTalkToolTurns(db, id, tools, from, to));
    case 'subagents': return answer(getTalkSubagents(db, id));
    case 'reads': return answer(getTalkReads(db, id));
    case 'length': return answer(lengthOf(db, id));
    default: return answer(rawOf(db, id));
  }
};
