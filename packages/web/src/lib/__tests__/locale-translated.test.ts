/**
 * locale-translated.test.ts — 영문 그대로 남아 있던 문구가 ko·ja·zh 에서 번역돼 있는지 지키는 회귀 가드 (D3)
 *
 * 배경: 키는 4개 언어에 모두 있었지만 값이 영문 그대로라 한국어 화면에 'bloated 71%'·
 *   '↑5× larger than parent row'·'↺ Reset' 이 나왔다.
 * D8: 'dedup 카탈로그'·'payload decode'·'system_hash' 처럼 내부 용어로만 상황을 말하던 안내문을
 *   무슨 일인지·왜 그런지 알 수 있는 문장으로 바꿨다. 4개 언어 모두 내부 용어가 돌아오지 않게 지킨다.
 *
 * 의존성: packages/web/locales/{ko,en,ja,zh}/ui.json 을 파일로 직접 읽는다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../locales');
const LANGS = ['ko', 'ja', 'zh'] as const;
/** 번역돼야 하는 키와, 값에 남으면 안 되는 영문 표기. */
const MUST_TRANSLATE: Record<string, RegExp> = {
  'anomaly.bloated-sys.critical.label': /bloated/i,
  'anomaly.bloated-sys.critical.tooltip': /\b(system|user)\b/,
  'anomaly.agent-spike.summary': /larger than|parent row/i,
};

type Json = Record<string, unknown>;

function at(obj: Json, path: string): string {
  const v = path.split('.').reduce<unknown>((o, k) => (o as Json | undefined)?.[k], obj);
  if (typeof v !== 'string') throw new Error(`missing string key: ${path}`);
  return v;
}

describe.each(LANGS)('영문 그대로였던 문구 번역 — %s', (lang) => {
  const ui = JSON.parse(readFileSync(join(LOCALES_DIR, lang, 'ui.json'), 'utf8')) as Json;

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
  const ui = JSON.parse(readFileSync(join(LOCALES_DIR, lang, 'ui.json'), 'utf8')) as Json;

  it.each(Object.entries(PLAIN_MESSAGES))('%s 에 내부 용어가 없다', (key, jargon) => {
    expect(at(ui, key)).not.toMatch(jargon);
  });

  it('서버 연결 끊김 배너가 어떤 서버인지와 가능한 원인을 말한다', () => {
    const msg = at(ui, 'html.error-banner.msg');
    expect(msg).toContain('spyglass');
    expect(msg.length).toBeGreaterThan(20);
  });
});
