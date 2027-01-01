/**
 * 「또」의 금 — 복사한 줄이 문서에 들어가면 저절로 서고, 부탁할 글은 물어서 서고, 되돌리면 사라지는가. 아무 파일이나 읽게 하지 않는가.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import * as realOs from 'node:os';
import { dirname, join } from 'node:path';
import type { AgainDocChoice, AgainOne, AgainResponse, AgainRow } from '@spyglass/types';
import { countWalls, createEvent, createRequest, createSession, marksOf, saveMark, SpyglassDatabase } from '@spyglass/storage';

let dir = '';
const realHomedir = realOs.homedir;
// 바꿔 둔 것은 뒤에 도는 시험 파일에도 남는다. 다 돌면 진짜 홈으로 돌려놓는다.
mock.module('node:os', () => ({ ...realOs, homedir: () => (dir ? join(dir, 'home') : realHomedir()) }));
afterAll(() => { dir = ''; });
const { apiRouter } = await import('../api');
const { WALL_LINES } = await import('../again/wall-lines');

const DAY = 86_400_000;
const GLOB = 'w.no-glob-match';
let db: SpyglassDatabase;
let root = '';

const file = (path: string): string => join(root, path);
/** 파일을 쓰고, 바뀐 때를 ago 밀리초 앞으로 둔다. */
const write = (path: string, text: string, ago = 0): string => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  const at = (Date.now() - ago) / 1000;
  utimesSync(path, at, at);
  return path;
};
const call = async <T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> => {
  const res = await apiRouter(new Request(`http://x/api/again${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), db.instance);
  return { status: res.status, data: ((await res.json()) as { data: T }).data };
};
const look = async (): Promise<unknown> => (await call('POST', '/look')).data.changed;
const row = async (id = GLOB): Promise<AgainRow> => (await call<AgainResponse>('GET', '')).data.rows.find((r) => r.id === id)!;
/** 사흘, 세 대화에서 막힌다. */
const stuck = (error: string, cwd: string): void => {
  for (let d = 1; d <= 3; d++) {
    createEvent(db.instance, {
      event_id: `${error}${d}`, event_type: 'PostToolUseFailure', session_id: `${cwd}-${d}`, cwd, timestamp: Date.now() - d * DAY,
      payload: JSON.stringify({ tool_name: 'Bash', error: `Exit code 1\n${error}`, tool_input: { command: 'x' } }),
    });
  }
  while (!countWalls(db.instance));
};

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(realOs.tmpdir(), 'again-door-')));
  root = join(dir, 'home', 'shop');
  mkdirSync(file('.git/worktrees/fix'), { recursive: true });
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  write(file('CLAUDE.md'), '# 가게', DAY);
  write(file('.claude/rules/shell.md'), '# 셸', DAY);
  write(join(dir, 'home/.claude/CLAUDE.md'), '# 모두', DAY);
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

it('나온 때마다 그 대화의 이름을 준다. 사람이 한 말이 없으면 null', async () => {
  stuck('zsh: no matches found: *.ts', root);
  const talk = `${root}-1`;
  createSession(db.instance, { id: talk, project_name: 'shop', started_at: Date.now() - DAY });
  createRequest(db.instance, { id: 'p1', session_id: talk, timestamp: Date.now() - DAY, type: 'prompt', preview: '가격표를 고쳐 줘', prompt_origin: 'human' });
  const { hits } = (await call<AgainOne>('GET', `/one?id=${GLOB}`)).data;
  expect(hits.map((h) => h.name)).toEqual(['가격표를 고쳐 줘', null, null]);
  expect(hits[0]!.alias_no).toBeNumber();
});

describe('넣을 줄', () => {
  beforeEach(() => stuck('zsh: no matches found: *.ts', root));

  it('다른 말로, 줄을 바꿔 넣어도 찾아 금을 긋고, 되돌리면 같은 줄로 다시 서지 않는다', async () => {
    const [ko, en] = WALL_LINES['no-glob-match'] as [string, string];
    expect((await call('POST', '/copied', { id: GLOB, line: ko })).status).toBe(200);
    expect(await look()).toBe(false);
    expect(await row()).toMatchObject({ copied: { line: ko }, door_at: null });
    const rule = write(file('.claude/rules/shell.md'), `# 셸\n\n- ${en.replace('. ', '.\n  ')}\n`);
    expect(await look()).toBe(true);
    expect(await row()).toMatchObject({ door: 29, door_at: { how: 'copied', exact: true, line: ko, doc: { name: 'shell.md', path: rule } } });
    expect((await call('DELETE', `/door?id=${GLOB}`)).data).toEqual({ deleted: true });
    expect(await look()).toBe(false);
    expect(await row()).toMatchObject({ door: null, door_at: null, copied: null });
  });

  it('복사하기 전부터 있던 줄이면 들어간 날을 안다고 하지 않는다', async () => {
    const [line] = WALL_LINES['no-glob-match']!;
    write(file('CLAUDE.md'), line!, 3 * DAY);
    await call('POST', '/copied', { id: GLOB, line });
    expect(await look()).toBe(true);
    expect((await row()).door_at).toMatchObject({ exact: false });
  });

  it('문구가 문서에 남아 있으면 다시 복사해도 처음 들어간 날 그대로고, 지웠다가 다시 넣으면 그날로 선다', async () => {
    const [line] = WALL_LINES['no-glob-match'] as [string];
    const rule = write(file('CLAUDE.md'), line, 9 * DAY);
    const foundAt = Date.now() - 9 * DAY;
    saveMark(db.instance, GLOB, { copiedAt: foundAt - 1, how: 'copied', line, prints: {}, docPath: rule, foundAt, exact: true });
    const before = (await row()).door_at;

    await call('POST', '/copied', { id: GLOB, line });
    write(rule, `${line}\n\n- 다른 줄`);
    expect(await look()).toBe(false);
    expect((await row()).door_at).toEqual(before);

    write(rule, '- 다른 줄');
    await call('POST', '/copied', { id: GLOB, line });
    expect(await look()).toBe(false);
    write(rule, line);
    expect(await look()).toBe(true);
    expect(await row()).toMatchObject({ door: 29, door_at: { exact: true } });
  });

  it('적어 두는 줄에서도 키는 가린다', async () => {
    const key = `sk-ant-api03-${'Zq7'.repeat(12)}`;
    await call('POST', '/copied', { id: GLOB, line: `TOKEN=${key} 를 쓴다` });
    expect(marksOf(db.instance).get(GLOB)![0]!.line).not.toContain('Zq7');
  });
});

