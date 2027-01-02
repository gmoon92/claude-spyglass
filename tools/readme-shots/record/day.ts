/**
 * tools/readme-shots/record/day.ts — 지어낸 30일의 기록을 DB 에 바로 넣는다. shoot.ts 가 서버를 켜기 전에 부른다.
 *
 * 사용: bun day.ts <상태 폴더> <코드 폴더>
 *   SEED_LANG  ko(없으면 이것), en, ja, zh
 *   SEED_NOW   기록의 지금(밀리초). 없으면 부른 때
 *   SEED_WORK  대화가 일한 폴더를 만들 곳
 *   SEED_ASK   1 이면 대화 하나가 나를 기다린다
 *
 * 원본 표(대화, 요청, 프록시, 이벤트)만 넣는다. 시간 합계는 트리거가, 하루 합계와 「또」는 켠 서버가 채운다.
 * 시각은 SEED_NOW 에 맞춘다. 지난 24시간은 시계의 시각마다 한 번씩 오므로 자정을 막 넘겨도 차 있다.
 * 이름과 글은 day-words.ts. 같은 시각에 부르면 늘 같은 기록이다.
 */
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CODE_FILE, codeFiles, nextCode } from './day-code';
import { BEFORE, BRIEF, CODE, DAILY, DELETED, LANG, LAST_DAY, LOADED, PROJECTS, SAID, SKILLS, WALLS, YES, type Project } from './day-words';

const [state, code] = process.argv.slice(2);
if (!state || !code) throw new Error('사용: bun day.ts <상태 폴더> <코드 폴더>');
const dbPath = join(state, 'spyglass.db');
if (existsSync(dbPath)) throw new Error(`이미 있다: ${dbPath}`);

const HOME = join(state, 'home');
/** 대화가 일한 폴더. 파일이 정말 있어야 「지금은 없음」이 안 된다. /tmp 아래는 앱이 임시 파일로 보고 세지 않고, 집 폴더는 그림에 사람 이름이 찍힌다. */
const ROOT = process.env.SEED_WORK || (LANG === 'ko' ? '/private/var/tmp/sample/work' : `/private/var/tmp/sample-${LANG}/work`);

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NOW = Number(process.env.SEED_NOW) || Date.now();
const midnight = (ago: number): number => { const d = new Date(NOW); d.setHours(0, 0, 0, 0); return d.setDate(d.getDate() - ago); };
/** 평소 하루에 쓰는 양(비용 무게)과 오늘이 평소의 몇 배인가. */
const USUAL = 20e6, TODAY = 1.24; // 토막마다 조금씩 넘쳐 1.3 배쯤이 된다
const WINDOW = 1_000_000;

let seed = 20270102;
const rand = (): number => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const between = (a: number, b: number): number => a + (b - a) * rand();
const int = (a: number, b: number): number => Math.floor(between(a, b + 1));
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;

// ── 어느 대화가 언제 얼마나 ─────────────────────────────────────────

interface Slot { from: number; to: number; weight: number }
interface Talk { id: string; project: Project; name: string; slots: Slot[]; brief?: (typeof BRIEF)[number] }
const talks = new Map<string, Talk>();
const talkOf = (t: { id: string; project: string; name: string }): Talk =>
  talks.get(t.id) ?? talks.set(t.id, { id: `sample-${t.id}`, project: PROJECTS[t.project]!, name: t.name, slots: [] }).get(t.id)!;

const topHour = new Date(NOW).setMinutes(0, 0, 0);
const dayAgo = topHour - 23 * HOUR;

/** 시각마다 일하는 정도. 점심과 저녁에 쉰다. */
const SHAPE: Record<number, number> = { 0: 2, 8: 1, 9: 5, 10: 9, 11: 11, 12: 3, 13: 8, 14: 12, 15: 10, 16: 8, 17: 6, 18: 2, 20: 5, 21: 7, 22: 8, 23: 5 };
const HOURS = Object.keys(SHAPE).map(Number);

