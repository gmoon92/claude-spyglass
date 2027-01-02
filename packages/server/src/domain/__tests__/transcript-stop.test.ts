/** 큰 대화 기록 파일에서 그 시각 둘레만 읽어 내가 멈춘 흔적을 찾는다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findStops } from '../transcript-stop';

const T = Date.UTC(2031, 0, 5, 3);
const MARK = '[Request interrupted by user]';
let dir: string;
let path: string;

const line = (sec: number, content: unknown, p: object = {}): string => JSON.stringify({ type: 'user', timestamp: new Date(T + sec * 1000).toISOString(), message: { role: 'user', content }, ...p });
const at = (from: number, to: number): boolean[] | undefined => findStops(path, T + from * 1000, T + to * 1000)?.map((x) => x.resent);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'transcript-stop-'));
  path = join(dir, 'talk.jsonl');
  const filler = Array.from({ length: 4_000 }, (_, i) => line(i, `지어낸 줄 ${'가'.repeat(200)}`));
  filler.splice(2_000, 0, line(2_000, [{ type: 'image', data: 'A'.repeat(6_000_000) }]), line(2_000.5, [{ type: 'text', text: MARK }]));
  filler.splice(3_000, 0, line(2_998, [{ type: 'tool_result', content: MARK }]), line(2_998, MARK, { isSidechain: true }), line(2_998, `이 말은 ${MARK}`), JSON.stringify({ type: 'summary', summary: MARK }));
  filler.push(line(5_000, [{ type: 'text', text: MARK }]), line(5_000, '안내', { isMeta: true }), line(5_000.1, '이것부터'), line(6_000, MARK), line(6_000.1, [{ type: 'tool_result', content: '표' }]));
  writeFileSync(path, `${filler.join('\n')}\n`);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('그 사이에 멈춘 것만 찾는다. 큰 그림이 실린 줄 뒤여도 찾는다', () => {
  expect([at(1_995, 2_003), at(2_001, 2_500), at(0, 1_999)].map((found) => found?.length)).toEqual([1, 0, 0]);
});

it('멈춤 글을 옮겨 적은 도구 결과, 하위 에이전트의 것, 말 속에 든 것은 아니다', () => expect(at(2_990, 3_010)).toEqual([]));

it('멈추면서 바로 보낸 글이 붙어 있는지 안다', () => expect(at(4_990, 6_010)).toEqual([true, false]));

it('파일이 없으면 모른다', () => expect(findStops(join(dir, 'no.jsonl'), T, T + 1)).toBeNull());
