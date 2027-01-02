/**
 * term-consistency.test.ts — 화면 용어 통일 회귀 가드 (ux-clarity D4)
 *
 * 책임:
 *   - 같은 개념을 여러 표기로 쓰던 문제(캐시 적중 7가지 표기, Proxy/프록시, orphan/미등록 호출,
 *     도구 호출/도구 실행, Turn/턴, zh Token/令牌/词元 …)가 다시 생기지 않게 막는다.
 *   - 언어별 "쓰지 않는 표기" 가 locales 5개 파일(badges·common·request·session·ui) 값 어디에도 없어야 한다.
 *     `{{tokens}}` 같은 치환 변수는 번역 대상이 아니라 빼고 본다.
 *   - 기준표: claude-hub `.claude/.tmp/extensions/spyglass-ux/glossary.md`(3단계 D4, 메인 승인 2026-12-09).
 *
 *   - 저장소의 용어집(docs/product/5.8/words.md)의 「쓰지 않을 말」이 한국어에 새로 들어오지 않아야 한다.
 *     낱말을 여기 베끼지 않고 용어집의 표를 읽는다. 세지 않는 말도 용어집이 정한다.
 *
 * 의존성: packages/web/locales/{ko,en,ja,zh}/*.json 을 test-support/locales 로 읽는다(i18next 초기화 불필요).
 *
 * 호출 흐름: vitest → loadValues(lang) → 언어별 BANNED 정규식 → 걸린 키 목록이 비어 있어야 통과.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LOCALES_DIR, loadLocale } from '../../test-support/locales';

/** 언어 → [쓰지 않는 표기, 통일어 설명]. 식별자(proxy_requests·system_hash 등)는 단어 경계로 피한다. */
const BANNED: Record<'ko' | 'en' | 'ja' | 'zh', Array<[RegExp, string]>> = {
  ko: [
    [/히트/, '캐시 적중률 / 캐시 읽기 / 문서 건강은 제때 불림'],
    [/Cache Hit|Hit Rate/i, '캐시 적중률'],
    [/등록비용|Creation/, '캐시 쓰기'],
    [/(?<![\w-])[Pp]roxy(?![\w-])/, '프록시'],
    [/(?<![\w-])[Hh]ook(?![\w-])/, '훅'],
    [/orphan/i, '미등록 호출'],
    [/도구 호출/, '도구 실행'],
    [/사용자 프롬프트|프롬프트 행|프롬프트 캐시/, '사용자 입력 / 캐시'],
    [/Turn/, '턴'],
    [/(?<![\w-])tokens?(?![\w-])/i, '토큰'],
    [/로드 실패|로딩 실패/, '불러오기 실패'],
    [/Graph DB/, '관계 흐름 그래프'],
    [/응답시간/, '응답 시간'],
    [/실시간 세션|Live Pulse/, '활성 세션'],
    [/Anomaly|비정상 패턴/, '이상 감지'],
    [/정상 (?:동작|작동) 중/, '정상'],
    [/낱말/, '단어'],
  ],
  en: [
    [/Hit Rate/, 'Cache hit rate'],
    [/(?<![\w-])Creation(?![\w-])/, 'Cache write'],
    [/orphan/i, 'unregistered call'],
    [/\bload failed\b/i, 'Failed to load'],
    [/Live Pulse|Live session/, 'active sessions'],
    [/Graph DB/, 'relationship graph'],
  ],
  ja: [
    [/(?<![\w-])proxy(?![\w-])/i, 'プロキシ'],
    [/命中/, 'キャッシュヒット率'],
    [/読取/, 'キャッシュ読み取り'],
    [/Hit Rate/, 'キャッシュヒット率'],
    [/(?<![\w-])Creation(?![\w-])/, 'キャッシュ書き込み'],
    [/Turn/, 'ターン'],
    [/(?<![\w-])tokens?(?![\w-])/i, 'トークン'],
    [/孤立/, '未登録の呼び出し'],
    [/ライブセッション|Live Pulse/, 'アクティブセッション'],
    [/Anomaly/, '異常検知'],
    [/Graph DB/, '関係フローグラフ'],
  ],
  zh: [
    [/令牌|词元/, 'token'],
    [/钩子/, 'hook'],
    [/(?<![\w-])proxy(?![\w-])/i, '代理'],
    [/回合/, '轮次'],
    [/Turn/, '轮次'],
    [/Hit Rate/, '缓存命中率'],
    [/(?<![\w-])Creation(?![\w-])/, '缓存写入'],
    [/孤立/, '未登记调用'],
    [/实时会话|Live Pulse/, '活跃会话'],
    [/Anomaly/, '异常检测'],
    [/Graph DB/, '关系流图'],
  ],
};

