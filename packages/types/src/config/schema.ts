/**
 * config/schema — 설정 도메인을 선언하는 틀(Spring `@ConfigurationProperties` 의 클래스 선언부에 해당).
 *
 * 책임:
 *   - 설정 한 항목(ConfigPropertyDef)과 도메인 묶음(ConfigDomainDef)의 모양을 정한다.
 *   - yml 경로(`spyglass.<domain>.<name>`) → 새 환경변수 이름(`SPYGLASS_<DOMAIN>_<NAME>`) 규칙(relaxed binding)을 한 곳에 둔다.
 *
 * 의존성: 없음(순수 타입 + 함수). 도메인 파일(domains/*.ts)·registry.ts·loader.ts 가 이 파일을 import 한다.
 *
 * 호출 흐름:
 *   domains/<x>.ts 가 defineConfigDomain({...}) 로 자기 키를 선언 → registry.ts 가 모아 평평한 목록을 만든다
 *   → loader.ts 가 그 목록으로 환경변수·yml·기본값을 해석한다.
 */

/** 값의 종류 — 기본 yml 을 쓸 때 따옴표 여부와 설명 문구에만 쓴다(해석 결과는 항상 문자열). */
export type ConfigValueType = 'string' | 'int' | 'flag' | 'list' | 'path';

/** 설정 한 항목. 값은 지금과 같이 문자열로 다룬다(정수·플래그 해석은 settingInt/settingFlag). */
export interface ConfigPropertyDef {
  /** 옛 환경변수 이름(= 기존 SETTINGS 키). 계속 받는다. 옛 이름이 없는 새 키는 새 환경변수 이름을 그대로 적는다. */
  readonly legacyEnv: string;
  readonly type: ConfigValueType;
  /** 미설정 시 값. undefined = 기본값 없음(꺼짐·자동 결정). */
  readonly default?: string;
  /** 한국어 설명 — 기본 application.yml 주석과 describeSettings 에 그대로 나간다. */
  readonly description: string;
  /** true 면 describeSettings 가 값을 가린다. */
  readonly secret?: boolean;
  /** true 면 환경변수로만 받는다(yml 이 이 값 아래에 있어 파일로 정할 수 없는 항목 — 예: 데이터 루트). */
  readonly envOnly?: boolean;
  /**
   * true 면 처음 만드는 application.yml 에 적는다 — 사용자가 바꿀 만한 값만(포트·보존·Archive·암호화).
   * 나머지는 파일에 적지 않는다: 내부 값까지 늘어놓으면 "바꿔야 하나?" 하는 신호가 된다(2026-12-08 결정).
   * 적지 않은 키도 yml 에 직접 쓰면 그대로 적용되고, 전체 목록·실제 값은 `spyglass config` 로 본다.
   */
  readonly featured?: boolean;
}

/** 도메인 하나 — yml 의 `spyglass.<prefix>` 블록 하나에 대응한다. */
export interface ConfigDomainDef {
  /** yml 블록 이름(kebab-case). 예: 'server' → `spyglass.server.*` */
  readonly prefix: string;
  /** 기본 yml 블록 머리 주석에 쓰는 한국어 이름. */
  readonly title: string;
  /** 키 이름(kebab-case) → 항목. 선언 순서가 기본 yml 의 순서다. */
  readonly properties: Readonly<Record<string, ConfigPropertyDef>>;
}

/** 도메인 선언 도우미 — 리터럴 타입(옛 환경변수 이름)을 살려 SettingKey 유니온을 만들 수 있게 한다. */
export function defineConfigDomain<const D extends ConfigDomainDef>(domain: D): D {
  return domain;
}

/** yml 최상위 키. 모든 경로는 `spyglass.` 로 시작한다. */
export const CONFIG_ROOT = 'spyglass';

/** 도메인·키 → yml 경로. 예: ('server', 'legacy-ports') → 'spyglass.server.legacy-ports' */
export function configPath(prefix: string, name: string): string {
  return `${CONFIG_ROOT}.${prefix}.${name}`;
}

/** relaxed binding — 'spyglass.server.legacy-ports' → 'SPYGLASS_SERVER_LEGACY_PORTS' */
export function envNameForPath(path: string): string {
  return path.replace(/[.-]/g, '_').toUpperCase();
}
