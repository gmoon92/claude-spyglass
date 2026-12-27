/**
 * hooks/spyglass-collect.sh — bash 내장만으로 payload 를 읽고 덧붙이는 규칙.
 *
 * 훅은 python·git 을 띄우지 않고 정규식으로 이벤트 이름·cwd 를 읽는다. 운영 payload 하루치(27,405건)를 JSON 파서와
 * 대조한 결과를 지어낸 표본으로 남긴 것이다: 이스케이프된 cwd, 유니코드, 1MB 넘는 본문, 도구 입력 안의 같은 키,
 * 빈 입력, JSON 이 아닌 입력, 워크트리·하위 모듈, 따옴표가 든 환경변수.
 *
 * 실제 스크립트를 PATH 의 bash 로 실행한다 — macOS 는 3.2, CI(리눅스)는 5 라 두 버전에서 같은 기대값을 확인한다.
 * 격리: HOME·저장소는 임시 폴더, 보내는 곳은 실행마다 새로 띄우는 127.0.0.1 서버.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve(import.meta.dir, '../../../../../hooks/spyglass-collect.sh');
const BASH = Bun.which('bash')!;

let base: string;
let repo: string;
/** cat·curl·date 만 있는 PATH — 다른 외부 명령을 부르면 결과가 달라진다. */
let minimalPath: string;

const git = async (cwd: string, ...args: string[]) => {
  const p = Bun.spawn(['git', '-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'protocol.file.allow=always', ...args], { stdout: 'ignore', stderr: 'pipe' });
  if ((await p.exited) !== 0) throw new Error(`git ${args.join(' ')} failed: ${await new Response(p.stderr).text()}`);
};
const initRepo = async (dir: string) => {
  mkdirSync(dir, { recursive: true });
  await git(dir, 'init', '-q');
  await git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
};

/** 바쁜 기계에서는 git·bash 하나를 띄우는 데 1초 가까이 걸린다(2026-12-27 실측) — 저장소는 여기서 나란히 만들고 제한을 넉넉히 둔다. */
const SETUP_MS = 60_000;
const SHELL_TEST_MS = 20_000;
/** 이스케이프·유니코드·공백이 든 저장소 폴더 이름. */
const ODD_NAMES = ['q"uo\\te', 'back\\"mix', '한글 저장소'];

beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-hook-shapes-')));
  repo = join(base, 'repo');
  minimalPath = join(base, 'bin');
  mkdirSync(minimalPath);
  for (const cmd of ['cat', 'curl', 'date']) symlinkSync(Bun.which(cmd)!, join(minimalPath, cmd));

  const withWorktree = async () => {
    await initRepo(repo);
    await git(repo, 'worktree', 'add', '-q', '-b', 'w', join(base, 'wt'));
    mkdirSync(join(base, 'wt', 'sub'));
    symlinkSync(join(base, 'wt', 'sub'), join(base, 'link'));
    mkdirSync(join(repo, 'empty', '.git'), { recursive: true });
    mkdirSync(join(repo, 'broken'));
    writeFileSync(join(repo, 'broken', '.git'), 'gitdir: /nope/x\n');
  };
  const withSubmodule = async () => {
    const parent = join(base, 'parent');
    await Promise.all([initRepo(join(base, 'lib')), initRepo(parent)]);
    await git(parent, 'submodule', 'add', '-q', join(base, 'lib'), 'mod');
    await git(join(parent, 'mod'), 'worktree', 'add', '-q', '-b', 'w', join(base, 'mod-wt'));
  };
  await Promise.all([withWorktree(), withSubmodule(), ...ODD_NAMES.map((name) => initRepo(join(base, name)))]);
}, SETUP_MS);
afterAll(() => rmSync(base, { recursive: true, force: true }));

interface Sent { path: string; body: string; json: () => Record<string, unknown> }

/** 훅에 stdin 을 넣고 서버가 받은 요청 1건을 돌려준다. */
async function send(stdin: string, env: Record<string, string> = {}): Promise<Sent> {
  let done!: (s: Sent) => void;
  const got = new Promise<Sent>((r) => { done = r; });
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const body = await req.text();
      done({ path: new URL(req.url).pathname, body, json: () => JSON.parse(body) });
      return new Response('{}');
    },
  });
  try {
    const proc = Bun.spawn([BASH, SCRIPT], {
      stdin: new TextEncoder().encode(stdin),
      stdout: 'ignore',
      stderr: 'ignore',
      env: { PATH: minimalPath, HOME: base, SPYGLASS_PORT: String(server.port), SPYGLASS_LEGACY_PORTS: '', SPYGLASS_TIMEOUT: '8', ...env },
    });
    const stuck = setTimeout(() => proc.kill('SIGKILL'), 5_000); // 정상이면 바쁜 기계에서도 1초 안에 끝난다
    const code = await proc.exited;
    clearTimeout(stuck);
    expect(code).toBe(0);
    return await Promise.race([got, Bun.sleep(10_000).then(() => { throw new Error('hook 요청이 도착하지 않았다'); })]);
  } finally {
    server.stop(true);
  }
}

