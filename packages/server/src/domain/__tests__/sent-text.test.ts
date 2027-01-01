/** sent-text.test.ts — 호출 하나에 실린 글을 네 묶음으로 가르고, 비밀번호는 가려 주는가. 값은 모두 지어냈다. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProxyRequest, createRequest, createSession, SpyglassDatabase } from '@spyglass/storage';
import type { FirstCall, SentResponse, SentText } from '@spyglass/types';
import { apiRouter } from '../../api';
import { piecesOf } from '../sent-text';

const reminder = (text: string): string => `<system-reminder>\n${text}\n</system-reminder>`;
const LONG = '가'.repeat(100_010);
const BODY = {
  system: [{ type: 'text', text: '기본' }, { type: 'text', text: '안내' }],
  tools: [{ name: 'Read', description: '파일을 읽는다', input_schema: {} }, { name: 'Later', description: '나중에 부른다', defer_loading: true }],
  messages: [
    { role: 'user', content: [
      { type: 'text', text: reminder('머리말\n\nContents of /w/shop/CLAUDE.md (project):\n\n# 쇼핑몰\n- 금액은 정수로 다룬다\n\nContents of /w/shop/rules/naming.md:\n\n이름은 짧게') },
      { type: 'text', text: '표를 고쳐 줘\n둘째 줄' }, { type: 'image', source: { data: 'x'.repeat(9_000) } },
    ] },
    { role: 'system', content: '# 환경\nThe following skills are available for use with the Skill tool:\n\n- 보고서: 표로 쓴다' },
    { role: 'assistant', content: [
      { type: 'thinking', thinking: '' }, { type: 'text', text: '앞의 답' },
      { type: 'tool_use', id: 'u1', name: 'Read', input: { file_path: '/w/shop/cart.ts' } },
      { type: 'tool_use', id: 'u2', name: 'mcp__box__login', input: { user: 'me', password: 'zqzqzqzq', pin: { secret: 73184620 } } },
    ] },
    { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 'u1', content: [{ type: 'text', text: LONG }, { type: 'image' }] }, { type: 'tool_result', tool_use_id: 'u2', content: '됐다' },
      { type: 'text', text: '<task-notification>끝</task-notification>' },
    ] },
    { role: 'assistant', content: '뒤의 답' },
    { role: 'user', content: '<command-name>/commit</command-name>\n<command-message>commit</command-message>\n<command-args>나눠서</command-args>' },
  ],
};

const dir = mkdtempSync(join(tmpdir(), 'sent-text-'));
let db: SpyglassDatabase;
const get = async <T>(path: string): Promise<{ status: number; data: T }> => {
  const res = await apiRouter(new Request(`http://x/api/proxy-requests/${path}`), db.instance);
  return { status: res.status, data: ((await res.json()) as { data: T }).data };
};

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  const T = Date.now() - 3_600_000;
  createSession(db.instance, { id: 's1', project_name: 'shop', started_at: T });
  ['t1', 't2', 't3'].forEach((turn_id, i) => {
    createRequest(db.instance, { id: `ask-${turn_id}`, session_id: 's1', turn_id, timestamp: T + i * 1_000, type: 'prompt', prompt_origin: 'human', preview: '고쳐 줘' } as Parameters<typeof createRequest>[1]);
  });
  const call = (id: string, turn_id: string, at: number, more: object = {}): void => {
    createProxyRequest(db.instance, {
      id, session_id: 's1', turn_id, timestamp: T + at, method: 'POST', path: '/v1/messages', tools_count: 9, messages_count: 9, tokens_input: 1_000, model: 'claude-opus-5-6',
      payload: Bun.zstdCompressSync(JSON.stringify(BODY)), payload_algo: 'zstd', ...more,
    } as unknown as Parameters<typeof createProxyRequest>[1]);
  };
  call('title', 't1', 5, { tools_count: 0, messages_count: 1 });
  call('first', 't1', 10);
  call('second', 't1', 20);
  call('empty', 't3', 2_010, { payload: null, payload_algo: null });
});
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('어느 호출인가', () => {
  it('고른 요청의 첫 본체 호출이다. 제목을 짓는 작은 호출은 아니다', async () => {
    expect((await get<FirstCall>('first?session_id=s1&turn_id=t1')).data).toEqual({ turn: { id: 't1', nth: 1 }, callId: 'first' });
    expect((await get<FirstCall>('first?session_id=s1&turn_id=ask-t1')).data.callId).toBe('first');
  });
  it('고르지 않았으면 마지막 요청, 수집을 거치지 않았으면 호출이 없다', async () => {
    expect((await get<FirstCall>('first?session_id=s1')).data).toEqual({ turn: { id: 't3', nth: 3 }, callId: 'empty' });
    expect((await get<FirstCall>('first?session_id=s1&turn_id=t2')).data).toEqual({ turn: { id: 't2', nth: 2 }, callId: null });
  });
  it('모르는 대화와 모르는 요청은 비어 있고, 대화를 안 적으면 거절한다', async () => {
    expect((await get<FirstCall>('first?session_id=none')).data).toEqual({ turn: null, callId: null });
    expect((await get<FirstCall>('first?session_id=s1&turn_id=none')).data).toEqual({ turn: null, callId: null });
    expect((await get('first')).status).toBe(400);
  });
});

describe('이름과 크기', () => {
  it('네 묶음이 늘 같은 차례로 서고, 더하면 전체와 같다', async () => {
    const { data } = await get<SentResponse>('first/sent');
    expect(data.groups.map((g) => g.group)).toEqual(['always', 'asks', 'results', 'rest']);
    expect(data.groups.reduce((n, g) => n + g.bytes, 0)).toBe(data.bytes);
    expect(data.groups.every((g) => g.bytes === g.parts.reduce((n, p) => n + p.bytes, 0))).toBe(true);
    expect(data.images).toBe(2);
  });
  it('요청과 도구 응답은 새것부터, 나머지는 큰 것부터다. 빈 생각은 줄이 없다', async () => {
    const { data: { groups: [always, asks, results, rest] } } = await get<SentResponse>('first/sent');
    expect(always!.parts.map((p) => p.kind).sort()).toEqual(['file', 'file', 'guide', 'skills', 'tools']);
    expect(always!.parts.map((p) => p.bytes)).toEqual(always!.parts.map((p) => p.bytes).sort((a, b) => b - a));
    expect(always!.parts.filter((p) => p.kind === 'file').map((p) => p.name)).toEqual(['/w/shop/CLAUDE.md', '/w/shop/rules/naming.md']);
    expect(asks!.parts.map((p) => p.name)).toEqual(['/commit 나눠서', '표를 고쳐 줘']);
    expect(results!.parts.map((p) => [p.step, p.name])).toEqual([['use', 'box login'], ['read', 'cart.ts']]);
    expect(rest!.parts.map((p) => p.kind).sort()).toEqual(['answers', 'inputs', 'others']);
  });
  it('글이 지워졌으면 묶음이 없고, 모르는 호출은 404 다', async () => {
    expect((await get<SentResponse>('empty/sent')).data).toEqual({ bytes: 0, images: 0, groups: [] });
    expect((await get('none/sent')).status).toBe(404);
  });
});

describe('전문', () => {
  const text = async (part: string): Promise<SentText> => (await get<SentText>(`first/sent?part=${part}`)).data;
  const idOf = async (name: string): Promise<string> => (await get<SentResponse>('first/sent')).data.groups.flatMap((g) => g.parts).find((p) => p.name === name)!.id;

  it('규칙 파일과 요청은 제 글만, 나중에 불러오는 도구는 뺀다', async () => {
    expect((await text(await idOf('/w/shop/CLAUDE.md'))).text).toBe('# 쇼핑몰\n- 금액은 정수로 다룬다');
    expect((await text(await idOf('표를 고쳐 줘'))).text).toBe('표를 고쳐 줘\n둘째 줄');
    expect((await text('skills')).text).toContain('- 보고서: 표로 쓴다');
    expect((await text('skills')).text).not.toContain('환경');
    expect((await text('tools')).text).toContain('파일을 읽는다');
    expect((await text('tools')).text).not.toContain('나중에');
  });
  it('모은 줄은 새것부터 빈 줄 하나로 잇는다', async () => {
    expect((await text('answers')).text).toBe('뒤의 답\n\n앞의 답');
  });
  it('도구에 넣은 비밀번호는 칸의 이름을 보고 가린다. 수로 된 것도 같다', async () => {
    const { text: given } = await text('inputs');
    expect(given).toContain('user: me');
    expect(given).not.toMatch(/zqzq|73184620/);
  });
  it('100,000자에서 자르고 남은 수를 준다. 없는 줄은 404 다', async () => {
    const long = await text(await idOf('cart.ts'));
    expect([long.text.length, long.more]).toEqual([100_000, 10]);
    expect((await get('first/sent?part=none')).status).toBe(404);
  });
});

it('모르는 모양은 지나친다', () => {
  expect(piecesOf({}).pieces).toEqual([]);
  expect(piecesOf({ messages: [null, { role: 'user' }, { role: 'user', content: [null, { type: 'new_kind' }] }] }).pieces).toEqual([]);
});
