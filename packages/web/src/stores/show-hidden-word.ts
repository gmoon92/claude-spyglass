/**
 * stores/show-hidden-word.ts — 서버의 답을 읽는 입구. 가린 자리를 화면의 언어로 바꾸고, 언어가 바뀌면 들고 있는 값도 바꾼다
 *
 * 의존성: lib/hidden-word, 두 저장소. 호출자: main.tsx, menubar/main.tsx(창을 켤 때 한 번)
 */
import { hasHidden, inWords, reword, setHiddenWord } from '../lib/hidden-word';
import type { i18next } from '../lib/i18n';
import { useSSEStore } from './sse-store';
import { useViewStore } from './view-store';

const KEY = 'ui:again.ask.hidden';

/** 이 뒤로 /api 의 답은 모두 바뀐 글로 읽힌다. */
export function showHiddenWord(words: typeof i18next): void {
  const follow = (): void => {
    const changed = setHiddenWord(words.exists(KEY) ? words.t(KEY) : null);
    if (!changed) return;
    const { was, now } = changed;
    useViewStore.setState(({ views }) => ({ views: new Map([...views].map(([key, view]) => [key, reword(view, was, now)])) }));
    useSSEStore.setState(({ feed, proxyFeed, sessions }) => ({ feed: reword(feed, was, now), proxyFeed: reword(proxyFeed, was, now), sessions: reword(sessions, was, now) }));
    // 화면마다 따로 둔 값은 다시 읽게 한다.
    useSSEStore.getState().markResync();
  };
  words.on('languageChanged', follow);
  // 첫 답이 언어 파일보다 먼저 올 수 있다.
  const ready = new Promise<void>((done) => {
    if (words.isInitialized) done();
    else words.on('initialized', () => done());
  }).then(follow);

  const readJson = Response.prototype.json;
  Response.prototype.json = async function json(this: Response): Promise<unknown> {
    if (!new URL(this.url, location.href).pathname.startsWith('/api/')) return readJson.call(this);
    const text = await this.text();
    if (hasHidden(text)) await ready;
    return JSON.parse(inWords(text));
  };
}
