/**
 * every-route.ts — 지어낸 키를 기록의 글 칸마다 넣고, 읽는 주소를 모두 불러 키가 남은 자리를 찾는다(hide-every-route.test.ts 의 재료).
 *
 * 새 주소를 만들면 ROUTES 에 한 줄을 더한다. 빠지면 시험이 그 주소를 대며 떨어진다.
 * 기록은 훅의 입구로 넣는다. 저장할 때 자르는 것까지 지나야 잘린 키를 볼 수 있다.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createEvent, createProxyRequest, createRequest, createSession, getTalkTools, splitConversation, type SpyglassDatabase, storeProxyPayloadChunks, upsertSystemPrompt,
} from '@spyglass/storage';
import { apiRouter } from '../api';
import { clearDocProjectsMemo } from '../docs-health/doc-projects';
import { createWorkerRunner } from '../docs-health/worker-runner';
import { eventsCollectHandler } from '../events';
import { clearDocsHealthCache, setDocsHealthRunner } from '../hit-rate/service';
import { clearSessionMissesMemo } from '../hit-rate/session-misses';
import { handleHookHttpRequest } from '../hook/http-entry';
import { clearMeasureCache } from '../hub-measure/service';
import { usageStep } from '../runtime/usage-sync';

const DAY = 86_400_000;
const BEGIN = '-----BEGIN PRIVATE KEY-----';
const END = '-----END PRIVATE KEY-----';
const body = (mark: string, lines: number): string[] => Array.from({ length: lines }, () => mark.repeat(30).slice(0, 64));
const numbered = (lines: string[]): string => lines.map((l, i) => `     ${i + 1}\t${l}`).join('\n');

/** 모양마다 조각이 달라 어느 것이 남았는지 안다. 모두 지어낸 값이다. */
const KEYS: Record<string, string> = {
  '한 줄': `sk-ant-api03-${'Za1'.repeat(20)}`,
  '여러 줄': [BEGIN, ...body('Zb2', 6), END].join('\n'),
  '잘린 덩이': [BEGIN, ...body('Zc3', 3), 'Zc3'.repeat(8)].join('\n'),
  '줄 바꿈이 글자': [BEGIN, ...body('Zd4', 6), END].join('\\n'),
  '주소 안의 비밀번호': `postgres://app:${'Ze5'.repeat(6)}@db.example.test/shop`,
  '줄 번호': numbered([BEGIN, ...body('Zf6', 6), END]),
  '줄 번호가 붙은 채 잘린 것': numbered([BEGIN, ...body('Zg7', 3)]),
};
/** 값만 보면 비밀인지 모르는 것. 칸의 이름을 보아야 안다. */
const word = (mark: string): string => `zq${mark}`.repeat(4);
const LOGIN = {
  token: word('a'), password: [word('b')], env: [{ name: 'password', type: 'textbox', value: word('c') }, { value: word('d'), name: 'api_key' }],
  headers: { Authorization: `Bearer ${word('e')}` }, secret: { value: word('f') }, note: JSON.stringify({ authorization: word('g') }), host: 'main',
};
/** 낱말로 쪼개며 소문자로 바꾼 것도 본다. */
const LEFT = /(?:Z[a-g][1-7]){2,}|(?:zq[a-z]){3,}|731846201/i;
/** 기록에 넣는 키와, 답에 남은 것을 알아보는 법. scripts/hide-check 가 무작위 값으로 바꿔 끼운다. */
export const probe = {
  keys: KEYS,
  /** 남은 자리를 몇 곳까지 모으나. */
  most: 200,
  left: (text: string): string | null => {
    const at = text.search(LEFT);
    return at < 0 ? null : text.slice(Math.max(0, at - 40)).slice(0, 70);
  },
};
/** 글 앞에 붙이는 길이. 저장할 때와 줄일 때 키의 가운데가 잘리게 한다. */
const PADS = [0, 40, 170, 430, 1_900];

interface Ids { talks: string[]; turns: string[][]; requests: string[]; found: string[]; calls: string[]; prompts: string[]; edits: string[]; events: string[]; again: string[]; docs: string[]; docTalks: string[]; flows: string[]; steps: string[][]; tools: string[][] }
type Make = (ids: Ids) => string[];
/** 부르지 않는 까닭. */
interface Skip { skip: string }
const WRITES: Skip = { skip: '쓰는 주소' };
const SETTINGS: Skip = { skip: '이 컴퓨터의 설정과 로그 파일을 읽는다' };
const GRAPH: Skip = { skip: '그래프의 번호와 수만 준다' };
const OUTSIDE: Skip = { skip: '이 컴퓨터의 프로그램이나 git, 밖의 주소를 부른다' };