describe('부탁할 글', () => {
  const SED = 'sed: illegal option -- z';
  let id = '';
  /** 작업 복사본에서 돈 대화다. */
  beforeEach(async () => {
    const copy = join(dir, 'home', 'shop-fix');
    write(join(copy, '.git'), `gitdir: ${file('.git/worktrees/fix')}\n`);
    write(file('.git/worktrees/fix/commondir'), '../..\n');
    write(join(copy, 'CLAUDE.md'), '# 복사본', DAY);
    stuck(SED, copy);
    id = (await call<AgainResponse>('GET', '')).data.rows[0]!.id;
  });

  it('복사한 뒤 바뀐 본래 저장소의 문서를 하나씩 묻고, 맞다고 해야 금이 선다', async () => {
    await call('POST', '/copied', { id, line: null });
    expect(await look()).toBe(false);
    write(join(dir, 'home/shop-fix/CLAUDE.md'), '# 복사본을 고침');
    expect(await look()).toBe(false);
    const claude = write(file('CLAUDE.md'), '# 가게를 고침');
    const rule = write(file('.claude/rules/new.md'), '# 새 규칙');
    expect(await look()).toBe(true);
    expect(await row(id)).toMatchObject({ door_at: null, maybe: { doc: { path: claude } } });
    expect((await call('POST', '/not-doc', { id, doc: rule })).status).toBe(400);
    expect((await call('POST', '/not-doc', { id, doc: claude })).data).toEqual({ changed: true });
    expect((await row(id)).maybe).toMatchObject({ doc: { path: rule } });
    const day = new Date().toLocaleDateString('sv');
    await call('POST', '/door', { id, doc: rule, day });
    expect(await row(id)).toMatchObject({ maybe: null, door_at: { how: 'confirmed', day, line: null, doc: { path: rule } } });
  });

  it('아님이라고 한 문서는 또 바뀌어야 다시 묻는다', async () => {
    await call('POST', '/copied', { id, line: null });
    const doc = write(file('CLAUDE.md'), '# 가게를 고침');
    await look();
    expect((await call('POST', '/not-doc', { id, doc })).data).toEqual({ changed: false });
    expect((await row(id)).maybe).toBeNull();
    write(doc, '# 가게를 또 고침');
    expect(await look()).toBe(true);
    expect((await row(id)).maybe).toMatchObject({ doc: { path: doc } });
  });
});