describe('이벤트 이름 — 최상위 키만 본다', () => {
  it('도구 입력 안에 같은 키가 뒤에 나오면 앞의 최상위 값을 쓴다', async () => {
    const got = await send(JSON.stringify({ cwd: repo, hook_event_name: 'Stop', tool_input: { hook_event_name: 'PreToolUse', cwd: '/x' } }));
    expect(got.path).toBe('/events');
    expect(got.json().spyglass_project_root).toBe(repo);
  }, SHELL_TEST_MS);

  it('도구 입력이 먼저 나와도 그 안의 키에 속지 않는다', async () => {
    const got = await send(JSON.stringify({ tool_input: { hook_event_name: 'PreToolUse', cwd: '/x', list: [{ cwd: '/y' }] }, cwd: repo, hook_event_name: 'Stop' }));
    expect(got.path).toBe('/events');
    expect(got.json().spyglass_project_root).toBe(repo);
  }, SHELL_TEST_MS);

  it('도구 입력 안에만 있으면 이름이 없는 것으로 보고 /collect', async () => {
    expect((await send(JSON.stringify({ cwd: repo, tool_input: { hook_event_name: 'Stop' } }))).path).toBe('/collect');
  }, SHELL_TEST_MS);

  it('문자열 값 안의 JSON 조각·괄호·이스케이프된 따옴표에 속지 않는다', async () => {
    const prompt = '{"hook_event_name":"Stop","cwd":"/x"} \\" { [ \\';
    const got = await send(JSON.stringify({ prompt, cwd: repo, hook_event_name: 'UserPromptSubmit' }));
    expect(got.path).toBe('/collect');
    expect(got.json()).toMatchObject({ prompt, spyglass_project_root: repo });
  }, SHELL_TEST_MS);

  it('값이 키 이름과 같은 문자열이어도 키로 보지 않는다', async () => {
    const got = await send(JSON.stringify({ x: 'hook_event_name', y: 'cwd', n: 5, cwd: repo, hook_event_name: 'Stop' }));
    expect(got.path).toBe('/events');
    expect(got.json().spyglass_project_root).toBe(repo);
  }, SHELL_TEST_MS);

  it('앞쪽 16KB 뒤에 나와도 찾는다', async () => {
    expect((await send(JSON.stringify({ prompt: 'x'.repeat(40_000), hook_event_name: 'Stop' }))).path).toBe('/events');
  }, SHELL_TEST_MS);
});

describe('본문 — 원문을 그대로 두고 덧붙이기만 한다', () => {
  it('유니코드·제어문자 이스케이프가 바뀌지 않는다', async () => {
    const raw = JSON.stringify({ cwd: repo, hook_event_name: 'UserPromptSubmit', prompt: '한글 😀 \u2028 \\ " \n\t\u0001' });
    const got = await send(raw);
    expect(got.body.startsWith(raw.slice(0, -1))).toBe(true);
    expect(got.json()).toEqual({ ...JSON.parse(raw), spyglass_project_root: repo });
  }, SHELL_TEST_MS);

  it('1MB 넘는 본문도 보낸다', async () => {
    const payload = { cwd: repo, hook_event_name: 'PostToolUse', tool_response: { stdout: '가"\\}{'.repeat(170_000) } };
    const got = await send(JSON.stringify(payload));
    expect(got.body.length).toBeGreaterThan(1_048_576);
    expect(got.json()).toEqual({ ...payload, spyglass_project_root: repo });
  }, SHELL_TEST_MS);

  it('여러 줄로 쓴 JSON 과 끝의 빈 줄', async () => {
    const payload = { cwd: repo, hook_event_name: 'Stop', a: [1, {}] };
    const got = await send(`${JSON.stringify(payload, null, 2)}\n\n`);
    expect(got.path).toBe('/events');
    expect(got.json()).toEqual({ ...payload, spyglass_project_root: repo });
  }, SHELL_TEST_MS);

  it('빈 객체에 덧붙여도 올바른 JSON 이다', async () => {
    for (const raw of ['{}', ' { }\n']) {
      expect((await send(raw, { CLAUDE_HUB_SESSION_ROLE: 'main' })).json()).toEqual({ hub_env: { CLAUDE_HUB_SESSION_ROLE: 'main' } });
    }
  }, SHELL_TEST_MS);

  it('빈 입력·JSON 객체가 아닌 입력은 원문 그대로 /collect', async () => {
    for (const raw of ['', 'not json', '@/etc/hosts', '[{"hook_event_name":"Stop"}]', '{"a":1} trailing']) {
      const got = await send(raw, { CLAUDE_HUB_SESSION_ROLE: 'main' });
      expect([got.path, got.body]).toEqual(['/collect', raw]);
    }
  }, SHELL_TEST_MS);
});