const e = encodeURIComponent;
/** 호출에 실린 글의 줄. 번호가 붙은 것은 실린 차례라 넉넉히 부른다. */
const SENT_PARTS = ['guide', 'tools', 'skills', 'answers', 'thinking', 'inputs', 'others', ...['file', 'ask', 'result'].flatMap((kind) => Array.from({ length: 12 }, (_, i) => `${kind}-${i}`))];
const week = (): string => `from=${Date.now() - 7 * DAY}&to=${Date.now()}`;
const FILE = '/work/shop/k.ts';
const MADE = "export const made = '여백을 맞추는 줄이다';";
const plain: Make = () => [''];
const byTalk = (more = ''): Make => ({ talks }) => talks.map((id) => `?id=${id}${more}`);
const inTalk: Make = ({ talks }) => talks;
const spans: Make = () => [`?${week()}`];

/** 주소 → 부를 것. 「*」가 있는 주소는 그 자리에 넣을 것을, 없는 주소는 뒤에 붙일 것을 준다. */
export const ROUTES: Record<string, Make | Skip> = {
  '/api/again': plain,
  '/api/again/one': ({ again }) => again.map((id) => `?id=${e(id)}`),
  '/api/again/docs': ({ again }) => again.map((id) => `?id=${e(id)}`),
  '/api/again/copied': WRITES, '/api/again/door': WRITES, '/api/again/not-doc': WRITES, '/api/again/look': WRITES,
  '/api/alerts': plain, '/api/alerts/mute': WRITES,
  '/api/code/line': ({ talks: _ }) => ['echo done', MADE, ...Object.values(probe.keys).flatMap((k) => k.split('\n'))].map((q) => `?q=${e(q)}`),
  '/api/code/change': ({ edits }) => edits.flatMap((id) => [MADE, '// 둘째로 더한 줄이다', 'echo done'].map((q) => `?id=${e(id)}&q=${e(q)}`)),
  '/api/code/file': () => [`?path=${e(FILE)}`],
  '/api/code/commit': OUTSIDE,
  '/api/conversations': spans,
  '/api/dashboard': plain,
  '/api/docs-health': () => ['', '?shape=packed'],
  ...Object.fromEntries(['cases', 'asks', 'runs', 'effect', 'name', 'projects'].map((name) => [`/api/docs-health/docs/*/${name}`, ({ docs }: Ids) => docs])),
  '/api/docs-health/flow': plain, '/api/docs-health/pairs': () => ['', '?doc=skill:commit'], '/api/docs-health/flow/evidence': ({ flows }) => flows.map((key) => `?key=${e(key)}`), '/api/docs-health/verdicts': WRITES,
  '/api/events': plain, '/api/events/stats': plain,
  '/api/events/by-type/*': ({ events }) => events,
  '/api/files/history': () => [`?path=${e(FILE)}`],
  '/api/find': () => ['열쇠', '키를', '여백', '끝으로', 'PRIVATE', 'Zb2', 'Zc3Zc3', 'postgres'].map((q) => `?q=${e(q)}&limit=100`),
  '/api/find/one': ({ found }) => found.map((id) => `?id=${e(id)}`),
  '/api/friction': ({ talks }) => ['', '?turns=1', ...talks.map((id) => `?turns=1&session_id=${id}`)],
  '/api/friction/week': plain,
  '/api/graph/dlq': GRAPH, '/api/graph/dlq/resurrect': GRAPH, '/api/graph/status': GRAPH, '/api/graph/unified-flow': GRAPH,
  '/api/graph/sessions/*/initial': GRAPH, '/api/graph/turns/*/neighbors': GRAPH, '/api/graph/turns/*/path': GRAPH,
  '/api/home/summary': () => [`?today=${new Date().setHours(0, 0, 0, 0)}`],
  '/api/hook-tools': plain,
  '/api/instructions/at-start': plain, '/api/instructions/footprint': plain,
  '/api/measure/hook-blocks': spans, '/api/measure/human-prompts': spans, '/api/measure/instruction-loads': spans, '/api/measure/tool-results': spans,
  '/api/meta-docs': plain, '/api/meta-docs/refresh': WRITES, '/api/meta-docs/usage/daily': spans,
  ...Object.fromEntries(['activity-heatmap', 'agent-depth', 'anomalies-timeseries', 'burn-rate', 'cache-matrix', 'cache-trend', 'context-usage', 'model-usage', 'proxy-trend', 'tool-categories', 'turn-distribution']
    .map((name) => [`/api/metrics/${name}`, plain])),
  '/api/now': plain, '/api/now/left': plain, '/api/now/away': WRITES,
  '/api/picture/day': () => ['?range=day', '?range=week', '?range=month'],
  '/api/picture/rewind': plain,
  '/api/picture/ask': ({ turns, requests }) => [...turns.map(([, turn]) => turn!), ...requests].map((id) => `?id=${e(id)}`),
  '/api/picture/asks': ({ talks }) => [`?${week()}`, ...talks.map((id) => `?${week()}&talk=${id}`)],
  '/api/picture/docs': plain,
  '/api/picture/talk': byTalk(),
  '/api/picture/talk-mini': ({ talks }) => talks.map((id) => `?ids=${id}`),
  '/api/projects': plain, '/api/projects/aliases': plain,
  '/api/projects/*/sessions': () => ['shop'], '/api/projects/*/tool-stats': () => ['shop'],
  '/api/proxy-requests': ({ talks }) => ['?limit=200', ...talks.map((id) => `?session_id=${id}`)],
  '/api/proxy-requests/stats': plain,
  '/api/proxy-requests/*/messages': ({ calls }) => calls,
  '/api/proxy-requests/first': ({ talks }) => talks.map((id) => `?session_id=${id}`),
  '/api/proxy-requests/*/sent': ({ calls }) => calls.flatMap((id) => ['', ...SENT_PARTS.map((part) => `?part=${part}`)].map((more) => `${id}${more}`)),
  '/api/proxy/active-sessions': plain,
  '/api/repeats': plain,
  '/api/requests': () => ['?limit=500'], '/api/requests/top': () => ['?limit=100'],
  '/api/requests/by-type/*': () => ['prompt?limit=500', 'tool_call?limit=500', 'response?limit=500', 'system?limit=500'],
  '/api/requests/*/payload': ({ requests }) => requests,
  '/api/sessions': () => ['?limit=200'], '/api/sessions/active': plain, '/api/sessions/summary': plain,
  '/api/sessions/activity': ({ talks }) => [`?ids=${talks.slice(0, 50).join(',')}`], '/api/sessions/context': ({ talks }) => [`?ids=${talks.slice(0, 50).join(',')}`],
  '/api/sessions/*': inTalk,
  '/api/sessions/*/requests': inTalk, '/api/sessions/*/stats': inTalk, '/api/sessions/*/events': inTalk, '/api/sessions/*/tool-stats': inTalk,
  '/api/sessions/*/subagent-usage': inTalk, '/api/sessions/*/summary': inTalk, '/api/sessions/*/compactions': inTalk,
  '/api/sessions/*/turns': ({ talks }) => talks.flatMap((id) => [id, `${id}?payload=1`, `${id}?since_version=`]),
  '/api/sessions/*/turns/*/payloads': ({ turns }) => turns.map(([talk, turn]) => `${talk}/turns/${e(turn!)}`),
  '/api/sessions/*/misses': ({ docTalks }) => docTalks,
  ...Object.fromEntries(['diag', 'graph-db/install', 'graph-db/restart', 'graph-db/status', 'hooks/apply', 'hooks/preview', 'hooks/restore', 'hooks/undo', 'logs', 'proxy/install', 'proxy/preview', 'proxy/restore',
    'proxy/snippet', 'proxy/status', 'proxy/undo', 'retention', 'sqlite/info', 'storage', 'storage/cleanup', 'storage/cleanup/job', 'storage/cleanup/reclaim'].map((name) => [`/api/settings/${name}`, SETTINGS])),
  ...Object.fromEntries(['by-type', 'cache', 'projects', 'proxy', 'proxy/by-model', 'requests', 'sessions', 'sessions/daily', 'strip', 'subagents', 'tools'].map((name) => [`/api/stats/${name}`, plain])),
  '/api/status': SETTINGS,
  '/api/system-prompts': plain,
  '/api/system-prompts/*': ({ prompts }) => prompts, '/api/system-prompts/*/refs': ({ prompts }) => prompts,
  '/api/talks': ({ talks }) => ['?limit=200', '?sort=full&limit=200', ...talks.map((id) => `?id=${id}`)],
  '/api/talks/folds': plain, '/api/talks/file-saved': OUTSIDE,
  '/api/talks/files': byTalk(), '/api/talks/savings': byTalk(), '/api/talks/asks': byTalk(), '/api/talks/did': byTalk(), '/api/talks/tools': byTalk(),
  '/api/talks/subagents': byTalk(), '/api/talks/reads': byTalk(), '/api/talks/length': byTalk(), '/api/talks/raw': byTalk(),
  '/api/talks/tool-turns': ({ tools }) => tools.map(([talk, key]) => `?id=${talk}&tool=${e(key!)}&from=1&to=99`),
  '/api/talks/steps': ({ turns }) => turns.map(([talk, turn]) => `?id=${talk}&turn=${e(turn!)}`),
  '/api/talks/step': ({ steps }) => steps.map(([talk, step, at]) => `?id=${talk}&step=${e(step!)}&at=${at}`),
  '/api/talks/turn': ({ turns }) => turns.map(([talk, turn]) => `?id=${talk}&turn=${e(turn!)}`),
  '/api/trim': plain, '/api/trim/records': plain, '/api/trim/excluded': WRITES,
  '/api/this-computer': OUTSIDE, '/api/this-computer/pid': OUTSIDE,
  '/api/this-computer/talks': ({ talks }) => [`?ids=${talks.join(',')}`],
  '/api/tool-stats': plain, '/api/tool-stats/turns': ({ talks: _ }) => ['?tool=Bash'], '/api/tool-stats/error-counts': plain, '/api/tool-stats/errors': ({ talks: _ }) => ['?tool=run'],
  '/api/update': WRITES, '/api/update/notes': OUTSIDE, '/api/update/prompt': WRITES, '/api/notice/star': WRITES, '/api/version': OUTSIDE,
  '/api/usage/limits': SETTINGS, '/api/usage/limits/week': plain, '/api/usage/today': plain, '/api/usage/week': plain, '/api/usage/long-talks': plain,
  '/api/usage/tool-calls': () => ['', '&failed=1', '&tool=Bash'].map((more) => `?${week()}${more}`),
  '/api/usage/top-asks': () => [`?${week()}&limit=50`], '/api/usage/top-sessions': () => [`?${week()}&limit=50`],
};

