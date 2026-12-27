/**
 * hit-rate/service collectRules — 규칙 파일은 바뀌었을 때만 다시 연다
 *
 * 읽지 못한 것을 「없음」으로 보지 않는다 — 직전에 읽은 것을 쓰고, 그것도 없으면 경고한다.
 * 파일 하나를 여는 데 수십 ms 가 걸리는 기계(실시간 검사)에서는 뿌리 수십 개의 규칙 파일을 매번 여는 시간이 계산보다 길다.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase } from '@spyglass/storage';
import { collectRules } from '../hit-rate/service';

let dir: string;
let root: string;
let db: SpyglassDatabase;
const rule = (skill: string, command: string): string => `- 배포는 \`Skill("${skill}")\` 로만 한다. \`${command}\` 는 쓰지 않는다.\n`;

/** collectRules 한 번 — 연 규칙 파일 이름과 규칙. */
function collect(): { opened: string[]; rules: string[] } {
  const read = spyOn(fs, 'readFileSync');
  const rules = collectRules(db.instance).rules.map((r) => `${r.doc}:${r.signatures.join('|')}`).sort();
  const opened = read.mock.calls.map(([p]) => String(p)).filter((p) => p.startsWith(dir)).map((p) => p.slice(root.length + 1)).sort();
  read.mockRestore();
  return { opened, rules };
}

beforeAll(() => {
  dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'spyglass-rule-files-')));
  db = new SpyglassDatabase({ dbPath: join(dir, 'test.db'), autoInit: true });
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  root = fs.mkdtempSync(join(dir, 'repo-'));
  fs.mkdirSync(join(root, '.claude/rules'), { recursive: true });
  fs.writeFileSync(join(root, 'CLAUDE.md'), rule('ship', 'fly deploy'));
  fs.writeFileSync(join(root, '.claude/rules/a.md'), '규칙이 없는 글\n');
  db.instance.run('DELETE FROM meta_documents');
  db.instance.run(
    `INSERT INTO meta_documents (type, name, source, source_root, file_path, first_seen_at) VALUES ('skill', 'x', 'projectSettings', ?, ?, 0)`,
    [root, join(root, '.claude/skills/x/SKILL.md')],
  );
});

describe('collectRules — 규칙 파일 다시 읽기', () => {
  it('처음에는 모두 열고, 바뀌지 않았으면 다시 열지 않는다', () => {
    expect(collect()).toEqual({ opened: ['.claude/rules/a.md', 'CLAUDE.md'], rules: ['ship:fly deploy'] });
    expect(collect()).toEqual({ opened: [], rules: ['ship:fly deploy'] });
  });

  it('고친 파일·새 파일만 다시 열고, 지운 파일의 규칙은 사라진다', () => {
    collect();
    fs.writeFileSync(join(root, '.claude/rules/a.md'), rule('send', 'curl'));
    fs.writeFileSync(join(root, '.claude/rules/b.md'), rule('push', 'git push'));
    expect(collect()).toEqual({ opened: ['.claude/rules/a.md', '.claude/rules/b.md'], rules: ['push:git push', 'send:curl', 'ship:fly deploy'] });
    fs.rmSync(join(root, 'CLAUDE.md'));
    expect(collect()).toEqual({ opened: [], rules: ['push:git push', 'send:curl'] });
  });

  it('크기와 고친 시각이 같아도 내용이 바뀌었으면 다시 연다', async () => {
    const file = join(root, 'CLAUDE.md');
    fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
    collect();
    await Bun.sleep(20); // 가상 머신에서는 바로 이어 쓰면 ctime 이 같게 찍힐 수 있다
    fs.writeFileSync(file, rule('ship', 'fly destro'));
    fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
    expect(collect().rules).toEqual(['ship:fly destro']);
  });
});

