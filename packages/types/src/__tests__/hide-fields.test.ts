import { describe, expect, it } from 'bun:test';
import { HIDDEN as H } from '../hide-secrets';
import { hideFields, mcpDetail } from '../hide-fields';

const KEY = `ghp_${'Ab12'.repeat(8)}`;

describe('객체의 칸 이름을 보고 가린다', () => {
  it.each([
    [{ db: { login: { password: 'hunterhunter' } } }, { db: { login: { password: H } } }],
    [{ token: ['one two', 'three'] }, { token: [H, H] }],
    [{ env: [{ name: 'password', type: 'textbox', value: 'hunterhunter' }] }, { env: [{ name: 'password', type: 'textbox', value: H }] }],
    [{ secret: { id: 'a', value: 'hunterhunter' } }, { secret: { id: 'a', value: H } }],
    [{ headers: { Authorization: 'Bearer hunterhunter' } }, { headers: { Authorization: `Bearer ${H}` } }],
    [{ note: `키 ${KEY}` }, { note: `키 ${H}` }],
    // 이름으로는 안 가리는 안내 글도 든 키는 가린다
    [{ password: `배포용 ${KEY}`, token: [`배포 ${KEY}`] }, { password: `배포용 ${H}`, token: [`배포 ${H}`] }],
  ])('%j', (given, want) => expect(hideFields(given) as object).toEqual(want));

  it('가릴 것이 없으면 받은 것을 그대로 준다', () => {
    // 프로젝트 이름과 대화 번호를 칸 이름으로 쓰는 답이 있다
    const body = { 'secret-notes': { turns: 3, name: 'shop' }, get_token: { calls: 2 }, tokens_input: 5, tokens_source: 'hook', token: 7, password: 12, api_key: '', secret: null };
    expect(hideFields(body)).toBe(body);
  });

  it('도구에 넣은 것을 그대로 주는 답은 수도 가린다', () => {
    expect(hideFields({ password: 12, token: 7, n: 1, secret: { value: 5, id: 3 } }, { numbers: true }) as object).toEqual({ password: H, token: 7, n: 1, secret: { value: H, id: 3 } });
  });
});

it('MCP 이름표는 비밀 칸을 건너뛰고 고른다', () => {
  expect(mcpDetail({ token: 'hunterhunter', id: 3, host: 'main' })).toBe('main');
  expect(mcpDetail({ value: 'hunterhunter', name: 'password' })).toBe('password');
  expect(mcpDetail({ password: 'hunterhunter' })).toBeNull();
  expect(mcpDetail({ text: 'a'.repeat(90) })).toBe('a'.repeat(80));
  // 키의 가운데에서 잘리면 남은 머리를 알아볼 수 없다
  expect(mcpDetail({ text: `${'가'.repeat(74)} ${KEY}` })).toBe(`${'가'.repeat(74)} ${H}`);
});

it('DB_PASS 처럼 끝이 _PASS 인 칸도 비밀번호다. 통과한 수는 아니다', () => {
  expect(hideFields({ env: { DB_PASS: 'hunterhunter' }, first_pass: 'fast', passes: 3 })).toEqual({ env: { DB_PASS: H }, first_pass: 'fast', passes: 3 });
});
