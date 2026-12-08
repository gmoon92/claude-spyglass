/**
 * config/app-config — 도메인별 설정 객체(`config.storage.retentionDays`). Spring 에서 `@ConfigurationProperties`
 * 빈을 주입받아 `props.getRetentionDays()` 로 읽는 자리에 해당한다.
 *
 * 책임:
 *   - 도메인 선언(domains/*.ts)에서 타입 있는 읽기 전용 객체를 만든다 — kebab-case 키는 camelCase 속성으로,
 *     값은 선언된 종류(type)에 맞게 바꿔 돌려준다.
 *       int  → number (기본값이 없으면 number | undefined). 정수가 아니면 기본값으로(settingInt 와 같은 규칙).
 *       flag → boolean. 1/true/on/yes(대소문자 무관)면 true — yml 에 `true` 라고 적어도 켜진다.
 *       list → readonly string[]. 쉼표로 나누고 앞뒤 공백·빈 칸을 뺀다(빈 값 = 빈 목록 = 끔).
 *       string/path → string (기본값이 없으면 string | undefined). 빈 문자열은 그대로 돌려준다.
 *   - configDefaults(선언 기본값)·configRaw(변환 전 문자열) 보기도 같은 모양으로 만든다.
 *   - 값은 속성을 읽을 때마다 loader.resolveProperty 로 해석한다(파일은 loader 가 캐시) — 테스트가 환경변수를
 *     바꾸면 바로 반영된다. 모듈 로드 때 한 번 읽어 상수로 쓰는 것은 소비 코드의 선택이다.
 *
 * 소비 코드는 옛 환경변수 이름을 키로 받는 호환층(settings.ts) 대신 이 객체를 쓴다. 새 키는 domains/ 에 선언하면
 * 여기에 저절로 생긴다(이 파일을 고칠 일은 값 종류가 새로 생길 때뿐).
 *
 * 의존성: ./registry(CONFIG_DOMAINS), ./loader(resolveProperty), ./schema(타입).
 * 호출 흐름: server/storage/storage-graph/tui → config.<domain>.<name> (getter) → readValue() → resolveProperty().
 */

import { CONFIG_DOMAINS, type SettingKey } from './registry';
import { resolveProperty } from './loader';
import type { ConfigPropertyDef } from './schema';

// ---------------------------------------------------------------------------
// 타입 — 도메인 선언에서 자동으로 만든다
// ---------------------------------------------------------------------------

/** 'retention-days' → 'retentionDays' */
type CamelCase<S extends string> = S extends `${infer H}-${infer T}` ? `${H}${Capitalize<CamelCase<T>>}` : S;

/** 항목 선언 → 읽는 값의 타입. */
type ValueOf<P> = P extends { type: 'flag' }
  ? boolean
  : P extends { type: 'list' }
    ? readonly string[]
    : P extends { type: 'int' }
      ? P extends { default: string } ? number : number | undefined
      : P extends { default: string } ? string : string | undefined;

type Domain = (typeof CONFIG_DOMAINS)[number];

type DomainView<D extends Domain> = {
  readonly [K in keyof D['properties'] as CamelCase<K & string>]: ValueOf<D['properties'][K]>;
};

type RawDomainView<D extends Domain> = {
  readonly [K in keyof D['properties'] as CamelCase<K & string>]: string | undefined;
};

/** 전체 설정 객체 타입 — `config.server.port`, `config.storage.retentionDays` … */
export type AppConfig = { readonly [D in Domain as CamelCase<D['prefix']>]: DomainView<D> };

/** 변환 전 문자열 보기 — `configRaw.storage.archiveDays` 는 '' / 'abc' 도 그대로 돌려준다. */
export type RawAppConfig = { readonly [D in Domain as CamelCase<D['prefix']>]: RawDomainView<D> };

// ---------------------------------------------------------------------------
// 값 변환
// ---------------------------------------------------------------------------

const TRUE_VALUES = new Set(['1', 'true', 'on', 'yes']);

function camelCase(s: string): string {
  return s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

/** 항목 하나를 선언된 종류에 맞게 읽는다. */
function readValue(def: ConfigPropertyDef): unknown {
  const raw = resolveProperty(def.legacyEnv as SettingKey).value;
  switch (def.type) {
    case 'flag':
      return TRUE_VALUES.has((raw ?? '').trim().toLowerCase());
    case 'list':
      return (raw ?? '').split(',').map((v) => v.trim()).filter((v) => v.length > 0);
    case 'int': {
      const n = parseInt(raw ?? '', 10);
      if (Number.isFinite(n)) return n;
      const d = parseInt(def.default ?? '', 10);
      return Number.isFinite(d) ? d : undefined;
    }
    default:
      return raw;
  }
}

/** 기본값을 선언된 종류로 — 소비 코드가 "잘못된 값이면 기본값" 폴백에 쓴다(숫자를 두 군데 적지 않게). */
function defaultValue(def: ConfigPropertyDef): unknown {
  if (def.type === 'int') {
    const d = parseInt(def.default ?? '', 10);
    return Number.isFinite(d) ? d : undefined;
  }
  if (def.type === 'flag') return TRUE_VALUES.has((def.default ?? '').trim().toLowerCase());
  if (def.type === 'list') return (def.default ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  return def.default;
}

function buildView<T = AppConfig>(read: (def: ConfigPropertyDef) => unknown): T {
  const root: Record<string, object> = {};
  for (const domain of CONFIG_DOMAINS) {
    const view: Record<string, unknown> = {};
    for (const [name, def] of Object.entries(domain.properties as Record<string, ConfigPropertyDef>)) {
      Object.defineProperty(view, camelCase(name), { enumerable: true, get: () => read(def) });
    }
    root[camelCase(domain.prefix)] = Object.freeze(view);
  }
  return Object.freeze(root) as unknown as T;
}

/** 실제 적용값(환경변수 > application.yml > 옛 properties > 기본값). 읽을 때마다 해석한다. */
export const config: AppConfig = buildView(readValue);

/** 도메인 파일에 선언된 기본값만 — 잘못된 설정값을 버리고 돌아갈 자리. 예: `configDefaults.storage.retentionDays` (30). */
export const configDefaults: AppConfig = buildView(defaultValue);

/**
 * 변환하지 않은 문자열 값(미설정이면 undefined). "잘못된 값이면 기본값" 이 아니라 "잘못된 값·빈 값이면 끔" 처럼
 * 값 모양 자체를 따져야 하는 소비 코드만 쓴다(예: storage Archive 경계 — `SPYGLASS_ARCHIVE_DAYS=` 로 끈다).
 */
export const configRaw: RawAppConfig = buildView<RawAppConfig>((def) => resolveProperty(def.legacyEnv as SettingKey).value);