/** 언어 폴더의 모든 json 값을 `ns:key` → 문자열로 모은다(평평한 키, test-support/locales). */
function loadValues(lang: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of readdirSync(join(LOCALES_DIR, lang)).filter((f) => f.endsWith('.json'))) {
    const ns = file.slice(0, -'.json'.length);
    for (const [k, v] of Object.entries(loadLocale(lang, ns))) out.set(`${ns}:${k}`, v);
  }
  return out;
}

describe.each(Object.keys(BANNED) as Array<keyof typeof BANNED>)('용어 통일(D4) — %s', (lang) => {
  const values = loadValues(lang);
  it.each(BANNED[lang].map(([re, to]) => [String(re), re, to] as const))('%s 를 쓰지 않는다', (_name, re, to) => {
    const hits = [...values].filter(([, v]) => re.test(v.replace(/\{\{[^}]*\}\}/g, ''))).map(([k, v]) => `${k} = ${v.slice(0, 60)} (→ ${to})`);
    expect(hits).toEqual([]);
  });
});

const WORDS_MD = readFileSync(join(LOCALES_DIR, '../../../docs/product/5.8/words.md'), 'utf8');

/** 용어집 표의 마지막 칸 「쓰지 않을 말」. 괄호 안의 설명은 빼고 쉼표로 나눈다. */
function unwantedWords(md: string): string[] {
  const skip = new Set(/\*\*세지 않는 말\*\*: ([^.]+)\./.exec(md)![1]!.split(',').map((w) => w.trim()));
  const words: string[] = [];
  let inTable = false;
  for (const line of md.split('\n')) {
    if (!line.startsWith('|')) { inTable = false; continue; }
    const cell = line.split('|').at(-2)!.trim();
    if (cell === '쓰지 않을 말') { inTable = true; continue; }
    if (inTable && !/^-+$/.test(cell)) words.push(...cell.replace(/\([^)]*\)/g, '').split(',').map((w) => w.trim()));
  }
  return [...new Set(words)].filter((w) => w !== '' && !skip.has(w));
}

/** 낱말만으로는 다른 말에 걸리는 것. */
const AS_PATTERN: Record<string, RegExp> = {
  세션: /세션(?! ID)/,
  턴: /(?<!패|스)턴/,
  'n% 참': /(?:\}\}|\d)% 참/,
};

/** 복사해 가는 글의 본문은 세지 않는다. */
const COPIED_TEXT = /^ui:again\.(ask\.|wall\..*-line$)/;

/** 아직 옛 말이 남은 열쇠의 수(앞말마다). 고치면 줄이고, 늘리지 않는다. 여기 없는 앞말은 0 이다. */
const LEFT: Record<string, number> = {
  'session:rows': 6, 'session:session-detail': 22, 'ui:anomaly': 6, 'ui:detail-view': 3, 'ui:docs-health': 97,
  'ui:home-detail': 1, 'ui:home-period': 1, 'ui:home-pulse': 3, 'ui:html': 8, 'ui:left-panel': 3, 'ui:llm-input': 7,
  'ui:meta-docs-view': 9, 'ui:panels': 6, 'ui:rail': 1, 'ui:session-head': 6, 'ui:sessions-list': 6, 'ui:stat-tooltip': 8,
  'ui:syslib': 6, 'ui:tool-stats': 1, 'ui:usage-insights': 2, 'ui:usage-view': 14, 'ui:weekly': 4,
};

