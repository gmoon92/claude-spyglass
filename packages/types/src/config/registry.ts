/**
 * config/registry — 모든 설정 도메인을 한 목록으로 모은다(Spring 이 @ConfigurationProperties 빈을 모으는 자리).
 *
 * 책임:
 *   - CONFIG_DOMAINS: 도메인 순서(= 기본 application.yml 의 블록 순서).
 *   - CONFIG_PROPERTIES: 도메인을 펼친 평평한 목록 — 각 항목의 yml 경로·새 환경변수·옛 환경변수(SettingKey)를 미리 계산.
 *   - SettingKey 유니온 타입(옛 환경변수 이름) — 기존 호환층 API 의 키 타입.
 *   새 도메인은 domains/ 에 파일을 만들고 CONFIG_DOMAINS 에 한 줄 더하면 끝난다.
 *
 * 의존성: ./schema, ./domains/*.
 * 호출 흐름: loader.ts(해석)·template.ts(기본 yml)·../settings.ts(호환층) 가 이 목록만 본다.
 */

import { configPath, envNameForPath, type ConfigPropertyDef } from './schema';
import { serverConfig } from './domains/server';
import { pathsConfig } from './domains/paths';
import { storageConfig } from './domains/storage';
import { graphConfig } from './domains/graph';
import { cryptoConfig } from './domains/crypto';
import { loggingConfig } from './domains/logging';
import { hookConfig } from './domains/hook';
import { tuiConfig } from './domains/tui';
import { releaseConfig } from './domains/release';

/** 도메인 목록. 순서가 기본 application.yml 의 블록 순서다. */
export const CONFIG_DOMAINS = [
  serverConfig,
  pathsConfig,
  storageConfig,
  graphConfig,
  cryptoConfig,
  loggingConfig,
  hookConfig,
  tuiConfig,
  releaseConfig,
] as const;

type Domain = (typeof CONFIG_DOMAINS)[number];
type PropertyOf<D> = D extends { properties: infer P } ? P[keyof P] : never;

/** 설정 키 = 옛 환경변수 이름(SPYGLASS_PORT 등). 기존 setting('SPYGLASS_PORT') 호출을 그대로 받기 위한 타입. */
export type SettingKey = PropertyOf<Domain> extends infer X ? (X extends { legacyEnv: infer K extends string } ? K : never) : never;

/** 펼친 항목 하나. */
export interface ConfigProperty {
  /** 옛 환경변수 이름 = 호환층 키. */
  readonly key: SettingKey;
  /** 도메인 prefix(예: 'storage'). */
  readonly domain: string;
  /** 도메인 안의 이름(예: 'retention-days'). */
  readonly name: string;
  /** yml 경로(예: 'spyglass.storage.retention-days'). */
  readonly path: string;
  /** 새 환경변수 이름(예: 'SPYGLASS_STORAGE_RETENTION_DAYS'). */
  readonly env: string;
  readonly def: ConfigPropertyDef;
}

/** 모든 항목(도메인 순서 → 선언 순서). */
export const CONFIG_PROPERTIES: readonly ConfigProperty[] = CONFIG_DOMAINS.flatMap((d) =>
  Object.entries(d.properties as Record<string, ConfigPropertyDef>).map(([name, def]) => {
    const path = configPath(d.prefix, name);
    return { key: def.legacyEnv as SettingKey, domain: d.prefix, name, path, env: envNameForPath(path), def };
  }),
);

const BY_KEY = new Map<string, ConfigProperty>(CONFIG_PROPERTIES.map((p) => [p.key, p]));

/** 옛 환경변수 이름(SettingKey)으로 항목 찾기. 등록되지 않은 키면 undefined. */
export function configPropertyByKey(key: string): ConfigProperty | undefined {
  return BY_KEY.get(key);
}