/** 라우터의 코드에 적힌 주소. 정규식은 「*」로 바꾸고 (a|b) 는 나눈다. */
export function routesInCode(): string[] {
  const src = join(import.meta.dir, '..');
  const files = [...readdirSync(join(src, 'routes')).filter((f) => f.endsWith('.ts')).map((f) => join(src, 'routes', f)), join(src, 'api.ts'), join(src, '../../metrics/src/router.ts')];
  const code = files.map((f) => readFileSync(f, 'utf8').replace(/^\s*(?:\*|\/\/|\/\*).*$/gm, '')).join('\n');
  const literal = [...code.matchAll(/['"`](\/api\/[\w/-]*\w)['"`]/g)].map((m) => m[1]!);
  const pattern = [...code.matchAll(/\/\^(\\\/api.*?)\$\//g)].flatMap((m) => {
    const path = m[1]!.replaceAll('\\/', '/').replace(/\(?(?:\[\^\/\]|\\d)\+\)?/g, '*');
    const choice = /\(([^()]*\|[^()]*)\)/.exec(path);
    return choice ? choice[1]!.split('|').map((one) => path.replace(choice[0], one)) : [path];
  });
  return [...new Set([...literal, ...pattern])].sort();
}

const pad = (n: number): string => (n === 0 ? '' : `${'화면의 여백을 맞춘다 '.repeat(Math.ceil(n / 12)).slice(0, n)}. `);

/** 대화마다 모양 하나, 앞에 붙은 길이 하나. */
export async function seed(db: SpyglassDatabase, dir: string): Promise<void> {
  let clock = Date.now() - 3 * 3_600_000;
  const hook = async (session_id: string, hook_event_name: string, over: object): Promise<void> => {
    clock += 400;
    const req = new Request('http://x/', { method: 'POST', headers: { 'x-spyglass-event-time': String(clock) }, body: JSON.stringify({ hook_event_name, session_id, cwd: '/work/shop', ...over }) });
    const res = await (['PreToolUse', 'PostToolUse', 'UserPromptSubmit'].includes(hook_event_name) ? handleHookHttpRequest(req, db) : eventsCollectHandler(req, db.instance));
    if (!res.ok) throw new Error(`${hook_event_name}: ${await res.text()}`);
  };
  const root = join(dir, 'hub');
  mkdirSync(join(root, '.git'), { recursive: true });
  writeFileSync(join(root, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n');
  const addDoc = db.instance.query("INSERT INTO meta_documents (type, name, source, source_root, description, first_seen_at) VALUES ('skill', ?, 'projectSettings', ?, '변경을 나눠 담는다', 0) RETURNING id");
  const [commit] = ['commit', 'push'].map((name) => (addDoc.get(name, root) as { id: number }).id);
  let n = 0;
  // 하루가 지난 물음과 멈춘 대화의 할 일만 「하다 만 일」에 나온다. 훅은 그렇게 지난 시각을 받지 않아 넣은 뒤에 옮긴다
  for (const [i, key] of Object.values(probe.keys).entries()) {
    await hook(`left-${i}`, 'UserPromptSubmit', { prompt: `이 키를 봐 줘\n${key}` });
    await hook(`left-${i}`, 'TaskCreated', { task_id: '1', task_subject: key });
    const ask = { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: `어느 키인가\n${key}`, header: '키', options: [{ label: key, description: key }] }] }, tool_use_id: `left-${i}-ask` };
    await hook(`left-${i}`, 'PreToolUse', ask);
    await hook(`left-${i}`, 'PermissionRequest', ask);
  }
  for (const [table, time, talk] of [['requests', 'timestamp', 'session_id'], ['claude_events', 'timestamp', 'session_id'], ['sessions', 'started_at', 'id']]) {
    db.instance.run(`UPDATE ${table} SET ${time} = ${time} - ${30 * 3_600_000} WHERE ${talk} LIKE 'left-%'`);
  }
  for (const key of Object.values(probe.keys)) {
    n++;
    for (const length of [0, 10, 20]) await missed(`docs-${n}-${length}`, key, pad(length));
    for (const length of PADS) await talk(`talk-${n}-${length}`, key, pad(length), length);
    for (let day = 1; day <= 4; day++) old(db, `old-${n}-${day}`, key, n, Date.now() - day * DAY);
  }
  for (let i = 0; i < 2_000 && usageStep(db.instance, (what, err) => { if (err) throw new Error(what, { cause: err }); }) < 400; i++);

  /** 스킬을 두고 손으로 커밋한 차례, 스킬 둘을 부른 차례. 앞의 것은 놓친 것이 맞다고 판정한다. */
  async function missed(sid: string, key: string, lead: string): Promise<void> {
    const cwd = root;
    const use = async (tool_name: string, tool_input: object, id: string): Promise<void> => {
      await hook(sid, 'PreToolUse', { cwd, tool_name, tool_input, tool_use_id: `${sid}-${id}` });
      await hook(sid, 'PostToolUse', { cwd, tool_name, tool_input, tool_use_id: `${sid}-${id}`, tool_response: { stdout: key } });
    };
    await hook(sid, 'SessionStart', { cwd, source: 'startup' });
    await hook(sid, 'UserPromptSubmit', { cwd, prompt: `${lead}저장해 줘 ${key}` });
    await use('Bash', { command: `git commit -m "${lead}${key}"` }, 'a');
    await hook(sid, 'PostToolBatch', { cwd, tool_calls: [{ tool_name: 'Bash', tool_response: `PreToolUse:Bash hook error: [bash /work/guard.sh ${key}]: no ${key}` }] });
    const { turn_id } = db.instance.query("SELECT turn_id FROM requests WHERE session_id = ? AND type = 'prompt'").get(sid) as { turn_id: string };
    const res = await apiRouter(new Request('http://x/api/docs-health/verdicts', { method: 'POST', body: JSON.stringify({ turn_id, doc_id: commit, verdict: 'yes' }) }), db.instance);
    if (!res.ok) throw new Error(`verdicts: ${await res.text()}`);
    await hook(sid, 'UserPromptSubmit', { cwd, prompt: `${lead}다시 저장해 줘 ${key}` });
    await use('Skill', { skill: 'commit', args: key }, 'b');
    await use('Skill', { skill: 'push', args: key }, 'c');
  }

  async function talk(sid: string, key: string, lead: string, length: number): Promise<void> {
    const transcript_path = join(dir, `${sid}.jsonl`);
    const said = `${lead}이 키를 봐 줘\n${key}\n끝으로 여백도 봐 줘`;
    const answer = `${lead}열쇠는 이것입니다.\n${key}\n다음은 여백입니다.`;
    const command = `${lead ? `echo "${lead}"\n` : ''}cat > /work/shop/k.pem <<'X'\n${key}\nX\necho done`;
    const content = `${lead}\n${key}\n${MADE}`;
    const question = { question: `${lead}어느 키인가\n${key}`, header: '키', options: [{ label: key, description: key }, { label: '없음', description: '-' }] };
    const input = { command, description: `열쇠를 적는다 ${key}` };
    const tools: Array<[name: string, input: object, response: object | string]> = [
      ['Bash', input, { stdout: `${lead}\n${key}\n`, stderr: '' }],
      ['Bash', { command: key }, { stdout: '', stderr: key }],
      ['Write', { file_path: FILE, content }, { type: 'create', filePath: FILE, content, structuredPatch: [] }],
      ['Edit', { file_path: FILE, old_string: key, new_string: `${key}\n// 둘째로 더한 줄이다` }, { filePath: FILE, originalFile: key, structuredPatch: [
        { oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: ['+앞', ...key.split('\n').slice(0, 3).map((l) => `+${l}`)] },
        { oldStart: 9, oldLines: 2, newStart: 9, newLines: 3, lines: [...key.split('\n').slice(1).map((l) => ` ${l}`), '+// 둘째로 더한 줄이다'] }] }],
      ['Read', { file_path: '/work/shop/k.pem' }, { type: 'text', file: { filePath: '/work/shop/k.pem', content: key, numLines: 8, startLine: 1, totalLines: 8 } }],
      ['Agent', { description: `살핀다 ${key}`, prompt: said, subagent_type: 'Explore' }, { agentId: `${sid}-g`, content: [{ type: 'text', text: answer }] }],
      ['WebFetch', { url: key, prompt: said }, { result: answer }],
      ['AskUserQuestion', { questions: [question] }, { answers: { [question.question]: key } }],
      ['mcp__box__send', { text: said, note: key }, { ok: key }],
      ['mcp__box__login', LOGIN, { ok: LOGIN }],
      ['mcp__box__login', LOGIN, `refused\n${JSON.stringify(LOGIN)}`],
      ['TaskCreate', { subject: key, description: said }, { task: { id: '1', subject: key } }],
      ['Skill', { skill: 'made-up', args: key }, { ok: true }],
      ...Array.from({ length: 3 }, (): [string, object, string] => ['Bash', input, `Exit code 1\n${lead}\n${key}\nerror: cannot read the key file`]),
      ...Array.from({ length: 2 }, (): [string, object, string] => ['Bash', input, `error: bad value ${key}`]),
      ['Bash', { command: key }, 'Exit code 1\nerror: no such command'],
      // 잘린 덩이 바로 뒤에 다른 비밀 칸이 온다
      ['mcp__box__send', { text: key, password: 'Za1'.repeat(3) }, `${key}\nfailed to send`],
    ];
    await hook(sid, 'SessionStart', { source: 'startup' });
    await hook(sid, 'UserPromptSubmit', { prompt: said, transcript_path });
    for (const [i, [tool_name, tool_input, response]] of tools.entries()) {
      const call = { tool_name, tool_input, tool_use_id: `${sid}-${i}` };
      await hook(sid, 'PreToolUse', call);
      await (typeof response === 'string' ? hook(sid, 'PostToolUseFailure', { ...call, error: response }) : hook(sid, 'PostToolUse', { ...call, tool_response: response }));
    }
    await hook(sid, 'PostToolUse', { agent_id: `${sid}-g`, agent_type: 'Explore', tool_name: 'Grep', tool_input: { pattern: key }, tool_response: {}, tool_use_id: `${sid}-in` });
    await hook(sid, 'SubagentStop', { agent_id: `${sid}-g`, agent_type: 'Explore', last_assistant_message: answer });
    let lines = '';
    for (const text of [answer, `${key}\n여기까지입니다.`]) { // 둘째 답은 키로 바로 시작한다
      lines += `${JSON.stringify({ type: 'assistant', uuid: `${sid}${lines.length}`, timestamp: new Date(clock).toISOString(), sessionId: sid, message: { id: `msg_${sid}${lines.length}`, role: 'assistant', model: 'claude-x', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 20 } } })}\n`;
      writeFileSync(transcript_path, lines);
      await hook(sid, 'Stop', { transcript_path, last_assistant_message: text });
      await hook(sid, 'UserPromptSubmit', { prompt: `${key}\n이것도`, transcript_path });
    }
    await hook(sid, 'Notification', { message: key, notification_type: 'idle_prompt' });
    if (length <= 40) { // 나를 기다리는 대화
      const call = { tool_use_id: `${sid}-ask`, ...(length === 0 ? { tool_name: 'AskUserQuestion', tool_input: { questions: [question] } } : { tool_name: 'Bash', tool_input: input }) };
      await hook(sid, 'PreToolUse', call);
      await hook(sid, 'PermissionRequest', call);
    }
    const hash = new Bun.CryptoHasher('sha256').update(sid).digest('hex');
    const raw = JSON.stringify({ model: 'claude-x', system: [{ type: 'text', text: said }], messages: [
      { role: 'user', content: said }, { role: 'assistant', content: [{ type: 'text', text: answer }, { type: 'tool_use', id: 'u', name: 'Bash', input }, { type: 'tool_use', id: 'l', name: 'mcp__box__login', input: { ...LOGIN, password: 731_846_201 } }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u', content: key }] },
    ] });
    upsertSystemPrompt(db.instance, { hash, content: said, byteSize: said.length, segmentCount: 1, nowMs: clock });
    createProxyRequest(db.instance, {
      id: `call-${sid}`, timestamp: clock, method: 'POST', path: '/v1/messages', status_code: 400, model: 'claude-x', tokens_input: 50_000, tokens_output: 100, session_id: sid, messages_count: 3, tools_count: 1, is_stream: true,
      request_preview: said.slice(0, 200), response_preview: answer.slice(0, 200), system_preview: said.slice(0, 200), system_reminder: `<system-reminder>${said}</system-reminder>`,
      error_type: 'invalid_request_error', error_message: `bad ${key}`, system_hash: hash, system_byte_size: said.length, payload_manifest_algo: 'chunks/v2',
    });
    storeProxyPayloadChunks(db.instance, `call-${sid}`, splitConversation(raw)!.chunks, clock);
    // 예전에 쌓인 이름표: 비밀 칸의 값만 남아 있다. 원문이 있는 것과 없는 것.
    db.instance.query("UPDATE requests SET tool_detail = ? WHERE session_id = ? AND tool_name = 'mcp__box__login'").run(word('h'), sid);
    if (length === 0) db.instance.query("DELETE FROM request_payloads WHERE request_id IN (SELECT id FROM requests WHERE session_id = ? AND tool_name = 'mcp__box__login')").run(sid);
  }
}

/** 나흘에 걸쳐 같은 말을 하고 같은 데서 막힌다(「또」). */
function old({ instance: db }: SpyglassDatabase, sid: string, key: string, n: number, at: number): void {
  createSession(db, { id: sid, project_name: 'shop', started_at: at });
  createRequest(db, { id: `p-${sid}`, session_id: sid, turn_id: `${sid}-t`, timestamp: at, type: 'prompt', prompt_origin: 'human', preview: `열쇠를 다시 바꿔 줘. ${n} 번째 모양으로 적어 둔 것이다\n${key}\n여백도 다시 맞춰 줘` });
  const fails: Array<[tool: string, error: string, input: object]> = [
    ['Bash', `Exit code 1\n${key}\nerror: the key of shop ${'abcdefg'[n - 1]!.repeat(9)} was not accepted`, { command: `cat <<X\n${key}\nX\nsend --accepted` }],
    ['Bash', `Exit code 1\nerror: value refused by gate ${key}`, { command: `send ${key}` }],
    ['mcp__box__send', `${key}\nrefused by the box service`, { text: key, note: `n ${key}` }],
    ['mcp__box__send', `refused by the box service twice\n${key}`, { body: { inner: [key] } }],
  ];
  fails.forEach(([tool_name, error, tool_input], i) => createEvent(db, {
    event_id: `f-${sid}-${i}`, event_type: 'PostToolUseFailure', session_id: sid, cwd: '/work/shop', timestamp: at + 1_000 * (i + 1), payload: JSON.stringify({ tool_name, error, tool_input }),
  }));
}

export interface Walked { /** 키가 남은 자리. 「주소 · 칸 · 글」 */ left: string[]; /** 한 번도 200 을 주지 않은 주소. */ silent: string[]; /** 가린 글을 준 주소. */ hid: Set<string>; asked: number }

/** 문서 계산은 운영처럼 진짜 Worker 에 맡기고, 계산 중(202)이면 다시 읽는다. */
export async function walk(db: SpyglassDatabase, dbPath: string): Promise<Walked> {
  const forget = (): void => [clearDocsHealthCache, clearDocProjectsMemo, clearSessionMissesMemo, clearMeasureCache].forEach((clearOne) => clearOne());
  const runner = createWorkerRunner(dbPath);
  forget();
  setDocsHealthRunner(runner);
  try {
    return await walkAll(db);
  } finally {
    setDocsHealthRunner(null);
    runner.stop();
    forget();
  }
}

async function walkAll(db: SpyglassDatabase): Promise<Walked> {
  const all = (sql: string): string[] => db.instance.query(sql).values().map(([v]) => String(v));
  const read = async (path: string): Promise<Response> => {
    for (let tries = 0; ; tries++) {
      const res = await apiRouter(new Request(`http://x${path}`), db.instance);
      if (res.status !== 202 || tries === 500) return res;
      await Bun.sleep(20);
    }
  };
  const ids: Ids = {
    talks: all('SELECT id FROM sessions'), turns: db.instance.query('SELECT DISTINCT session_id, turn_id FROM requests WHERE turn_id IS NOT NULL').values() as string[][],
    requests: all('SELECT id FROM requests'), found: all("SELECT request_id || CASE part WHEN 0 THEN '' ELSE '.' || part END FROM find_texts"), calls: all('SELECT id FROM proxy_requests'),
    prompts: all('SELECT hash FROM system_prompts'), edits: all('SELECT request_id FROM code_edits'), events: all('SELECT DISTINCT event_type FROM claude_events'),
    again: ((await (await read('/api/again')).json()) as { data: { rows: Array<{ id: string }> } }).data.rows.map((r) => r.id),
    steps: db.instance.query(`SELECT session_id, id, timestamp FROM requests WHERE type = 'tool_call'
      UNION ALL SELECT session_id, event_id, timestamp FROM claude_events WHERE event_type = 'PostToolUseFailure'`).values() as string[][],
    tools: all('SELECT id FROM sessions').flatMap((talk) => getTalkTools(db.instance, talk).tools.map(({ key }) => [talk, key])),
    docs: all('SELECT id FROM meta_documents'), docTalks: all("SELECT id FROM sessions WHERE id LIKE 'docs-%'"),
    flows: ((await (await read('/api/docs-health/flow')).json()) as { data: { edges: Array<{ key: string }> } }).data.edges.map((edge) => edge.key),
  };
  const out: Walked = { left: [], silent: [], hid: new Set(), asked: 0 };
  for (const [route, make] of Object.entries(ROUTES)) {
    if ('skip' in make) continue;
    let ok = false;
    for (const one of make(ids)) {
      out.asked++;
      const res = await read(pathOf(route, one));
      const text = await res.text();
      ok ||= res.status === 200;
      if (text.includes('[가림]')) out.hid.add(route);
      if (probe.left(text) === null) continue;
      visit(JSON.parse(text), '', (at, left) => { if (out.left.length < probe.most) out.left.push(`${route} · ${at} · ${left}`); });
    }
    if (!ok) out.silent.push(route);
  }
  return out;
}

/** 「a/turns/b?x=1」을 「*」 자리에 넣는다. 물음표 뒤는 주소의 끝으로 간다. */
function pathOf(route: string, one: string): string {
  const star = route.indexOf('*');
  if (star < 0) return route + one;
  const [id, query] = one.split('?');
  return route.slice(0, star) + id + route.slice(route.lastIndexOf('*') + 1) + (query ? `?${query}` : '');
}

function visit(value: unknown, at: string, found: (at: string, left: string) => void): void {
  if (typeof value === 'string') { const left = probe.left(value); if (left !== null) found(at, left); return; }
  if (Array.isArray(value)) value.forEach((v) => visit(v, `${at}[]`, found));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { visit(k, `${at} 의 칸 이름`, found); visit(v, `${at}.${k}`, found); }
}

export const clear = (dir: string): void => rmSync(dir, { recursive: true, force: true });