it('용어집의 「쓰지 않을 말」이 한국어에 남은 것보다 늘지 않는다', () => {
  const patterns = unwantedWords(WORDS_MD).map((w) => AS_PATTERN[w] ?? new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const hits: Record<string, string[]> = {};
  for (const [k, v] of loadValues('ko')) {
    if (COPIED_TEXT.test(k)) continue;
    const re = patterns.find((p) => p.test(v));
    if (re) (hits[k.split('.')[0]!] ??= []).push(`${k} = ${v.slice(0, 60)} (${re.source})`);
  }
  expect(Object.entries(hits).filter(([head, list]) => list.length > (LEFT[head] ?? 0))).toEqual([]);
});

/** 글이 실제로 하는 일, 화면에서 쓰는 말과 어긋났던 자리. [무엇, 언어, 열쇠, 글이 맞아야 하는 식] */
const SAYS: Array<[string, string, string, RegExp]> = [
  ['설정 파일에 넣는 것은 여러 줄이다', 'ko', 'ui:fix.proxy-sentence', /^(?!.*한 줄)/],
  ['설정 파일에 넣는 것은 여러 줄이다', 'en', 'ui:fix.proxy-sentence', /^(?!.*one line)/i],
  ['설정 파일에 넣는 것은 여러 줄이다', 'ja', 'ui:fix.proxy-sentence', /^(?!.*1行)/],
  ['설정 파일에 넣는 것은 여러 줄이다', 'zh', 'ui:fix.proxy-sentence', /^(?!.*一行)/],
  ['누가 알리는지 적는다', 'ko', 'ui:settings-pane.bell.head', /앱이/],
  ['누가 알리는지 적는다', 'en', 'ui:settings-pane.bell.head', /\bapp\b/i],
  ['누가 알리는지 적는다', 'ja', 'ui:settings-pane.bell.head', /アプリ/],
  ['누가 알리는지 적는다', 'zh', 'ui:settings-pane.bell.head', /应用会/],
  ['새 판을 까는 중은 화면 새로 고침과 다른 말이다', 'ja', 'ui:window.update-installing', /アップデート/],
  ['값은 그 화면이 보이는 동안에만 쌓인다', 'ko', 'ui:mac.hour-since', /보는 동안/],
  ['값은 그 화면이 보이는 동안에만 쌓인다', 'en', 'ui:mac.hour-since', /\bwhile\b/i],
  ['값은 그 화면이 보이는 동안에만 쌓인다', 'ja', 'ui:mac.hour-since', /表示中/],
  ['값은 그 화면이 보이는 동안에만 쌓인다', 'zh', 'ui:mac.hour-since', /显示此画面时/],
];

it.each(SAYS)('%s: %s %s', (_why, lang, key, re) => {
  expect(loadValues(lang).get(key)).toMatch(re);
});

it('일본어 정렬 단추 둘은 가장 좁은 목록에서 한 줄에 선다', () => {
  // 216px 목록에서 좌우 여백과 단추 안 여백, 사이를 빼면 13px 전각 글자 12자까지 들어간다.
  const values = loadValues('ja');
  const letters = [...values.get('ui:talks.sort.recent')!, ...values.get('ui:talks.sort.full')!];
  expect(letters.length).toBeLessThanOrEqual(12);
});

it('설치 안내는 화면을 「Spyglass 화면」, 앱을 「앱」이라 부른다', () => {
  expect(readFileSync(join(LOCALES_DIR, '../../../docs/install-guide.md'), 'utf8')).not.toContain('대시보드');
});

it('설치 안내는 관계 그래프가 소스로 켰을 때만 켜진다고 적는다', () => {
  const guide = readFileSync(join(LOCALES_DIR, '../../../docs/install-guide.md'), 'utf8');
  expect(guide).toContain('관계 그래프는 소스로 켰을 때만 켜집니다.');
  expect(guide).not.toMatch(/그래프는 항상 켜져|(?<!소스로 켠 서버에는 )그래프를 끄는 옵션/);
});

it('용어집에서 「쓰지 않을 말」을 읽는다', () => {
  const words = unwantedWords(WORDS_MD);
  expect(words).toEqual(expect.arrayContaining(['부탁', '쓴 양', '세션', '도는 중', '「또」']));
  expect(words).not.toContain('모양');
});
