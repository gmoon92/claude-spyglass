/**
 * settings — 기존 설정 API 의 호환층. 실제 정의·해석은 ./config/ 에 있다.
 *
 * 새 구조(./config):
 *   - 설정 파일: `${SPYGLASS_HOME:-~/.spyglass}/config/application.yml` (Spring application.yml 과 같은 역할)
 *   - 도메인별 선언: config/domains/{server,paths,storage,graph,crypto,logging,hook,tui,release}.ts
 *   - 우선순위: 새 환경변수(SPYGLASS_SERVER_PORT) > 옛 환경변수(SPYGLASS_PORT) > application.yml
 *               > 옛 spyglass.properties > 기본값.
 *
 * 이 파일의 책임: 옛 이름(SPYGLASS_PORT 등)을 키로 받는 기존 함수들이 그대로 동작하게 하는 것뿐이다.
 *   새 소비 코드는 옛 이름 대신 config/app-config 의 `config.<domain>.<name>` 을 쓴다.
 *
 * 규칙: 코드에서 `process.env.SPYGLASS_*` 를 직접 읽지 않는다 — `setting()` 또는 `settingsEnv()` 만.
 *   새 설정은 config/domains/ 의 해당 도메인 파일에 등록한다. 지키는 테스트: types `settings-registry.test.ts`.
 *
 * 의존성: ./config(registry·loader).
 * 호출 흐름: 각 패키지 → setting()/settingInt()/... → config/loader.resolveProperty().
 */

import {
  CONFIG_PROPERTIES,
  configPropertyByKey,
  legacyPropertiesPath,
  parseProperties as parsePropertiesText,
  readLegacyProperties,
  resetConfigCache,
  resolveProperty,
  type SettingKey,
  type SettingSource,
} from './config';
import { DEFAULT_SPYGLASS_PORT } from './config/domains/server';

export { DEFAULT_SPYGLASS_PORT };
export type { SettingKey, SettingSource };

export interface SettingDef {
  /** 미설정 시 값. undefined = 기본값 없음(꺼짐·자동 결정). */
  default?: string;
  description: string;
  /** 속한 도메인(config/domains 의 prefix) — 설정 화면·문서 정렬용. */
  group: 'server' | 'paths' | 'storage' | 'graph' | 'crypto' | 'logging' | 'hook' | 'tui' | 'release';
}

/** 옛 이름 → 정의. 도메인 파일에서 만든 읽기 전용 보기(여기 없는 키를 코드에서 읽으면 테스트가 실패한다). */
export const SETTINGS: Readonly<Record<SettingKey, SettingDef>> = Object.fromEntries(
  CONFIG_PROPERTIES.map((p) => [p.key, { default: p.def.default, description: p.def.description, group: p.domain as SettingDef['group'] }]),
) as Record<SettingKey, SettingDef>;

/** 옛 설정 파일(spyglass.properties) 경로 — 기존 호출자 호환용. 새 파일은 config 의 configFilePath(). */
export function settingsFilePath(): string {
  return legacyPropertiesPath();
}

/** `KEY=VALUE` 텍스트 파싱(옛 properties 형식). */
export function parseProperties(text: string): Record<string, string> {
  return parsePropertiesText(text);
}

/** 옛 설정 파일 값(캐시). 파일이 없거나 읽기 실패면 {}. */
export function readSettingsFile(path = settingsFilePath()): Record<string, string> {
  return readLegacyProperties(path);
}

/** 테스트 전용 — 설정 파일 캐시 비우기(application.yml·properties 모두). */
export function resetSettingsCacheForTests(): void {
  resetConfigCache();
}

/** 값과 출처. 빈 문자열 환경변수도 "설정됨"으로 본다(명시적으로 끄는 용도). */
export function resolveSetting(key: SettingKey): { value: string | undefined; source: SettingSource } {
  const { value, source } = resolveProperty(key);
  return { value, source };
}

/** 설정값(문자열). 없으면 undefined. */
export function setting(key: SettingKey): string | undefined {
  return resolveProperty(key).value;
}

/** 정수 설정. 값이 없거나 정수가 아니면 등록된 기본값, 그것도 없으면 fallback. */
export function settingInt(key: SettingKey, fallback?: number): number | undefined {
  const n = parseInt(setting(key) ?? '', 10);
  if (Number.isFinite(n)) return n;
  const d = parseInt(configPropertyByKey(key)?.def.default ?? '', 10);
  return Number.isFinite(d) ? d : fallback;
}

/** 1/true/on/yes 면 true. */
export function settingFlag(key: SettingKey): boolean {
  const v = (setting(key) ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

/**
 * `env` 객체를 인자로 받는 함수(테스트 주입용)에 넘길 병합 env — 옛 이름 키에 최종 적용값을 채운다.
 * 옛 이름이 process.env 에 이미 있으면 그대로 두고(새 이름이 우선이면 새 이름 값으로 덮는다), 나머지는 process.env 그대로.
 */
export function settingsEnv(): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...process.env };
  for (const p of CONFIG_PROPERTIES) {
    const r = resolveProperty(p.key);
    if (r.value !== undefined && (merged[p.key] === undefined || r.origin === p.env)) merged[p.key] = r.value;
  }
  return merged;
}

/** 설정 화면·`spyglass config` 명령용 한 줄. */
export interface SettingDescription {
  /** 옛 환경변수 이름(호환 키). */
  key: SettingKey;
  /** yml 경로(spyglass.<domain>.<name>). */
  path: string;
  /** 새 환경변수 이름. */
  env: string;
  /** 실제 적용값. 비밀 값은 가린다. */
  value: string | null;
  source: SettingSource;
  /** env 면 읽은 환경변수 이름, file 이면 파일 경로. */
  origin: string | null;
  default: string | null;
  description: string;
  group: SettingDef['group'];
}

/** 모든 설정의 실제 적용값·출처·기본값·설명. 비밀 값(암호화 키)은 가린다. */
export function describeSettings(): SettingDescription[] {
  return CONFIG_PROPERTIES.map((p) => {
    const { value, source, origin } = resolveProperty(p.key);
    return {
      key: p.key,
      path: p.path,
      env: p.env,
      value: value === undefined ? null : p.def.secret ? '********' : value,
      source,
      origin: origin ?? null,
      default: p.def.default ?? null,
      description: p.def.description,
      group: p.domain as SettingDef['group'],
    };
  });
}

/** 기본 포트로 만든 서버 주소 — TUI·CLI·안내 문구용. */
export function spyglassBaseUrl(): string {
  const host = setting('SPYGLASS_HOST') ?? '127.0.0.1';
  return `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${settingInt('SPYGLASS_PORT', DEFAULT_SPYGLASS_PORT)}`;
}
