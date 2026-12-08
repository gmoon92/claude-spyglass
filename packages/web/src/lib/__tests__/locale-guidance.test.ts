/**
 * locale-guidance.test.ts — 화면 안내 문구가 실제 화면·사용자 말과 맞는지 지키는 회귀 가드 (A4·A11)
 *
 * 책임:
 *   - 프록시 안내문이 가리키는 [버튼 이름] 이 연동 화면에 실제로 있는 통합 설치 버튼 라벨과 같은지.
 *     연동 화면은 Proxy 패널에 onInstall 을 넘기지 않아(IntegrationPanel) 프록시 단독 설치 버튼이 없다.
 *   - 포트 변경 안내가 아래 예시(설정 파일 한 줄, ServerPanelView)와 다른 방법(환경변수)을 말하지 않는지.
 *   - 세션 컨텍스트 차트 툴팁에 구현 세부(마이그레이션·SQL·DB 시드)가 들어가지 않는지.
 *
 * 의존성: packages/web/locales/{ko,en,ja,zh}/ui.json 을 파일로 직접 읽는다(i18next 초기화 불필요).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../locales');
const LANGS = ['ko', 'en', 'ja', 'zh'] as const;

type Json = Record<string, unknown>;

function loadUi(lang: string): Json {
  return JSON.parse(readFileSync(join(LOCALES_DIR, lang, 'ui.json'), 'utf8')) as Json;
}

function at(obj: Json, path: string): string {
  const v = path.split('.').reduce<unknown>((o, k) => (o as Json | undefined)?.[k], obj);
  if (typeof v !== 'string') throw new Error(`missing string key: ${path}`);
  return v;
}

describe.each(LANGS)('안내 문구 정합 — %s', (lang) => {
  const ui = loadUi(lang);
  const installAll = at(ui, 'settings-view.integration.install-all');

  it.each(['settings-view.proxy.marker-explain-body', 'settings-view.proxy.action-help', 'settings-view.proxy.health.warn'])(
    '%s 의 [버튼] 은 연동 화면의 통합 설치 버튼 라벨이다',
    (key) => {
      const buttons = [...at(ui, key).matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
      expect(buttons.length).toBeGreaterThan(0);
      for (const b of buttons) expect(b).toBe(installAll);
    },
  );

  it('포트 변경 안내는 환경변수를 말하지 않는다(예시는 설정 파일 한 줄)', () => {
    expect(at(ui, 'settings-view.server.port-change-hint')).not.toMatch(/환경변수|env var|環境変数|环境变量/i);
  });

  it('오류율 툴팁의 강조 기준은 화면 코드와 같은 1% 다(TimelineMeta.tsx errCardCls)', () => {
    const desc = at(ui, 'stat-tooltip.err.desc');
    expect(desc).toContain('1%');
    expect(desc).not.toContain('5%');
    expect(desc).not.toContain('tool_call');
  });

  it('컨텍스트 차트 툴팁에 구현 세부(마이그레이션·SQL·DB 시드·헤더 토큰)가 없다', () => {
    const desc = at(ui, 'stat-tooltip.context-growth.desc');
    expect(desc).not.toMatch(/Migration|SQL|model_limits|anthropic-beta|context-1m|input_tokens/);
  });
});
