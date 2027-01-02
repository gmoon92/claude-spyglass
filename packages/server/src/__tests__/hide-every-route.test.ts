/** hide-every-route.test.ts — 어느 주소의 답에도 비밀번호와 키가 남지 않는다. 기록과 주소의 표는 every-route.ts. 모두 지어낸 값이다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase } from '@spyglass/storage';
import { clear, ROUTES, routesInCode, seed, walk, type Walked } from './every-route';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'every-route-')));
const dbPath = join(dir, 'a.db');
let db: SpyglassDatabase;
let walked: Walked;
beforeAll(async () => {
  db = new SpyglassDatabase({ dbPath, autoInit: true });
  await seed(db, dir);
  walked = await walk(db, dbPath);
}, 60_000);
afterAll(() => { db.close(); clear(dir); });

it('코드에 있는 주소는 모두 표에 있다. 새 주소를 만들면 every-route.ts 의 ROUTES 에 더한다', () => {
  expect(routesInCode().filter((path) => !(path in ROUTES))).toEqual([]);
});

it('키가 남은 자리가 없다', () => {
  expect(walked.left).toEqual([]);
});

it('빈 답을 보고 지나친 것이 아니다: 부른 주소는 답을 주었고, 글을 주는 주소는 가린 글을 주었다', () => {
  expect(walked.silent).toEqual([]);
  const texts = [
    '/api/again', '/api/again/one', '/api/code/change', '/api/code/line', '/api/docs-health/docs/*/asks', '/api/docs-health/docs/*/cases', '/api/docs-health/flow/evidence', '/api/events', '/api/find', '/api/find/one', '/api/friction', '/api/now', '/api/now/left', '/api/picture/asks', '/api/picture/day', '/api/picture/rewind',
    '/api/proxy-requests', '/api/proxy-requests/*/messages', '/api/proxy-requests/*/sent', '/api/repeats', '/api/requests', '/api/requests/*/payload', '/api/sessions', '/api/sessions/*/events', '/api/sessions/*/misses', '/api/sessions/*/requests', '/api/sessions/*/turns',
    '/api/sessions/*/turns/*/payloads', '/api/system-prompts/*', '/api/talks', '/api/talks/asks', '/api/talks/raw', '/api/talks/step', '/api/talks/steps', '/api/talks/subagents', '/api/talks/tool-turns', '/api/talks/tools', '/api/talks/turn', '/api/this-computer/talks', '/api/usage/top-asks',
  ];
  expect(texts.filter((path) => !walked.hid.has(path))).toEqual([]);
});
