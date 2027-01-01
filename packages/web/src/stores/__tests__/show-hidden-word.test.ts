/** show-hidden-word.test.ts — 서버가 가린 자리가 화면의 언어로 읽히고, 언어를 바꾸면 들고 있는 값까지 바뀐다. 값은 모두 지어낸 것이다. */
import { createInstance, type BackendModule, type i18n } from 'i18next';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LANGS, msg } from '../../test-support/locales';

const KEY = 'ui:again.ask.hidden';
const readJson = Response.prototype.json;
let words: i18n;
/** 언어 파일이 온 것으로 친다. */
let arrive: () => void;
let lib: typeof import('../show-hidden-word');
let views: typeof import('../view-store');
let sse: typeof import('../sse-store');

/** 주소를 가진 답. 지어낸 Response 에는 주소가 없다. */
const answer = (path: string, body: unknown): Promise<unknown> =>
  (Object.defineProperty(new Response(JSON.stringify(body)), 'url', { value: new URL(path, location.href).href }) as Response).json();
const start = (lng: string): void => {
  const files = new Promise<void>((done) => { arrive = done; });
  const backend: BackendModule = { type: 'backend', init() {}, read: (lang, _ns, done) => void files.then(() => done(null, { 'again.ask.hidden': msg(lang as 'ko', KEY)! })) };
  words = createInstance();
  words.use(backend);
  void words.init({ lng, fallbackLng: 'ko', ns: ['ui'], defaultNS: 'ui', keySeparator: false });
  lib.showHiddenWord(words);
};

beforeEach(async () => {
  vi.resetModules();
  [lib, views, sse] = await Promise.all([import('../show-hidden-word'), import('../view-store'), import('../sse-store')]);
});
afterEach(() => { Response.prototype.json = readJson; });

it.each(LANGS)('%s — 답과 그 안에 글로 담긴 답, 실시간 글이 그 언어의 말로 읽힌다', async (lang) => {
  start(lang);
  arrive();
  const body = { text: 'login --password [가림]', rows: [{ payload: JSON.stringify({ token: '[가림]' }) }], n: 1 };
  const shown = msg(lang, KEY)!;
  expect(await answer('/api/now', body)).toEqual({ text: `login --password ${shown}`, rows: [{ payload: JSON.stringify({ token: shown }) }], n: 1 });
  const { parseSSEMessage } = await import('../../schema/sse-schema');
  const live = parseSSEMessage('new_request', JSON.stringify({ type: 'new_request', data: {
    id: 'r', session_id: 's', timestamp: 1, type: 'tool_call', tool_detail: 'login [가림]', tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
    sub_type: null, trust_level: 'trusted', model: null, model_fallback_applied: false, session_total_tokens: 0,
  } }));
  expect(live.ok).toBe(true);
  expect(JSON.stringify(live)).toContain(`login ${shown}`);
});

it('언어 파일보다 먼저 온 답도 그 언어로 읽힌다. 가린 자리가 없는 답은 기다리지 않는다', async () => {
  start('en');
  expect(await answer('/api/now', { text: '그냥 글' })).toEqual({ text: '그냥 글' });
  const early = answer('/api/now', { text: '[가림]' });
  arrive();
  expect(await early).toEqual({ text: '[hidden]' });
});

it('언어 파일은 그대로 읽는다 — 그 안의 말까지 바꾸면 언어를 바꿀 때 되돌릴 수 없다', async () => {
  start('en');
  arrive();
  await answer('/api/now', { text: '[가림]' });
  expect(await answer('/locales/ko/ui.json', { hidden: '[가림]' })).toEqual({ hidden: '[가림]' });
});

it('언어를 바꾸면 들고 있는 값이 바로 바뀌고, 나머지는 다시 읽게 한다', async () => {
  start('en');
  arrive();
  const talk = await answer('/api/talks', { rows: [{ name: 'login [가림]' }, { name: 'plain' }] }) as { rows: object[] };
  views.putView('talks|[]', talk, 7);
  sse.useSSEStore.setState({ feed: [{ id: 'r', preview: 'login [hidden]' }] as never });
  await words.changeLanguage('ja');
  expect(views.readView('talks|[]')).toEqual({ value: { rows: [{ name: 'login [非表示]' }, { name: 'plain' }] }, at: 7 });
  expect((views.readView('talks|[]')!.value as typeof talk).rows[1]).toBe(talk.rows[1]);
  expect(sse.useSSEStore.getState().feed[0]).toMatchObject({ preview: 'login [非表示]' });
  expect(sse.useSSEStore.getState().resyncs).toBe(1);
  await words.changeLanguage('ko');
  expect(views.readView('talks|[]')!.value).toMatchObject({ rows: [{ name: 'login [가림]' }, {}] });
});

it('가린 자리를 받은 적이 없으면 언어를 바꿔도 다시 읽지 않는다', async () => {
  start('en');
  arrive();
  await answer('/api/now', { text: '그냥 글' });
  await words.changeLanguage('ja');
  expect(sse.useSSEStore.getState().resyncs).toBe(0);
});
