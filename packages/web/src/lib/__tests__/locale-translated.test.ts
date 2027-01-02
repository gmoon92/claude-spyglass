/**
 * locale-translated.test.ts — 영문 그대로 남아 있던 문구가 ko·ja·zh 에서 번역돼 있는지 지키는 회귀 가드 (D3)
 *
 * 배경: 키는 4개 언어에 모두 있었지만 값이 영문 그대로라 한국어 화면에 'bloated 71%'·
 *   '↑5× larger than parent row'·'↺ Reset' 이 나왔다.
 * D8: 'dedup 카탈로그'·'payload decode'·'system_hash' 처럼 내부 용어로만 상황을 말하던 안내문을
 *   무슨 일인지·왜 그런지 알 수 있는 문장으로 바꿨다. 4개 언어 모두 내부 용어가 돌아오지 않게 지킨다.
 *
 * 의존성: packages/web/locales/{ko,en,ja,zh}/ui.json 을 test-support/locales 로 읽는다.
 */
import i18next from 'i18next';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { loadLocale } from '../../test-support/locales';
import type { FlatLocale } from '../locale-flat';

const LANGS = ['ko', 'ja', 'zh'] as const;
/** 번역돼야 하는 키와, 값에 남으면 안 되는 영문 표기. */
const MUST_TRANSLATE: Record<string, RegExp> = {
  'anomaly.bloated-sys.critical.label': /bloated/i,
  'anomaly.bloated-sys.critical.tooltip': /\b(system|user)\b/,
  'anomaly.agent-spike.summary': /larger than|parent row/i,
};

function at(flat: FlatLocale, key: string): string {
  const v = flat[key];
  if (typeof v !== 'string') throw new Error(`missing string key: ${key}`);
  return v;
}

describe.each(LANGS)('영문 그대로였던 문구 번역 — %s', (lang) => {
  const ui = loadLocale(lang, 'ui');

  it.each(Object.entries(MUST_TRANSLATE))('%s', (key, english) => {
    expect(at(ui, key)).not.toMatch(english);
  });

  it('관계 그래프 되돌리기 버튼이 번역돼 있다(zh 는 이미 重置)', () => {
    expect(at(ui, 'meta-docs-view.flow.reset-label')).not.toMatch(/Reset/);
  });
});

/** D8 — 내부 용어 없이 원인을 말해야 하는 안내문. */
const PLAIN_MESSAGES: Record<string, RegExp> = {
  'syslib.no-prompts': /dedup/i,
  'llm-input.payload-decode-failed': /payload|decode|デコード|解码/i,
  'llm-input.system-load-failed': /system_hash/,
};

describe.each(['ko', 'en', 'ja', 'zh'] as const)('막연한·내부 용어 안내문 교체(D8) — %s', (lang) => {
  const ui = loadLocale(lang, 'ui');

  it.each(Object.entries(PLAIN_MESSAGES))('%s 에 내부 용어가 없다', (key, jargon) => {
    expect(at(ui, key)).not.toMatch(jargon);
  });

  it('서버 연결 끊김 배너가 어떤 서버인지와 가능한 원인을 말한다', () => {
    const msg = at(ui, 'html.error-banner.msg');
    expect(msg).toContain('spyglass');
    expect(msg.length).toBeGreaterThan(20);
  });
});

describe.each([
  ['ja', /(\{\{\w+\}\}|\d) +(件|回|日|ターン|つ|トークン|時間|分|秒|倍|か所|語|行)/],
  ['zh', /(\{\{\w+\}\}|\d) +(个|次|天|小时|分钟|秒|条|轮|倍|行|步|份|处|句)/],
] as const)('수와 단위는 붙여 쓴다 — %s', (lang, apart) => {
  it.each(['ui', 'session', 'badges', 'common', 'request'])('%s.json', (ns) => {
    expect(Object.entries(loadLocale(lang, ns)).filter(([, text]) => apart.test(String(text)))).toEqual([]);
  });
});

it.each(['ui', 'session', 'badges', 'common', 'request'])('영어는 하나와 여럿을 「(s)」로 뭉치지 않는다 — %s.json', (ns) => {
  expect(Object.entries(loadLocale('en', ns)).filter(([, text]) => /\(s\)/.test(String(text)))).toEqual([]);
});

