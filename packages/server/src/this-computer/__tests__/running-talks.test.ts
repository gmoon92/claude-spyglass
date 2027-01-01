/** Claude Code 가 적은 도는 대화 읽기. 모두 지어낸 파일이다. */
import { afterAll, beforeEach, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRunningTalks } from '../running-talks';

const root = mkdtempSync(join(tmpdir(), 'running-talks-'));
let home = '';
let n = 0;
beforeEach(() => { home = join(root, String(n += 1)); mkdirSync(join(home, 'sessions'), { recursive: true }); });
afterAll(() => rmSync(root, { recursive: true, force: true }));
const write = (file: string, body: unknown): void => writeFileSync(join(home, 'sessions', file), typeof body === 'string' ? body : JSON.stringify(body));
const good = { pid: 10, sessionId: 'a', procStart: 'Fri Jan  1 09:00:00 2027', status: 'busy', cwd: '/made/up', token: 'made-up' };

it('쓰는 네 칸만 가져온다', async () => {
  write('10.json', good);
  write('notes.txt', 'x');
  expect(await readRunningTalks([home])).toEqual([{ pid: 10, sessionId: 'a', startedAt: Date.UTC(2027, 0, 1, 9), state: 'working' }]);
});

it('모르는 상태는 null 이고, 반쯤 쓰인 파일은 건너뛴다', async () => {
  write('10.json', { ...good, status: 'dreaming' });
  write('11.json', '{"pid": 11,');
  expect((await readRunningTalks([home]))?.map((t) => t.state)).toEqual([null]);
});

it('폴더가 여럿이면 합치고, 없는 폴더는 건너뛴다', async () => {
  write('10.json', good);
  expect((await readRunningTalks([join(root, 'none'), home]))?.length).toBe(1);
});

it('도는 것이 없으면 빈 목록, 폴더가 없거나 모두 모르는 모양이면 null', async () => {
  expect(await readRunningTalks([home])).toEqual([]);
  expect(await readRunningTalks([join(root, 'none')])).toBeNull();
  write('10.json', { process: 10 });
  expect(await readRunningTalks([home])).toBeNull();
});
