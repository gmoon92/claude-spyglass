/**
 * SessionStart 는 카탈로그 동기화를 기다리지 않고 응답한다. 그 틈에 온 `/이름` 프롬프트도 이름을 놓치지 않는다.
 *  (못 찾은 이름은 null 로 저장되고 다시 채워지지 않는다 — slash-command.ts)
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase } from '@spyglass/storage';
import { eventsCollectHandler } from '../events';
import { handleHookHttpRequest } from '../hook';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-start-')));
let db: SpyglassDatabase;
beforeAll(() => { db = new SpyglassDatabase({ dbPath: join(base, 't.db'), autoInit: true }); }, 60_000);
afterAll(() => { db.close(); rmSync(base, { recursive: true, force: true }); });

const post = (body: Record<string, unknown>) => new Request('http://localhost/', { method: 'POST', body: JSON.stringify(body) });
const inCatalog = (name: string) => db.instance.query('SELECT 1 FROM meta_documents WHERE name = ? AND deleted_at IS NULL').get(name) !== null;

/** 스킬 하나가 있는 새 저장소에서 세션을 시작한다. */
async function start(skill: string): Promise<{ session_id: string; cwd: string }> {
  const cwd = join(base, `repo-${skill}`);
  mkdirSync(join(cwd, '.git'), { recursive: true });
  mkdirSync(join(cwd, '.claude', 'skills', skill), { recursive: true });
  writeFileSync(join(cwd, '.claude', 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\n---\n`);
  const s = { session_id: `s-${skill}`, cwd };
  expect((await eventsCollectHandler(post({ hook_event_name: 'SessionStart', ...s }), db.instance)).status).toBe(200);
  return s;
}
const slashOf = (session_id: string) =>
  (db.instance.query("SELECT slash_command AS s FROM requests WHERE session_id = ? AND type = 'prompt'").get(session_id) as { s: string | null }).s;

describe('SessionStart 와 카탈로그', () => {
  it('응답이 동기화보다 먼저 나가고, 동기화는 뒤에서 끝난다', async () => {
    await start('later');
    expect(inCatalog('later')).toBe(false);
    const limit = Date.now() + 4_000;
    while (!inCatalog('later') && Date.now() < limit) await Bun.sleep(5);
    expect(inCatalog('later')).toBe(true);
  });

  it('동기화가 끝나기 전에 온 /이름 프롬프트도 직접 부름으로 저장된다', async () => {
    const s = await start('early');
    expect(inCatalog('early')).toBe(false);
    await handleHookHttpRequest(post({ hook_event_name: 'UserPromptSubmit', prompt: '/early go', ...s }), db);
    expect(slashOf(s.session_id)).toBe('early');
  });

  it('동기화가 끝나기 전에 온 확장 이벤트도 프롬프트에 이름을 단다', async () => {
    const s = await start('plug');
    await handleHookHttpRequest(post({ hook_event_name: 'UserPromptSubmit', prompt: '/p go', session_id: s.session_id }), db);
    await eventsCollectHandler(post({ hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'plug', command_args: 'go', prompt: '/plug go', ...s }), db.instance);
    expect(slashOf(s.session_id)).toBe('plug');
  });

  it('동기화가 실패해도 프롬프트와 확장 이벤트는 저장된다', async () => {
    const log = console.error;
    console.error = () => {};
    db.instance.run("CREATE TRIGGER fail_sync BEFORE INSERT ON meta_documents BEGIN SELECT RAISE(ABORT, 'locked'); END");
    try {
      const s = await start('broken');
      await handleHookHttpRequest(post({ hook_event_name: 'UserPromptSubmit', prompt: '/broken go', ...s }), db);
      await eventsCollectHandler(post({ hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'broken', prompt: '/broken go', ...s }), db.instance);
      expect(slashOf(s.session_id)).toBeNull();
      const { n } = db.instance.query("SELECT COUNT(*) AS n FROM claude_events WHERE session_id = ? AND event_type = 'UserPromptExpansion'").get(s.session_id) as { n: number };
      expect(n).toBe(1);
    } finally {
      db.instance.run('DROP TRIGGER fail_sync');
      console.error = log;
    }
  });
});