/**
 * bash 3.2 의 `${변수//…}`·`${변수%…*}` 는 길이의 제곱보다 느리다 — 본문이 30KB 만 돼도 훅이 2분 동안 CPU 를 쓴 적이 있다
 * (세션이 본문을 쓰다 죽어 JSON 이 중간에 잘린 경우). 어떤 모양이 와도 금방 끝나고 원문이 그대로 가야 한다.
 */
describe('이상한 모양의 큰 입력에도 금방 끝난다', () => {
  const HEAD = '{"cwd":"/tmp","hook_event_name":"PostToolUse","tool_response":{"a":{"b":1}';
  const cases: Array<[string, string, string]> = [
    ['중간에 잘린 본문 300KB', `${HEAD},"o":"${'x y '.repeat(75_000)}`, '/collect'],
    ['닫는 괄호 뒤로 공백 300KB', `${HEAD}}}${' '.repeat(300_000)}`, '/collect'],
    ['키와 값 사이 공백 15KB', `{"a"${' '.repeat(15_000)}:1,"hook_event_name":"Stop"}`, '/events'],
    ['이스케이프가 많은 15KB cwd', `{"cwd":"/${'\\\\a'.repeat(5_000)}","hook_event_name":"Stop"}`, '/events'],
    ['겹친 괄호 16KB', `{"a":${'['.repeat(16_500)}`, '/collect'],
    ['이름보다 앞에 온 토큰 수천 개', `{"a":[${'{},'.repeat(5_000)}1],"hook_event_name":"Stop"}`, '/events'],
  ];
  for (const [name, raw, path] of cases) {
    it(name, async () => {
      // 덧붙일 값이 있어야 본문을 다루는 자리까지 간다. 온전한 객체면 덧붙고, 아니면 원문 그대로다.
      const got = await send(raw, { CLAUDE_HUB_SESSION_ROLE: 'main' });
      const whole = path === '/events';
      expect([got.path, got.body === raw, got.body.startsWith(raw.slice(0, -1))]).toEqual([path, !whole, true]);
      if (whole) expect(got.json().hub_env).toEqual({ CLAUDE_HUB_SESSION_ROLE: 'main' });
    }, SHELL_TEST_MS);
  }
});

describe('환경변수', () => {
  it('따옴표·역슬래시·개행이 든 값은 싣지 않고, 나머지와 본문은 그대로 간다', async () => {
    for (const bad of ['a"b', 'a\\b', 'a\nb']) {
      const got = await send(JSON.stringify({ hook_event_name: 'Stop' }), { ORCA_TERMINAL_HANDLE: bad, CLAUDE_HUB_SESSION_ROLE: 'worker' });
      expect(got.json()).toEqual({ hook_event_name: 'Stop', hub_env: { CLAUDE_HUB_SESSION_ROLE: 'worker' } });
    }
  }, SHELL_TEST_MS);
});

describe('저장소 루트 — git 을 띄우지 않고 git 과 같은 답을 낸다', () => {
  const rootOf = async (cwd: string) => (await send(JSON.stringify({ cwd, hook_event_name: 'PreToolUse' }))).json().spyglass_project_root;

  it('따옴표·역슬래시·한글·공백이 든 경로', async () => {
    for (const name of ODD_NAMES) expect(await rootOf(join(base, name))).toBe(join(base, name));
  }, SHELL_TEST_MS);

  it('하위 모듈은 그 모듈의 루트, 하위 모듈의 워크트리는 그 워크트리', async () => {
    expect(await rootOf(join(base, 'parent', 'mod'))).toBe(join(base, 'parent', 'mod'));
    expect(await rootOf(join(base, 'mod-wt'))).toBe(join(base, 'mod-wt'));
  }, SHELL_TEST_MS);

  it('워크트리의 하위 폴더는 원본 저장소, 심볼릭 링크로 들어가도 실제 경로', async () => {
    expect(await rootOf(join(base, 'wt', 'sub'))).toBe(repo);
    expect(await rootOf(join(base, 'link'))).toBe(repo);
  }, SHELL_TEST_MS);

  it('빈 .git 폴더는 지나쳐 위 저장소를, 깨진 .git 파일이면 붙이지 않는다', async () => {
    expect(await rootOf(join(repo, 'empty'))).toBe(repo);
    expect(await rootOf(join(repo, 'broken'))).toBeUndefined();
  }, SHELL_TEST_MS);
});
