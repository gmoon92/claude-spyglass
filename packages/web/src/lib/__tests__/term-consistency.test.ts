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
 * 의존성: packages/web/locales/{ko,en,ja,zh}/*.json 을 파일로 직접 읽는다(i18next 초기화 불필요).
 *
 * 호출 흐름: vitest → loadValues(lang) → 언어별 BANNED 정규식 → 걸린 키 목록이 비어 있어야 통과.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../locales');

/** 언어 → [쓰지 않는 표기, 통일어 설명]. 식별자(proxy_requests·system_hash 등)는 단어 경계로 피한다. */
const BANNED: Record<'ko' | 'en' | 'ja' | 'zh', Array<[RegExp, string]>> = {
  ko: [
    [/히트/, '캐시 적중률 / 캐시 읽기'],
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
    [/(?<![\w-])tokens?(?![\w-])/i, '词元'],
    [/令牌/, '词元'],
    [/(?<![\w-])proxy(?![\w-])/i, '代理'],
    [/回合/, '轮次'],
    [/Turn/, '轮次'],
    [/Hit Rate/, '缓存命中率'],
    [/(?<![\w-])Creation(?![\w-])/, '缓存写入'],
    [/孤立/, '未登记调用'],
    [/(?<![\w-])Hook(?![\w-])/, '钩子'],
    [/实时会话|Live Pulse/, '活跃会话'],
    [/Anomaly/, '异常检测'],
    [/Graph DB/, '关系流图'],
  ],
};

/** 언어 폴더의 모든 json 값을 `ns:a.b.c` → 문자열로 펼친다. */
function loadValues(lang: string): Map<string, string> {
  const out = new Map<string, string>();
  const dir = join(LOCALES_DIR, lang);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const ns = file.slice(0, -'.json'.length);
    const walk = (node: unknown, path: string[]): void => {
      if (typeof node === 'string') out.set(`${ns}:${path.join('.')}`, node);
      else if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) walk(v, [...path, k]);
      }
    };
    walk(JSON.parse(readFileSync(join(dir, file), 'utf8')), []);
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
