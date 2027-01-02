/**
 * 컨텍스트를 무엇으로 나누나 — 설정 파일을 읽어 기준과 까닭이 맞게 나오는지. 값은 모두 지어낸 것이다.
 * 기대 값은 공식 글(자동 압축의 기준, 상태줄의 used_percentage)의 식을 따로 적어 낸 것이다.
 */
import { afterAll, describe, expect, it, spyOn } from 'bun:test';
import * as fs from 'node:fs';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ContextWhy } from '@spyglass/types';
import { basisOf } from '../domain/context-basis';
import { compactRules } from '../runtime/compact-rules';

const top = mkdtempSync(join(tmpdir(), 'context-basis-'));
afterAll(() => rmSync(top, { recursive: true, force: true }));

const OPUS = 'claude-opus-5-5';
const M = 1_000_000;
const K = 1_000;

interface Place { user?: object | string; project?: object; local?: object; rootLocal?: object }

/** 저장소 repo 의 아래 폴더 repo/app 에서 연 대화. */
function rules({ user, project, local, rootLocal }: Place) {
  const dir = mkdtempSync(join(top, 'one-'));
  const write = (path: string, value: object | string | undefined): void => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    if (value !== undefined) writeFileSync(join(dir, path), typeof value === 'string' ? value : JSON.stringify(value));
  };
  mkdirSync(join(dir, 'repo/.git'), { recursive: true });
  write('home/settings.json', user);
  write('repo/app/.claude/settings.json', project);
  write('repo/app/.claude/settings.local.json', local);
  write('repo/.claude/settings.local.json', rootLocal);
  return compactRules(join(dir, 'repo/app'), join(dir, 'home'));
}

function basis(place: Place, { model = OPUS, version = '2.1.358' as string | null, own = M } = {}) {
  return basisOf({ model, version }, { own, full: own }, rules(place));
}

const env = (values: Record<string, string>): Place => ({ user: { env: values } });
const forModel = (model: string, autoCompactWindow: number | string) => ({ modelSettings: { [model]: { autoCompactWindow } } });