const past: Slot[] = [];
DAILY.slice(0, -1).forEach((times, i) => {
  const start = midnight(29 - i);
  const on = BEFORE.filter((t) => t.days.includes(i));
  const shares = on.map(() => between(0.5, 1.5));
  const all = shares.reduce((a, b) => a + b, 0);
  on.forEach((t, k) => {
    // 한 대화는 하루에 한두 번 몰아서 한다.
    const first = HOURS.indexOf(pick([9, 10, 11, 13, 14, 20]));
    const hours = Array.from({ length: int(3, 6) }, (_, n) => HOURS[(first + n) % HOURS.length]!).filter((h, n, a) => a.indexOf(h) === n);
    const sum = hours.reduce((n, h) => n + SHAPE[h]!, 0);
    for (const h of hours) {
      const from = start + h * HOUR;
      if (from >= dayAgo) continue;
      const slot = { from, to: from + 56 * MIN, weight: times * USUAL * (shares[k]! / all) * (SHAPE[h]! / sum) };
      past.push(slot);
      talkOf(t).slots.push(slot);
    }
  });
});

const today = LAST_DAY.flatMap((t) => {
  const sum = Object.values(t.at).reduce((a, b) => a + b, 0);
  return Object.entries(t.at).map(([h, w]) => {
    let from = new Date(NOW).setHours(Number(h), 0, 0, 0);
    if (from > topHour) from = new Date(from).setDate(new Date(from).getDate() - 1);
    const to = Math.min(from + 56 * MIN, NOW - 12 * MIN);
    return { talk: t, from, to, weight: TODAY * USUAL * t.share * (w / sum) * Math.max(0, (to - from) / (56 * MIN)) };
  });
}).filter((s) => s.weight > 0);

// 자정부터 지금까지가, 지난 두 주의 같은 시각까지 쓴 양의 가운뎃값보다 TODAY 배가 되게 맞춘다.
const untilNow = Array.from({ length: 14 }, (_, i) => past.filter((s) => s.from >= midnight(i + 1) && s.from < midnight(i + 1) + NOW - midnight(0)).reduce((n, s) => n + s.weight, 0))
  .filter((w) => w > 0).sort((a, b) => a - b);
const usualByNow = untilNow[Math.floor(untilNow.length / 2)] ?? 0;
const soFar = today.filter((s) => s.from >= midnight(0)).reduce((n, s) => n + s.weight, 0);
/** 지금 도는 둘과 기다리는 하나가 마지막 몇 분에 더 쓰는 양. */
const LIVE = USUAL * 0.012;
const fit = soFar > 0 && usualByNow > 0 ? Math.min(1.6, Math.max(0.6, (TODAY * usualByNow - 3 * LIVE) / soFar)) : 1;
for (const s of today) talkOf(s.talk).slots.push({ from: s.from, to: s.to, weight: s.weight * (s.from >= midnight(0) ? fit : 1) });

for (const b of BRIEF) {
  const from = b.ago === 0 ? NOW - b.at * MIN : midnight(b.ago) + b.at * HOUR;
  const talk = talkOf(b);
  talk.brief = b;
  talk.slots.push({ from, to: from + (b.tools + 1) * (b.asks ?? 1) * MIN, weight: 0 });
}

/** 지금 도는 둘과, 나를 기다리는 하나의 마지막 토막. */
const RUNNING = new Set(['sample-s2', 'sample-s4']);
const WAITING = 'sample-s3', ASKS = process.env.SEED_ASK === '1';
for (const id of ['s2', 's4', 's3']) {
  const to = id === 's3' ? NOW - 9 * MIN : NOW - 15_000;
  talks.get(id)!.slots.push({ from: to - (id === 's3' ? 8 : 11) * MIN, to, weight: LIVE });
}

// ── 줄 ──────────────────────────────────────────────────────────────

const { SpyglassDatabase } = await import(join(code, 'packages/storage/src/connection.ts'));
const opened = new SpyglassDatabase({ dbPath });
const db = opened.instance ?? opened.db;
const insert = (table: string, columns: string[]) => {
  const q = db.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
  return (row: Record<string, unknown>): void => void q.run(...columns.map((c) => row[c] ?? null));
};
const putSession = insert('sessions', ['id', 'project_name', 'started_at', 'ended_at', 'hub_role']);
const putLoad = insert('doc_loads', ['source', 'ref_id', 'session_id', 'cwd', 'loaded_at', 'file_path', 'bytes', 'status']);
const putRequest = insert('requests', ['id', 'session_id', 'timestamp', 'type', 'tool_name', 'tool_detail', 'turn_id', 'model', 'duration_ms', 'source', 'preview', 'tool_use_id', 'event_type',
  'api_request_id', 'prompt_origin', 'tool_command']);