/** 새 앱에서 열 수 없는 옛 화면의 글. 옛 화면을 지울 때 함께 지운다. */
const OLD_SCREENS = /^(chart|detail-view|docs-health|left-panel|llm-input|main|meta-docs-view|sessions-list|syslib|usage-insights|usage-view|weekly)\./;
/** 수가 하나가 될 수 없는 글. */
const NEVER_ONE = [
  // 둘이나 셋부터만 보인다
  'alerts.failures-detail', 'docs-flow.after-tip', 'docs-flow.before-tip', 'living.stuck', 'menubar.stuck', 'now.fail.lead', 'now.fail.lead-same', 'now.missing.lead',
  'settings-pane.disk.todo-stuck', 'settings-view.sheet.diag.cleanup.failed', 'settings-view.sheet.storage.cleanup.done-backups',
  'talks.fact.used-together', 'talks.sift.groups', 'talks.sift.title', 'talks.turn.split', 'talks.wall.again', 'today.why-many', 'tool-stats.blocked-row',
  // 이레가 넘는 기간
  'docs-detail.unused', 'help.glossary.retention.desc', 'settings-pane.disk.keep', 'settings-view.sheet.storage.cleanup.backup-without-originals',
  'settings-view.sheet.storage.cleanup.days-option', 'settings-view.sheet.storage.cleanup.left-raw', 'settings-view.sheet.storage.cleanup.sessions-sub',
  'settings-view.sheet.storage.retention-raw',
  // 토큰과 글자의 수
  'html.requests-panel.cache-tip-tokens', 'load.desc-chars', 'load.desc-total', 'load.size', 'save.raw', 'save.raw-write',
  'stat-tooltip.point-hover.accumulated', 'stat-tooltip.point-hover.accumulated-with-limit', 'stat-tooltip.point-hover.delta',
  'today.tokens', 'today.why-full', 'trim.saved', 'trim.tokens',
  // 정한 시간(LONG_REST_HOURS)
  'trim.why-idle-today',
  // 훅 전체의 수, 괜찮을 때라 안 그리는 덧글, 하나일 때의 글이 living.done-one 으로 따로 있는 것
  'settings-view.sheet.result.hooks-partial', 'settings-view.sheet.diag.limit.reading-hint', 'living.done',
];
/** s 로 끝나도 여럿이 아닌 낱말. */
const SINGULAR = new Set(['is', 'was', 'has', 'does', 'this', 'its', 'as', 'us', 'always', 'less', 'across', 'unless', 'vs', 'access', 'address', 'process', 'progress', 'status', 'success']);
/** 수 바로 뒤 네 낱말 안에 여럿의 낱말이나 동사가 오나. */
const saysMany = (text: string): boolean => [...text.matchAll(/\{\{\w+\}\}((?: +[A-Za-z'-]+){1,4})/g)].some(([, tail]) =>
  tail!.trim().split(/ +/).some((w) => /^(are|were|have)$/.test(w) || (/[a-z]s$/.test(w) && !SINGULAR.has(w.toLowerCase()))));

describe('영어는 하나와 여럿을 가른다', () => {
  const en = loadLocale('en', 'ui');

  it('수 뒤에 여럿의 낱말이 오면 하나일 때의 글(_one)이 있다', () => {
    const lacking = Object.entries(en).filter(([key, text]) => !key.endsWith('_one') && !(`${key}_one` in en) && !OLD_SCREENS.test(key) && saysMany(String(text))).map(([key]) => key);
    // 목록에 있는데 더는 안 걸리는 것도 떨어진다. 목록에서 지운다.
    expect(lacking.sort()).toEqual([...NEVER_ONE].sort());
  });

  it('하나일 때의 글이 있는 열쇠는 부르는 줄이 count 를 넘긴다', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '../..');
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.includes('__tests__'));
    const missing = files.flatMap((f) => [...readFileSync(join(src, f), 'utf8').matchAll(/'ui:([\w.-]+)'(?: : 'ui:[\w.-]+')?, (\{[^}]*\})/g)]
      .filter(([, key, vars]) => `${key}_one` in en && !/[{,] *count *[:,}]|\.\.\.inDays\(/.test(vars!)).map(([, key]) => `${f} ${key}`));
    expect(missing).toEqual([]);
  });

  it('수가 둘인 글은 저마다 가른다', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'en', resources: { en: { ui: en } }, keySeparator: false, interpolation: { escapeValue: false } });
    const said = (n: number, days: number): string => i18n.t('ui:again.times-said', { n, days, count: n });
    expect([said(1, 1), said(1, 2), said(3, 1), said(3, 2)]).toEqual(['1 time on 1 day', '1 time on 2 days', '3 times on 1 day', '3 times on 2 days']);
    expect(i18n.t('ui:load.used', { n: '5', days: 1, count: 5 })).toBe('Used 5 times in the last 1 day');
  });
});
