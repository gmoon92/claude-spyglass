/**
 * 실린 지침 문서의 판 남기기 — 어느 판인지 확실할 때만 해시를 남기는 규칙을 실제 파일로 고정한다.
 * mtime·ctime 은 마음대로 되돌릴 수 없어, 파일 대신 실린 시각을 옮긴다(BEFORE: 파일보다 먼저 실림, AFTER: 나중에 실림).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncCwdInBackground } from '@spyglass/meta-docs';
import { SpyglassDatabase, listDocLoads, upsertMetaDocument, type DocLoadRow } from '@spyglass/storage';
import { eventsCollectHandler } from '../../events';
import { awaitInFlight } from '../../runtime/in-flight';
import { dispatchHookEvent } from '../dispatcher';
import { docPathsInCommand, matchOutput, recordDocReads, recordInstructionLoad } from '../doc-loads';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-doc-loads-')));
const BEFORE = Date.now() - 60_000;
const AFTER = Date.now() + 600_000;
const DOC = '# 규칙\n\n- 첫째 규칙은 스무 글자가 넘는 긴 문장으로 적는다\n- 둘째 규칙도 마찬가지로 길게 적어 둔다\n- 셋째 규칙이 마지막이다\n- 넷째는 덤이다\n';
const NEXT = DOC.replace('넷째는 덤이다', '넷째를 고쳤다');
const PART = DOC.split('\n').slice(1, 5).join('\n');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
let db: SpyglassDatabase;
let seq = 0;

beforeAll(() => { db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true }); });
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

const write = (name: string, text = DOC): string => {
  const path = join(TMP, name);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const rowsOf = async (ref: string): Promise<DocLoadRow[]> => {
  expect(await awaitInFlight(15_000)).toBe(true);
  return listDocLoads(db.instance, 0, AFTER + 1).filter((r) => r.ref_id === ref);
};
const load = (file_path: string, at: number): string => {
  const event_id = `e${++seq}`;
  recordInstructionLoad(db.instance, { event_id, session_id: 's', agent_id: 'sub-1', cwd: TMP, timestamp: at }, { file_path });
  return event_id;
};
const tool = (tool_name: string, tool_input: object, tool_response: unknown, at: number, cwd = TMP, duration = 5): string => {
  const tool_use_id = `t${++seq}`;
  recordDocReads(db.instance, { hook_event_name: 'PostToolUse', session_id: 's', cwd, tool_name, tool_use_id, tool_input: tool_input as never, tool_response }, at, duration);
  return tool_use_id;
};
const read = (path: string, content: string, at: number, startLine = 1, numLines = 7) =>
  tool('Read', { file_path: path }, { type: 'text', file: { filePath: path, content, startLine, numLines, totalLines: 7 } }, at);
const bash = (command: string, stdout: string, at: number, cwd = TMP, duration = 5) => tool('Bash', { command }, { stdout, stderr: '' }, at, cwd, duration);

describe('InstructionsLoaded', () => {
  it('실린 뒤 바뀌지 않은 파일은 파일 전체 해시를 남긴다', async () => {
    expect(await rowsOf(load(write('a.md'), AFTER))).toMatchObject([
      { source: 'instructions', agent_id: 'sub-1', file_path: join(TMP, 'a.md'), content_hash: sha(DOC), bytes: Buffer.byteLength(DOC), status: 'ok', part: 'full' },
    ]);
  });

  it('실린 뒤에 바뀐 파일은 해시를 비운다', async () => {
    expect(await rowsOf(load(write('b.md'), BEFORE))).toMatchObject([{ status: 'changed', content_hash: null }]);
  });

  it('시각이 바뀌었어도 전에 실렸던 판과 내용이 같으면 그 판이다. 내용이 다르면 모른다', async () => {
    const path = write('c.md');
    await rowsOf(load(path, AFTER));
    write('c.md');
    expect(await rowsOf(load(path, BEFORE))).toMatchObject([{ status: 'ok', content_hash: sha(DOC) }]);
    write('c.md', `${DOC}- 새 규칙\n`);
    expect(await rowsOf(load(path, BEFORE))).toMatchObject([{ status: 'changed', content_hash: null }]);
  });

  it('없는 파일은 missing, 너무 큰 파일은 skipped, .md 가 아니면 남기지 않는다', async () => {
    expect(await rowsOf(load(join(TMP, 'none.md'), AFTER))).toMatchObject([{ status: 'missing' }]);
    expect(await rowsOf(load(write('big.md', 'x'.repeat(1024 * 1024 + 1)), AFTER))).toMatchObject([{ status: 'skipped' }]);
    expect(await rowsOf(load(write('a.txt'), AFTER))).toEqual([]);
  });

  it('폴더 권한으로 막힌 파일은 없는 파일과 가른다', async () => {
    const path = write('locked/a.md');
    chmodSync(join(TMP, 'locked'), 0);
    const ref = load(path, AFTER);
    const rows = await rowsOf(ref);
    chmodSync(join(TMP, 'locked'), 0o755);
    expect(rows).toMatchObject([{ status: 'unreadable', file_path: path }]);
  });

  it('열기를 거부당하면 다시 해 보고, 기다리는 동안 바뀐 파일은 changed, 사라진 파일은 missing 이다', async () => {
    const [denied, changed, gone] = ['denied', 'changed', 'gone'].map((n) => write(`${n}.md`));
    for (const path of [denied, changed, gone]) chmodSync(path, 0);
    const refs = [denied, changed, gone].map((path) => load(path, AFTER));
    await new Promise((ok) => setTimeout(ok, 300));
    chmodSync(changed, 0o644);
    write('changed.md', NEXT);
    rmSync(gone);
    expect(await rowsOf(refs[0])).toMatchObject([{ status: 'unreadable', content_hash: null }]);
    expect(await rowsOf(refs[1])).toMatchObject([{ status: 'changed', content_hash: null }]);
    expect(await rowsOf(refs[2])).toMatchObject([{ status: 'missing', content_hash: null }]);
  }, 20_000);

  it('거부당한 파일이 많아도 뒤에 선 문서가 그 재시도를 기다리지 않는다', async () => {
    const denied = Array.from({ length: 6 }, (_, i) => write(`many/${i}.md`));
    for (const path of denied) chmodSync(path, 0);
    const refs = denied.map((path) => load(path, AFTER));
    const last = load(write('many/ok.md'), AFTER);
    const saved = () => listDocLoads(db.instance, 0, AFTER + 1).filter((r) => r.ref_id === last);
    for (let i = 0; i < 30 && saved().length === 0; i++) await new Promise((ok) => setTimeout(ok, 30));
    expect(saved()).toMatchObject([{ status: 'ok' }]);
    for (const ref of refs) expect(await rowsOf(ref)).toMatchObject([{ status: 'unreadable' }]);
  }, 20_000);
});

describe('Read', () => {
  it('파일 전체를 읽은 글이 파일과 글자까지 같으면 시각과 상관없이 그 판이다', async () => {
    expect(await rowsOf(read(write('r1.md'), DOC, BEFORE))).toMatchObject([{ source: 'read', status: 'ok', part: 'full', content_hash: sha(DOC) }]);
  });

  it('일부만 읽었으면 partial 이고, 그 뒤 바뀐 파일이면 읽은 줄이 맞아도 판을 모른다', async () => {
    const path = write('r2.md');
    expect(await rowsOf(read(path, PART, BEFORE, 2, 4))).toMatchObject([{ status: 'changed', part: 'partial', content_hash: null }]);
    expect(await rowsOf(read(path, PART, AFTER, 2, 4))).toMatchObject([{ status: 'ok', part: 'partial', content_hash: sha(DOC) }]);
  });

  it('읽은 글과 파일이 다르면 시각이 멀쩡해 보여도 판을 모른다(훅이 늦게 온 경우). 이미 아는 파일이어도 같다', async () => {
    const path = write('r3.md', NEXT);
    expect(await rowsOf(read(path, DOC, AFTER))).toMatchObject([{ status: 'changed', part: 'full', content_hash: null }]);
    expect(await rowsOf(load(path, AFTER))).toMatchObject([{ status: 'ok', content_hash: sha(NEXT) }]);
    expect(await rowsOf(read(path, DOC, AFTER))).toMatchObject([{ status: 'changed', content_hash: null }]);
    expect(await rowsOf(read(path, NEXT, AFTER))).toMatchObject([{ status: 'ok', content_hash: sha(NEXT) }]);
  });

  it('일부만 읽었을 때도 그 자리의 줄이 다르면 판을 모른다', async () => {
    const path = write('r4.md', `새 첫 줄\n${DOC}`);
    expect(await rowsOf(read(path, PART, AFTER, 2, 4))).toMatchObject([{ status: 'changed', part: 'partial', content_hash: null }]);
  });

  it('읽은 뒤 끝 줄을 지운 파일은 읽은 글 안에 다 들어 있어도 그 판이 아니다', async () => {
    const path = write('r5.md', DOC.split('\n').slice(0, 5).join('\n'));
    expect(await rowsOf(read(path, DOC, BEFORE))).toMatchObject([{ status: 'changed', content_hash: null }]);
    expect(await rowsOf(read(path, DOC, AFTER))).toMatchObject([{ status: 'changed', content_hash: null }]);
  });

  it('줄바꿈 방식만 다른 것은 실리기 전부터 그대로인 파일일 때만 같은 글로 본다', async () => {
    const crlf = DOC.replace(/\n/g, '\r\n');
    expect(await rowsOf(read(write('r6.md', crlf), DOC, AFTER))).toMatchObject([{ status: 'ok', content_hash: sha(crlf) }]);
    expect(await rowsOf(read(write('r7.md', crlf), DOC, BEFORE))).toMatchObject([{ status: 'changed', content_hash: null }]);
  });
});

describe('Bash', () => {
  it('출력에 있는 만큼만 읽은 것으로 본다', async () => {
    const path = write('sh/x.md');
    expect(await rowsOf(bash(`cat ${path}`, `머리\n${DOC}꼬리`, AFTER))).toMatchObject([{ source: 'bash', status: 'ok', part: 'full', content_hash: sha(DOC) }]);
    expect(await rowsOf(bash(`sed -n 2,5p ${path}`, PART, AFTER))).toMatchObject([{ status: 'ok', part: 'partial', content_hash: sha(DOC) }]);
    expect(await rowsOf(bash(`cat ${path} | wc -l`, '7', AFTER))).toMatchObject([{ status: 'unmatched', part: null, content_hash: null }]);
  });

  it('출력에 문서가 다 들어 있어도 그사이 바뀐 파일이면 판을 모른다 — 끝 줄을 지운 판도 출력 안에 들어 있다', async () => {
    const path = write('sh/cut.md', DOC.split('\n').slice(0, 5).join('\n'));
    expect(await rowsOf(bash(`cat ${path}`, DOC, BEFORE))).toMatchObject([{ status: 'changed', part: 'full', content_hash: null }]);
  });

  it('오래 걸린 명령이 도는 동안 바뀐 파일은 판을 모른다. 걸린 시간을 모르면 언제 읽었는지도 모른다', async () => {
    const path = write('sh/slow.md', NEXT);
    const command = `cat ${path} && sleep 900`;
    expect(await rowsOf(bash(command, DOC, AFTER, TMP, AFTER - BEFORE))).toMatchObject([{ status: 'changed', part: 'partial', content_hash: null, loaded_at: AFTER }]);
    expect(await rowsOf(bash(command, DOC, AFTER, TMP, 0))).toMatchObject([{ status: 'changed', content_hash: null }]);
    expect(await rowsOf(bash(command, NEXT, AFTER, TMP, 5_000))).toMatchObject([{ status: 'ok', content_hash: sha(NEXT) }]);
  });

  it('cd 로 옮긴 폴더의 문서만 본다 — 그 문서가 안 맞거나 없어도 다른 폴더의 같은 이름으로 넘어가지 않는다', async () => {
    write('same.md');
    write('sh/same.md', NEXT);
    write('sh/y.md');
    write('only-here.md');
    const inSh = (word: string) => join(TMP, 'sh', word);
    expect(await rowsOf(bash('cd sh && head -50 y.md', DOC, AFTER))).toMatchObject([{ status: 'ok', file_path: inSh('y.md') }]);
    expect(await rowsOf(bash('cd sh && head -5 same.md', PART, BEFORE))).toMatchObject([{ status: 'changed', file_path: inSh('same.md') }]);
    expect(await rowsOf(bash('cd sh && cat same.md', '다른 글', AFTER))).toMatchObject([{ status: 'unmatched', file_path: inSh('same.md') }]);
    expect(await rowsOf(bash('cd sh && cat only-here.md', DOC, AFTER))).toMatchObject([{ status: 'missing', file_path: inSh('only-here.md') }]);
  });

  it('어느 폴더인지 모르면 같은 이름의 문서가 있어도 unresolved 다', async () => {
    write('same.md');
    for (const command of ['cd "$W" && sed -n 1,5p same.md', 'cd wt-* && cat same.md', 'cat same.md; cd sh', 'cd .. && cat same.md', 'cd - && cat same.md']) {
      expect(await rowsOf(bash(command, DOC, AFTER))).toMatchObject([{ status: 'unresolved', file_path: 'same.md', content_hash: null }]);
    }
  });

  it.each([
    // 훅의 cwd 는 명령이 끝난 뒤의 폴더일 때도, 시작한 폴더일 때도 있다.
    ['cd sub && cat a.md', '/w', '/w/sub/a.md'],
    ['cd sub && cat a.md', '/w/sub', '/w/sub/a.md'],
    ['cd /x/ && cd y && cat a.md', '/w', '/x/y/a.md'],
    ['(cd sub && ls); cat a.md', '/w', '/w/a.md'],
    ['(cd sub; cat a.md)', '/w', '/w/sub/a.md'],
    ['cd "$W"; cd /x; cat a.md', '/w', '/x/a.md'],
    ['cd "$W"; cat /x/a.md', '/w', '/x/a.md'],
    ['cd /x; cd "$W"; cat a.md', '/w', null],
    ['cat a.md', '/w', '/w/a.md'],
  ])('폴더 정하기 %p (cwd %p)', (command, cwd, path) => expect(docPathsInCommand(command, cwd)).toEqual([{ word: expect.any(String), path }]));

  it.each([
    ["cat > /w/a.md <<'E'\ncat /w/b.md\nE\nls", []],
    ['cat "$D/a.md" /w/*.md', []],
    ['git add /w/a.md; grep -n x /w/b.md', []],
    ["cd /x; sed -n '1,5p' /w/a.md | head; tail '/w/b c.md' ~/n.txt", ['/w/a.md', '/w/b c.md']],
    ["sed -n '/^## A/,/^## B/p;/x|y/q' /w/a.md", ['/w/a.md']],
    ['cat /w/a.md \\\n  /w/b.md', ['/w/a.md', '/w/b.md']],
    ['cat /w/a.md\\\n  /w/b.md', ['/w/a.md', '/w/b.md']],
    ['for i in 1; do cat /w/a.md; done; if true; then X=1 cat /w/b.md; fi; { cat /w/c.md; }', ['/w/a.md', '/w/b.md', '/w/c.md']],
    ["ls # don't cat /w/x.md\ncat /w/a.md > /w/out.md", ['/w/a.md']],
    ['cat "/w/a.md', []],
    ['cat a.md a.md 2>/dev/null; cat b.md', ['a.md', 'b.md']],
  ])('경로 뽑기 %p', (command, words) => expect(docPathsInCommand(command, '/w').map((p) => p.word)).toEqual(words));

  it('짧은 줄만 같은 것은 내용이 있다고 보지 않고, 줄바꿈 방식은 가리지 않는다', () => {
    expect(matchOutput('a\n\nb\n다른 내용이 이어지는 문서', '첫 줄\na\n\nb\n')).toBeNull();
    expect(matchOutput(DOC.replace(/\n/g, '\r\n'), DOC)).toBe('full');
    expect(matchOutput('', '아무 출력')).toBeNull();
    expect(matchOutput('# A', '1\n# ABC\n')).toBeNull();
    expect(matchOutput('# A', '1\n# A\n')).toBe('full');
  });
});

it('빈 줄이나 닫지 않은 따옴표·heredoc 이 아주 많아도 경로 뽑기가 서버를 붙잡지 않는다', () => {
  for (const command of ['\n'.repeat(20_000), '<<A '.repeat(5_000), '"'.repeat(19_999), '9'.repeat(20_000), '('.repeat(20_000), "\\'".repeat(10_000)]) {
    const started = performance.now();
    docPathsInCommand(command, '/w');
    expect(performance.now() - started).toBeLessThan(100);
  }
});

describe('Skill', () => {
  it('카탈로그가 뒤에서 채워지는 중이면 나중에 다시 찾고, 그동안 뒤에 온 것을 막지 않는다', async () => {
    const project = join(TMP, 'fresh');
    mkdirSync(join(project, '.git'), { recursive: true });
    const file_path = write('fresh/.claude/skills/fresh-skill/SKILL.md');
    // 앞에 선 폴더가 많아 차례가 늦게 온다
    const ahead = Promise.all(Array.from({ length: 300 }, (_, i) => syncCwdInBackground(db.instance, join(TMP, `none${i}`))));
    const synced = syncCwdInBackground(db.instance, project);
    let isSynced = false;
    void synced.then(() => { isSynced = true; });
    const skills = [1, 2].map(() => tool('Skill', { skill: 'fresh-skill' }, { success: true }, AFTER, project));
    const after = load(write('after.md'), AFTER);
    while (!listDocLoads(db.instance, 0, AFTER + 1).some((r) => r.ref_id === after)) await Bun.sleep(5);
    expect(isSynced).toBe(false);
    await ahead;
    await synced;
    for (const ref of skills) expect(await rowsOf(ref)).toMatchObject([{ source: 'skill', status: 'ok', file_path, content_hash: sha(DOC) }]);
  });

  it('이름을 그 폴더의 스킬 파일로 풀고, 모르는 이름은 unresolved 다', async () => {
    const file_path = write('.claude/skills/demo/SKILL.md');
    const doc = { type: 'skill' as const, name: 'demo', description: null, user_invocable: true, frontmatter_json: null, seen_at: 1 };
    upsertMetaDocument(db.instance, { ...doc, source: 'projectSettings', source_root: TMP, file_path } as never);
    upsertMetaDocument(db.instance, { ...doc, source: 'projectSettings', source_root: `${TMP}-other`, file_path: '/other/SKILL.md' } as never);
    mkdirSync(join(TMP, 'deep'), { recursive: true });
    expect(await rowsOf(tool('Skill', { skill: 'demo' }, { success: true }, AFTER, join(TMP, 'deep')))).toMatchObject([{ source: 'skill', status: 'ok', file_path, content_hash: sha(DOC) }]);
    expect(await rowsOf(tool('Skill', { skill: 'nope' }, { success: true }, AFTER))).toMatchObject([{ status: 'unresolved', file_path: 'nope' }]);
  });
});

describe('훅 연결', () => {
  it('/events 의 InstructionsLoaded 와 PostToolUse 의 Read 가 기록된다', async () => {
    const path = write('wired.md');
    const res = await eventsCollectHandler(new Request('http://127.0.0.1/events', {
      method: 'POST', body: JSON.stringify({ hook_event_name: 'InstructionsLoaded', session_id: 'wired', cwd: TMP, file_path: path, load_reason: 'session_start' }),
    }), db.instance);
    const { event_id } = await res.json() as { event_id: string };
    expect(await rowsOf(event_id)).toMatchObject([{ source: 'instructions', session_id: 'wired', file_path: path }]);

    dispatchHookEvent({
      hook_event_name: 'PostToolUse', session_id: 'wired', cwd: TMP, tool_name: 'Read', tool_use_id: 'tu-wired', tool_input: { file_path: path },
      tool_response: { type: 'text', file: { filePath: path, content: DOC, startLine: 1, numLines: 7, totalLines: 7 } },
    }, { db: db.instance, now: Date.now(), projectName: 'p' });
    expect(await rowsOf('tu-wired')).toMatchObject([{ source: 'read', status: 'ok', content_hash: sha(DOC) }]);
  });

  it('Bash 는 걸린 시간까지 넘어가, 도는 동안 바뀌었을 수 있는 파일을 가른다', async () => {
    const run = (tool_use_id: string, path: string, duration_ms: number) => dispatchHookEvent({
      hook_event_name: 'PostToolUse', session_id: 'wired', cwd: TMP, tool_name: 'Bash', tool_use_id, tool_input: { command: `sed -n 2,5p ${path}` }, tool_response: { stdout: PART }, duration_ms,
    }, { db: db.instance, now: AFTER, projectName: 'p' });
    run('tu-quick', write('quick.md'), 5);
    run('tu-slow', write('slow.md'), AFTER - BEFORE);
    expect(await rowsOf('tu-quick')).toMatchObject([{ status: 'ok', part: 'partial' }]);
    expect(await rowsOf('tu-slow')).toMatchObject([{ status: 'changed', part: 'partial' }]);
  });
});