const putPayload = insert('request_payloads', ['request_id', 'payload']);
const putProxy = insert('proxy_requests', ['id', 'timestamp', 'method', 'path', 'status_code', 'response_time_ms', 'model', 'tokens_input', 'tokens_output', 'cache_creation_tokens', 'cache_read_tokens',
  'tokens_per_second', 'is_stream', 'messages_count', 'max_tokens', 'tools_count', 'stop_reason', 'first_token_ms', 'api_request_id', 'session_id', 'turn_id', 'client_app', 'anthropic_org_id', 'rate_limit_json']);
const putEvent = insert('claude_events', ['event_id', 'event_type', 'session_id', 'cwd', 'timestamp', 'payload', 'source', 'end_reason', 'task_id', 'task_subject']);

let made = 0;
const event = (talk: Talk, type: string, at: number, more: Record<string, unknown> = {}, columns: Record<string, unknown> = {}): void => {
  const cwd = join(ROOT, talk.project.folder);
  putEvent({ event_id: `${talk.id}-e${++made}`, event_type: type, session_id: talk.id, cwd, timestamp: at, payload: JSON.stringify({ hook_event_name: type, session_id: talk.id, cwd, ...more }), ...columns });
};

// ── 말과 막힘 ───────────────────────────────────────────────────────

const askPool = new Map(Object.values(PROJECTS).map((p) => [p, [...p.asks, ...p.asks].map((a) => ({ a, r: rand() })).sort((x, y) => x.r - y.r).map((x) => x.a)]));
const dayIndex = (at: number): number => 29 - Math.round((midnight(0) - new Date(at).setHours(0, 0, 0, 0)) / DAY);
const saidOn = new Map<number, string[]>();
for (const [text, days] of SAID) for (const d of days) saidOn.set(d, [...(saidOn.get(d) ?? []), text]);

interface Wall { tool: string; input: Record<string, unknown>; error: string; then: Record<string, unknown>; refused?: boolean }
const wallOf = (kind: string, p: Project): Wall => {
  const file = join(ROOT, p.folder, p.files[0]!);
  if (kind === 'glob') return { tool: 'Bash', input: { command: 'ls drafts/*.tmp' }, error: 'Exit code 1\n(eval):1: no matches found: drafts/*.tmp', then: { command: "find drafts -name '*.tmp'" } };
  if (kind === 'server') return { tool: 'Bash', input: { command: 'curl -s http://localhost:8080/preview' }, error: 'Exit code 7\ncurl: (7) Failed to connect to localhost port 8080: Connection refused', then: { command: 'npm run preview & sleep 2; curl -s http://localhost:8080/preview' } };
  if (kind === 'read') return { tool: 'Edit', input: { file_path: file, old_string: CODE.a, new_string: CODE.b }, error: 'File has not been read yet. Read it first before writing to it.', then: { file_path: file, old_string: CODE.a, new_string: CODE.b }, refused: true };
  return { tool: 'Bash', input: { command: `pandoc ${CODE.report}.md -o ${CODE.report}.pdf` }, error: 'Exit code 127\nzsh: command not found: pandoc', then: { command: `python3 tools/pdf.py ${CODE.report}.md` } };
};
const wallsOn = new Map<number, string[]>();
for (const [kind, days] of Object.entries(WALLS)) for (const [d, n] of days) wallsOn.set(d, [...(wallsOn.get(d) ?? []), ...Array<string>(n).fill(kind)]);

const SKILL_OF: Record<string, string[]> = { shop: ['run-tests', 'screen-words'], 'q4-report': ['report-writing', 'make-table'], writing: ['screen-words', 'translate'], lessons: ['worksheet', 'make-table'] };
/** 한 요청에서 함께 부르는 스킬과 그 번. 「함께 사용된 문서」에 나온다. 무작위를 쓰지 않아 다른 기록은 그대로다. */
const TOGETHER: Array<{ pair: [string, string]; left: number }> = [{ pair: ['report-writing', 'make-table'], left: 5 }, { pair: ['run-tests', 'screen-words'], left: 2 }];
const skillUsed = new Map<string, number>();
/** 부를 번을 30일에 고루 나눈다. 앞의 며칠에 다 쓰면 「문서」의 칸이 왼쪽에만 찬다. */
const mayUse = (name: string, day: number): boolean => (skillUsed.get(name) ?? 0) < Math.ceil((SKILLS.find(([n]) => n === name)![2] * (day + 1)) / 30);