describe('나누는 값과 까닭', () => {
  const cases: Array<[string, Place, { model?: string; version?: string | null; own?: number }, number, ContextWhy]> = [
    ['기본, Opus', {}, {}, 400 * K, 'default'],
    ['기본, Sonnet', {}, { model: 'claude-sonnet-5' }, 400 * K, 'default'],
    ['기본, Haiku', {}, { model: 'claude-haiku-5-5-20261001' }, 400 * K, 'default'],
    ['기본, Fable', {}, { model: 'claude-fable-5-2' }, 400 * K, 'default'],
    ['기본, Opus 4.7', {}, { model: 'us.anthropic.claude-opus-4-7' }, 400 * K, 'default'],
    ['글에 없는 모델은 모델의 한도', {}, { model: 'claude-opus-4-6' }, M, 'model'],
    ['처음부터 20만인 모델', {}, { model: 'claude-haiku-4-5', own: 200 * K }, 200 * K, 'model'],
    ['/autocompact 1M', { user: forModel(OPUS, M) }, {}, M, 'set'],
    ['/autocompact 200k', { user: forModel(OPUS, 200 * K) }, {}, 200 * K, 'set'],
    ['날짜나 [1m] 이 붙어도 같은 모델', { user: forModel(OPUS, 200 * K) }, { model: `${OPUS}-20261101[1m]` }, 200 * K, 'set'],
    ['다른 모델에만 정한 값은 쓰지 않음', { user: forModel('claude-sonnet-5', 200 * K) }, {}, 400 * K, 'default'],
    ['모델의 값이 맨 위의 값을 이김', { user: { autoCompactWindow: 200 * K, ...forModel(OPUS, 500 * K) } }, {}, 500 * K, 'set'],
    ['모델의 값이 auto 면 맨 위의 값으로 가지 않음', { user: { autoCompactWindow: 200 * K, ...forModel(OPUS, 'auto') } }, {}, 400 * K, 'default'],
    ['프로젝트가 사용자를 이김', { user: forModel(OPUS, 200 * K), project: { autoCompactWindow: 300 * K } }, {}, 300 * K, 'set'],
    ['혼자 쓰는 설정이 프로젝트를 이김', { project: { autoCompactWindow: 300 * K }, local: { autoCompactWindow: 250 * K } }, {}, 250 * K, 'set'],
    ['혼자 쓰는 설정은 저장소 뿌리의 것이 먼저', { local: { autoCompactWindow: 250 * K }, rootLocal: { autoCompactWindow: 150 * K } }, {}, 150 * K, 'set'],
    ['환경 변수가 설정을 이김', { user: { ...forModel(OPUS, 500 * K), env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200k' } } }, {}, 200 * K, 'set'],
    ['환경 변수 200 은 10만', env({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200' }), {}, 100 * K, 'set'],
    ['못 읽는 환경 변수는 없는 셈', { user: { ...forModel(OPUS, 200 * K), env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '많이' } } }, {}, 200 * K, 'set'],
    ['10만보다 작은 설정은 없는 셈', { user: { autoCompactWindow: 50 * K } }, {}, 400 * K, 'default'],
    ['모델의 한도를 넘지 않음', { user: { autoCompactWindow: 500 * K } }, { model: 'claude-haiku-4-5', own: 200 * K }, 200 * K, 'set'],
    ['끔(설정)', { user: { autoCompactEnabled: false } }, {}, M, 'model'],
    ['끔(환경 변수)', env({ DISABLE_AUTO_COMPACT: '1' }), {}, M, 'model'],
    ['압축을 모두 끔', env({ DISABLE_COMPACT: 'true' }), {}, M, 'model'],
    ['끈 것이 정한 기준보다 먼저', { user: { autoCompactEnabled: false, autoCompactWindow: 200 * K } }, {}, M, 'model'],
    ['설정으로 끈 것을 환경 변수가 켜지 못함', { user: { autoCompactEnabled: false, env: { DISABLE_AUTO_COMPACT: '0' } } }, {}, M, 'model'],
    ['프로젝트가 다시 켬', { user: { autoCompactEnabled: false }, project: { autoCompactEnabled: true } }, {}, 400 * K, 'default'],
    ['1M 을 끔', env({ CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' }), {}, 200 * K, 'default'],
    ['1M 을 끄고 50만을 정함', { user: { autoCompactWindow: 500 * K, env: { CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' } } }, {}, 200 * K, 'set'],
    ['1M 과 자동 압축을 모두 끔', env({ CLAUDE_CODE_DISABLE_1M_CONTEXT: '1', DISABLE_AUTO_COMPACT: '1' }), {}, 200 * K, 'model'],
    ['압축 자리의 %를 정함', env({ CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '80' }), {}, M, 'default'],
    ['압축 자리의 %와 기준을 함께 정함', env({ CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '80', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000' }), {}, 200 * K, 'set'],
    ['2.1.335', {}, { version: '2.1.335' }, M, 'model'],
    ['2.1.336', {}, { version: '2.1.336' }, 400 * K, 'default'],
    ['2.2.0', {}, { version: '2.2.0' }, 400 * K, 'default'],
    ['2.1.335 에 200k 를 정함', { user: { autoCompactWindow: 200 * K } }, { version: '2.1.335' }, M, 'model'],
    ['버전을 모름', {}, { version: null }, M, 'unknown'],
    ['버전을 모르고 1M 을 끔', env({ CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' }), { version: null }, 200 * K, 'unknown'],
    ['버전을 몰라도 정한 기준은 씀', { user: { autoCompactWindow: 200 * K } }, { version: null }, 200 * K, 'set'],
    ['깨진 설정은 정한 것이 없는 것이 아니라 모름', { user: '{ "autoCompactWindow": ' }, {}, M, 'unknown'],
  ];
  for (const [name, place, call, max, why] of cases) it(name, () => expect(basis(place, call)).toEqual({ max, why }));

  it('설정 파일의 다른 환경 변수는 담지 않는다', () => {
    const read = rules(env({ ANTHROPIC_API_KEY: '지어낸 열쇠', DISABLE_AUTO_COMPACT: '1' }));
    expect(read.files.flatMap((f) => [...f.env.keys()])).toEqual(['DISABLE_AUTO_COMPACT']);
  });
});

describe('맥이 허락을 묻는 폴더에서 연 대화', () => {
  const guarded = mkdtempSync(join(homedir(), 'work-'));
  const documents = join(homedir(), 'Documents');
  afterAll(() => rmSync(guarded, { recursive: true, force: true }));

  /** 연 경로 모두와 걸린 설정. 사용자 설정은 30만이다. */
  function opened(cwd: string): { paths: string[]; files: number; window: number | null } {
    const home = mkdtempSync(join(top, 'home-'));
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ autoCompactWindow: 300 * K }));
    const spies = (['statSync', 'lstatSync', 'readFileSync', 'readdirSync', 'readlinkSync'] as const).map((name) => spyOn(fs, name));
    try {
      const { files } = compactRules(cwd, home);
      return { paths: spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))), files: files.length, window: files[0]?.window ?? null };
    } finally {
      for (const s of spies) s.mockRestore();
    }
  }
  const inside = (paths: string[], folder: string): string[] => paths.filter((p) => p === folder || p.startsWith(`${folder}/`));

  it('그 아래를 한 번도 열지 않고 사용자 설정은 쓴다', () => {
    for (const [cwd, folder] of [[join(documents, 'work/app'), documents], ['/Volumes/disk/app', '/Volumes']] as const) {
      const { paths, files, window } = opened(cwd);
      expect(inside(paths, folder)).toEqual([]);
      expect([files, window]).toEqual([1, 300 * K]);
    }
  });

  it('링크가 가리키는 폴더와 작업 복사본의 본래 저장소도 열지 않는다', () => {
    symlinkSync(join(documents, 'work'), join(guarded, 'link'));
    expect(inside(opened(join(guarded, 'link/app')).paths, documents)).toEqual([]);
    mkdirSync(join(guarded, 'plain'));
    symlinkSync(join(documents, 'shared'), join(guarded, 'plain/.claude'));
    expect(opened(join(guarded, 'plain')).paths.filter((p) => p.startsWith(join(guarded, 'plain/.claude/')))).toEqual([]);
    const copy = join(guarded, 'copy');
    mkdirSync(join(copy, '.claude'), { recursive: true });
    writeFileSync(join(copy, '.git'), `gitdir: ${join(documents, 'work/.git/worktrees/copy')}\n`);
    writeFileSync(join(copy, '.claude/settings.json'), JSON.stringify({ autoCompactWindow: 200 * K }));
    const { paths, window } = opened(copy);
    expect(inside(paths, documents)).toEqual([]);
    expect(window).toBe(200 * K);
  });
});