describe('collectRules — 읽기 오류는 「없음」이 아니다', () => {
  const denied = (): never => { throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); };
  let warn: ReturnType<typeof spyOn>;
  const restore: Array<{ mockRestore(): void }> = [];
  /** 이름이 맞는 경로만 거부한다. */
  const deny = (fn: 'readFileSync' | 'statSync' | 'realpathSync', match: (path: string) => boolean): void => {
    const real = fs[fn] as (...a: unknown[]) => unknown;
    restore.push(spyOn(fs, fn as 'readFileSync').mockImplementation(((...a: unknown[]) => (match(String(a[0])) ? denied() : real(...a))) as never));
  };
  const allow = (): void => { for (const r of restore.splice(0)) r.mockRestore(); };
  const rulesNow = () => collectRules(db.instance).rules.map((r) => `${r.doc}:${r.signatures.join('|')}`).sort();
  beforeEach(() => {
    fs.writeFileSync(join(root, '.claude/rules/a.md'), rule('send', 'curl'));
    warn = spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { allow(); warn.mockRestore(); });
  const ALL = ['send:curl', 'ship:fly deploy'];

  it('바뀐 파일을 열지 못하면 직전 내용을 쓰고, 다음에 다시 연다', () => {
    rulesNow();
    fs.writeFileSync(join(root, 'CLAUDE.md'), rule('ship', 'fly launch'));
    deny('readFileSync', (p) => p.endsWith('CLAUDE.md'));
    expect(rulesNow()).toEqual(ALL);
    allow();
    expect(rulesNow()).toEqual(['send:curl', 'ship:fly launch']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('파일 상태·규칙 폴더 목록·저장소 경로를 읽지 못해도 직전 것을 쓴다', () => {
    rulesNow();
    for (const [fn, end] of [['statSync', 'CLAUDE.md'], ['statSync', '/rules'], ['realpathSync', root]] as const) {
      deny(fn, (p) => p.endsWith(end));
      expect({ fn, end, rules: rulesNow() }).toEqual({ fn, end, rules: ALL });
      allow();
    }
    fs.mkdirSync(join(root, '.claude/rules/sub'));
    fs.chmodSync(join(root, '.claude/rules/sub'), 0); // 하위 폴더 하나를 못 열면 목록 전체가 실패한다
    try {
      expect(rulesNow()).toEqual(ALL);
    } finally {
      fs.chmodSync(join(root, '.claude/rules/sub'), 0o755);
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it('직전 내용이 없으면 그 파일만 빼고 경고를 한 번 남기며, 읽히면 다시 센다', () => {
    deny('readFileSync', (p) => p.endsWith('CLAUDE.md'));
    expect(rulesNow()).toEqual(['send:curl']);
    expect(rulesNow()).toEqual(['send:curl']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain(join(root, 'CLAUDE.md'));
    expect(String(warn.mock.calls[0]![0])).toContain('EPERM');
    allow();
    expect(rulesNow()).toEqual(ALL);
    // 지워진 뒤에 막히면 직전 답이 「없음」이다 — 지워진 내용을 되살리지 않고 알리지도 않는다.
    fs.rmSync(join(root, 'CLAUDE.md'));
    expect(rulesNow()).toEqual(['send:curl']);
    deny('statSync', (p) => p === join(root, 'CLAUDE.md'));
    expect(rulesNow()).toEqual(['send:curl']);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('읽지 못한 뿌리를 규칙의 repo_root 와 같은 값으로 알린다 — 읽은 뿌리·없는 뿌리는 넣지 않는다', () => {
    const other = fs.mkdtempSync(join(dir, 'other-'));
    const user = fs.mkdtempSync(join(dir, 'user-'));
    for (const d of [other, user]) fs.writeFileSync(join(d, 'CLAUDE.md'), rule('push', 'git push'));
    const add = db.instance.query(`INSERT INTO meta_documents (type, name, source, source_root, file_path, first_seen_at) VALUES ('skill', ?, ?, ?, ?, 0)`);
    add.run('o', 'projectSettings', other, join(other, '.claude/skills/o/SKILL.md'));
    add.run('g', 'projectSettings', join(dir, 'gone'), join(dir, 'gone/.claude/skills/g/SKILL.md'));
    add.run('u', 'userSettings', user, join(user, 'skills/u/SKILL.md'));
    const unread = () => [...collectRules(db.instance).unread_roots];
    deny('readFileSync', (p) => p === join(root, 'CLAUDE.md') || p === join(user, 'CLAUDE.md'));
    expect(new Set(unread())).toEqual(new Set([root, null]));
    allow();
    expect(unread()).toEqual([]);
    const late = fs.mkdtempSync(join(dir, 'late-'));
    add.run('l', 'projectSettings', late, join(late, '.claude/skills/l/SKILL.md'));
    deny('realpathSync', (p) => p === late);
    expect(unread()).toEqual([late]);
  });

  it('없는 파일·폴더는 경고하지 않는다(중간 경로가 파일이어도)', () => {
    fs.rmSync(join(root, '.claude'), { recursive: true });
    fs.writeFileSync(join(root, '.claude'), '폴더가 아님');
    expect(rulesNow()).toEqual(['ship:fly deploy']);
    fs.rmSync(root, { recursive: true });
    expect(rulesNow()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });
});