// ── 한도: 모든 대화의 호출을 시각 차례로 놓고 셈한다 ──────────────────

interface Call { at: number; ms: number; weight: number; row: Record<string, unknown> }
const calls: Call[] = [];

const loadedPath = (l: (typeof LOADED)[number]): string => (l.project === null ? join(HOME, l.file) : join(ROOT, PROJECTS[l.project]!.folder, l.file));

// ── 대화 하나 ────────────────────────────────────────────────────────

const MODELS = ['claude-opus-5-6', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'];

/** code 그림이 여는 줄을 넣은 차례. */
let couponTurn = '';

function tell(talk: Talk, no: number): void {
  const slots = talk.slots.sort((a, b) => a.from - b.from);
  const long = talk.id === 'sample-s1';
  const model = talk.id === 'sample-s5' ? 'claude-sonnet-5-6' : talk.id.startsWith('sample-s') ? 'claude-opus-5-6' : MODELS[no % MODELS.length]!;
  const cwd = join(ROOT, talk.project.folder);
  const started = slots[0]!.from + int(0, 240) * 1000;
  const live = RUNNING.has(talk.id) || (ASKS && talk.id === WAITING);
  const last = slots.at(-1)!.to;
  const closed = !live && last < NOW - 3 * HOUR;
  putSession({ id: talk.id, project_name: talk.project.name, started_at: started, ended_at: closed ? last + 30_000 : null, hub_role: talk.brief?.given ? 'worker' : null });
  event(talk, 'SessionStart', started, { source: 'startup', model }, { source: 'startup' });
  for (const l of LOADED) {
    if (l.project !== null && PROJECTS[l.project] !== talk.project) continue;
    const file = loadedPath(l), at = started + 200;
    event(talk, 'InstructionsLoaded', at, { file_path: file, memory_type: l.project === null ? 'User' : 'Project', load_reason: 'session_start' });
    putLoad({ source: 'instructions', ref_id: `${talk.id}-e${made}`, session_id: talk.id, cwd, loaded_at: at, file_path: file, bytes: Buffer.byteLength(l.text), status: 'ok' });
  }

  let context = int(26_000, 40_000), turn = 0, messages = 1, compacted = false, stuckDone = talk.id !== 'sample-s2';
  let nth = 0;
  const tool = (turnId: string, at: number, ms: number, name: string, input: Record<string, unknown>, api: string, end: { error?: string; refused?: boolean; open?: boolean; response?: Record<string, unknown> } = {}): string => {
    const use = `${talk.id}-u${++nth}`;
    const detail = input.file_path ? String(input.file_path) : String(input.command ?? input.skill ?? input.query ?? '').slice(0, 80);
    const id = `pre-${use}`;
    putRequest({ id, session_id: talk.id, timestamp: at, type: 'tool_call', tool_name: name, tool_detail: detail, turn_id: turnId, model, duration_ms: end.error || end.open ? 0 : ms, source: 'claude-code-hook',
      tool_use_id: use, event_type: end.error || end.open ? 'pre_tool' : 'tool', api_request_id: api, tool_command: name === 'Bash' ? input.command : null });
    const call = { tool_name: name, tool_use_id: use, tool_input: input };
    putPayload({ request_id: id, payload: JSON.stringify({ hook_event_name: end.error || end.open ? 'PreToolUse' : 'PostToolUse', session_id: talk.id, cwd, ...call, ...(end.error || end.open ? {} : { tool_response: end.response ?? { stdout: CODE.done, stderr: '' } }) }) });
    if (end.error && end.refused) event(talk, 'PostToolBatch', at + ms, { tool_calls: [{ ...call, tool_response: `<tool_use_error>${end.error}</tool_use_error>` }] });
    else if (end.error) event(talk, 'PostToolUseFailure', at + ms, { ...call, error: end.error, is_interrupt: false }, { task_id: use });
    if (end.open) event(talk, 'PermissionRequest', at + 1_000, call, { task_id: use });
    return id;
  };

  slots.forEach((slot, s) => {
    // 먼저 그 시각에 쓸 만큼 부탁과 호출을 정하고, 그다음 시각을 고르게 놓는다.
    const turns: Array<Array<{ cr: number; cc: number; i: number; o: number; weight: number }>> = [];
    if (talk.brief) {
      for (let a = talk.brief.asks ?? 1; a > 0; a--) {
        turns.push(Array.from({ length: talk.brief.tools + 1 }, () => {
          const c = { cr: context, cc: int(600, 4_000), i: int(4, 60), o: int(250, 1_400), weight: 0 };
          c.weight = c.i + c.o * 5 + c.cc * 1.25 + c.cr * 0.1;
          context += c.cc;
          return c;
        }));
      }
    }
    for (let left = slot.weight; left > 0;) {
      const own = [];
      for (let n = int(7, 20); n > 0 && left > 0; n--) {
        // 긴 대화 하나만 끝까지 찬다. 나머지는 갈수록 더디게 찬다.
        const more = long && !compacted ? int(5_000, 13_000) : Math.round(900 + Math.max(0, 560_000 - context) * between(0.002, 0.022));
        const c = { cr: context, cc: more, i: int(4, 60), o: int(250, 2_600), weight: 0 };
        c.weight = c.i + c.o * 5 + c.cc * 1.25 + c.cr * 0.1;
        context += more;
        left -= c.weight;
        own.push(c);
        if (long && !compacted && context > 0.93 * WINDOW) { left = Math.max(left, 1); break; }
      }
      turns.push(own);
      if (long && !compacted && context > 0.93 * WINDOW) { compacted = true; context = 96_000; }
    }
    const steps = turns.reduce((n, t) => n + t.length + 1, 0);
    const step = (slot.to - slot.from) / steps;
    let k = 0;
    const clock = (): number => Math.round(slot.from + step * (k++ + between(0.05, 0.35)));
    const finalSlot = live && s === slots.length - 1;

    turns.forEach((own, t) => {
      const turnId = `${talk.id}-T${++turn}`;
      const at = clock();
      const day = dayIndex(at);
      const said = turn > 1 ? saidOn.get(day)?.shift() : undefined;
      const text = turn === 1 ? talk.name : said ?? (rand() < 0.5 ? askPool.get(talk.project)!.pop() : undefined) ?? pick(YES);
      const promptId = `prompt-${turnId}`;
      putRequest({ id: promptId, session_id: talk.id, timestamp: at, type: 'prompt', turn_id: turnId, source: 'claude-code-hook', preview: text, event_type: 'prompt', prompt_origin: 'human' });
      const open = finalSlot && t === turns.length - 1;
      let end = at;
      own.forEach((c, n) => {
        const start = Math.max(clock(), end + 200);
        const ms = Math.round(Math.min(step * 0.45, between(3_000, 15_000)));
        const api = `msg_${talk.id}_${turn}_${n}`;
        const lastCall = n === own.length - 1;
        messages += 2;
        calls.push({ at: start, ms, weight: c.weight, row: {
          id: `px-${api}`, timestamp: start, method: 'POST', path: '/v1/messages', status_code: 200, response_time_ms: ms, model, tokens_input: c.i, tokens_output: c.o, cache_creation_tokens: c.cc,
          cache_read_tokens: c.cr, tokens_per_second: Math.round((c.o / ms) * 10_000) / 10, is_stream: 1, messages_count: messages, max_tokens: 64_000, tools_count: 24, stop_reason: lastCall && !open ? 'end_turn' : 'tool_use',
          first_token_ms: Math.round(ms * 0.25), api_request_id: api, session_id: talk.id, turn_id: turnId, client_app: 'cli', anthropic_org_id: 'sample-org',
        } });
        end = start + ms;
        const run = Math.round(Math.min(step * 0.35, between(200, 6_000)));

        if (lastCall && open && talk.id === WAITING) {
          tool(turnId, end, run, 'Bash', { command: 'rm src/old-search.ts', description: CODE.remove }, api, { open: true });
          return;
        }
        if (lastCall && talk.brief?.answer === false) return;
        if (lastCall && !open) {
          const id = `resp-${turnId}`;
          // 물음을 끈 기록에서 이 답 하나가 더 생긴다. 무작위를 쓰면 그 뒤의 모든 대화가 달라진다.
          const answer = !ASKS && talk.id === WAITING && at > NOW - 20 * MIN ? talk.project.answers[0]! : pick(talk.project.answers);
          putRequest({ id, session_id: talk.id, timestamp: end, type: 'response', turn_id: turnId, model, source: 'claude-code-hook', preview: answer, event_type: 'assistant_response', api_request_id: api });
          event(talk, 'Stop', end + 50, { last_assistant_message: answer });
          end += 50;
          return;
        }
        // 오늘 보고서 대화가 한 곳에서 세 번 이어 막히고, 네 번째에 지나간다.
        if (!stuckDone && at > NOW - DAY && at < NOW - HOUR && own.length - n > 5 && s >= slots.length - 4) {
          stuckDone = true;
          for (let f = 0; f < 3; f++) tool(turnId, end + f * 1_500, 900, 'Bash', { command: `python3 tools/chart.py ${CODE.budget} --size ${f + 1}` }, api, { error: `Exit code 1\nKeyError: '${CODE.total}'` });
          tool(turnId, end + 5_000, 900, 'Bash', { command: `python3 tools/chart.py ${CODE.budget} --column '${CODE.amount}'` }, api);
          end += 6_000;
          return;
        }
        const kind = n > 0 && !talk.brief ? wallsOn.get(day)?.shift() : undefined;
        if (kind) {
          const w = wallOf(kind, talk.project);
          tool(turnId, end, 400, w.tool, w.input, api, { error: w.error, refused: w.refused });
          if (w.refused) tool(turnId, end + 900, 200, 'Read', { file_path: w.input.file_path }, api);
          tool(turnId, end + 1_500, 400, w.tool, w.then, api);
          end += 2_000;
          return;
        }
        const skill = n === 0 && !talk.brief && rand() < 0.5 ? SKILL_OF[talk.project.folder]!.find((x) => mayUse(x, day) && rand() < 0.6) : undefined;
        if (skill) {
          const both = TOGETHER.find((b) => b.left > 0 && b.pair.includes(skill) && b.pair.every((x) => mayUse(x, day)));
          if (both) both.left--;
          // 부르는 차례는 번갈아 바꾼다.
          const use = !both ? [skill] : both.left % 2 === 0 ? both.pair : [...both.pair].reverse();
          use.forEach((x, i) => {
            skillUsed.set(x, (skillUsed.get(x) ?? 0) + 1);
            tool(turnId, end + i * 200, Math.round(run / use.length), 'Skill', { skill: x }, api);
          });
        } else {
          const r = rand(), path = join(ROOT, talk.project.folder, pick(talk.project.files));
          if (r >= 0.34 && r < 0.67 && path.endsWith(`/shop/${CODE_FILE}`)) {
            const c = nextCode(path);
            tool(turnId, end, run, c.name, c.input, api, { response: c.response });
            if (String(c.input.new_string).includes('applyCoupon(Math')) couponTurn = turnId;
          } else if (r < 0.34) tool(turnId, end, run, 'Read', { file_path: path }, api);
          else if (r < 0.6) tool(turnId, end, run, 'Edit', { file_path: path, old_string: CODE.was, new_string: CODE.now }, api);
          else if (r < 0.67) tool(turnId, end, run, 'Write', { file_path: path, content: CODE.fresh }, api);
          else tool(turnId, end, run, 'Bash', { command: pick(talk.project.commands) }, api);
        }
        end += run;
      });
      // 압축은 꽉 찬 차례가 끝난 뒤, 다음 부탁 앞에 온다.
      if (long && own.at(-1)!.cr > 0.91 * WINDOW) {
        event(talk, 'PreCompact', end + 300, { trigger: 'auto', custom_instructions: null });
        event(talk, 'SessionStart', end + 900, { source: 'compact', model }, { source: 'compact' });
        event(talk, 'PostCompact', end + 950, { trigger: 'auto' });
      }
    });
  });
  if (closed) event(talk, 'SessionEnd', last + 30_000, { reason: 'other' }, { end_reason: 'other' });
}

/** 5시간 한도는 쉬다가 처음 부른 때부터, 7일 한도는 정해진 때마다 다시 시작한다. */
function limits(): void {
  calls.sort((a, b) => a.at - b.at);
  const WEEK = 7 * DAY, weekNow = topHour - 99 * HOUR;
  const weekOf = (at: number): number => weekNow + Math.floor((at - weekNow) / WEEK) * WEEK;
  const weeks = new Map<number, number>(), fives: Array<{ from: number; used: number }> = [];
  for (const c of calls) {
    weeks.set(weekOf(c.at), (weeks.get(weekOf(c.at)) ?? 0) + c.weight);
    if (!fives.length || c.at >= fives.at(-1)!.from + 5 * HOUR) fives.push({ from: Math.floor(c.at / HOUR) * HOUR, used: 0 });
    fives.at(-1)!.used += c.weight;
  }
  // 이번 7일은 지금 46%, 앞의 것은 넘치지 않게 둔다. 5시간은 요 이틀 가운데 가장 많이 쓴 때가 78% 다.
  const perWeek = (w: number): number => (w === weekNow ? 0.46 : 0.46 * Math.min(1, 0.88 / (0.46 * weeks.get(w)! / weeks.get(weekNow)!))) / weeks.get(weekNow)!;
  const perFive = 0.78 / Math.max(...fives.filter((f) => f.from > NOW - 2 * DAY).map((f) => f.used));
  const usedWeek = new Map<number, number>();
  let f = 0, usedFive = 0;
  for (const c of calls) {
    while (f + 1 < fives.length && c.at >= fives[f + 1]!.from) { f++; usedFive = 0; }
    const w = weekOf(c.at);
    usedWeek.set(w, (usedWeek.get(w) ?? 0) + c.weight);
    usedFive += c.weight;
    const five = Math.min(0.97, usedFive * perFive), week = usedWeek.get(w)! * perWeek(w);
    const reset = (ms: number): string => String(Math.round(ms / 1000));
    c.row.rate_limit_json = JSON.stringify({
      status: 'allowed', reset: reset(fives[f]!.from + 5 * HOUR), 'representative-claim': 'five_hour',
      '5h-utilization': five.toFixed(3), '5h-reset': reset(fives[f]!.from + 5 * HOUR), '5h-status': five > 0.9 ? 'allowed_warning' : 'allowed',
      '7d-utilization': week.toFixed(3), '7d-reset': reset(w + WEEK), '7d-status': 'allowed',
    });
    putProxy(c.row);
  }
}

const startOf = (t: Talk): number => Math.min(...t.slots.map((s) => s.from));
db.transaction(() => {
  // 스킬을 날의 차례로 나눠 쓰려면 이른 대화부터 적어야 한다.
  [...talks.values()].sort((a, b) => startOf(a) - startOf(b)).forEach(tell);
  // code 그림이 여는 줄의 요청과 답은 쿠폰 이야기여야 한다. 무작위를 쓰지 않아 다른 기록은 그대로다.
  for (const [type, text] of [['prompt', CODE.ask], ['response', CODE.reply]] as const) db.query('UPDATE requests SET preview = ? WHERE turn_id = ? AND type = ?').run(text, couponTurn, type);
  limits();
})();

// 원본을 지우기 전에 시간 합계를 센다. 그다음 앱이 지우는 길 그대로 지우면 합계만 남는다.
const { RECOUNT_KINDS, drainRecountQueue, deleteOldData } = await import(join(code, 'packages/storage/src/index.ts'));
const usageOnly = RECOUNT_KINDS.filter((k: { kind: string }) => k.kind === 'usage');
while (drainRecountQueue(db, usageOnly, 2_000) > 0);
deleteOldData(db, midnight(30));

const put = (file: string, text: string): void => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
for (const p of Object.values(PROJECTS)) for (const f of p.files) if (!DELETED.includes(f)) put(join(ROOT, p.folder, f), `${f}\n`);
for (const [f, text] of codeFiles()) put(join(ROOT, PROJECTS.shop!.folder, f), text);
for (const l of LOADED) put(loadedPath(l), l.text);

for (const [name, what] of SKILLS) {
  put(join(HOME, '.claude/skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${what}\n---\n\n# ${name}\n\n${what}\n`);
}
db.run('PRAGMA wal_checkpoint(TRUNCATE)');
opened.close?.();
console.log(`지어낸 30일: 대화 ${talks.size}개, 호출 ${calls.length}번, 못 넣은 말 ${[...saidOn.values()].flat().length}, 못 넣은 막힘 ${[...wallsOn.values()].flat().length}`);