describe('사람이 고르기', () => {
  beforeEach(() => stuck('zsh: no matches found: *.ts', root));

  it('요즘 바뀐 것부터 보여 주고, 고른 날에 금을 긋고 되돌린다', async () => {
    write(file('.claude/rules/shell.md'), '# 셸', 1000);
    const { data } = await call<AgainDocChoice[]>('GET', `/docs?id=${GLOB}`);
    expect(data.map((d) => d.path)).toEqual([file('.claude/rules/shell.md'), ...data.slice(1).map((d) => d.path)]);
    expect(data).toHaveLength(3);
    const day = new Date(Date.now() - 2 * DAY).toLocaleDateString('sv');
    await call('POST', '/door', { id: GLOB, doc: data[0]!.path, day });
    expect(await row()).toMatchObject({ door: 27, door_at: { how: 'picked', day, exact: true } });
    await call('DELETE', `/door?id=${GLOB}`);
    expect((await row()).door_at).toBeNull();
  });

  it.each([
    ['목록에 없는 파일', () => ({ id: GLOB, doc: '/etc/hosts', day: '2026-12-01' })],
    ['다른 프로젝트의 문서', () => ({ id: GLOB, doc: write(join(dir, 'home/other/CLAUDE.md'), '#'), day: '2026-12-01' })],
    ['위로 올라가는 경로', () => ({ id: GLOB, doc: `${root}/../other/CLAUDE.md`, day: '2026-12-01' })],
    ['아직 안 온 날', () => ({ id: GLOB, doc: file('CLAUDE.md'), day: '2999-01-01' })],
    ['없는 날', () => ({ id: GLOB, doc: file('CLAUDE.md'), day: '2026-02-31' })],
  ])('%s 이면 400', async (_name, body) => {
    expect((await call('POST', '/door', body())).status).toBe(400);
    expect((await row()).door_at).toBeNull();
  });
});

it('세어 둔 적이 없는 번호면 404', async () => {
  expect((await call('POST', '/copied', { id: 'w.nothing', line: null })).status).toBe(404);
  expect((await call('GET', '/docs?id=w.nothing')).status).toBe(404);
  expect((await call('GET', '/one?id=w.nothing')).status).toBe(404);
});

it('찾는 글과 화면의 넣을 줄이 네 말 모두 같다', () => {
  for (const lang of ['ko', 'en', 'ja', 'zh']) {
    const words = JSON.parse(readFileSync(join(import.meta.dir, `../../../web/locales/${lang}/ui.json`), 'utf8')) as Record<string, string>;
    const shown = Object.entries(words).filter(([k]) => /^again\.wall\..+-line$/.test(k));
    expect(shown).toHaveLength(Object.keys(WALL_LINES).length);
    for (const [k, line] of shown) expect(WALL_LINES[k.slice('again.wall.'.length, -'-line'.length)]).toContain(line);
  }
});
