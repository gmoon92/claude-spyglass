/**
 * config/loader — 설정값 해석기. `${SPYGLASS_HOME:-~/.spyglass}/config/application.yml` 을 읽어 항목 하나의 최종 값을 정한다.
 *
 * 우선순위(높은 것부터):
 *   1. 새 환경변수   SPYGLASS_<DOMAIN>_<NAME>   (relaxed binding — spyglass.server.port → SPYGLASS_SERVER_PORT)
 *   2. 옛 환경변수   SPYGLASS_PORT 등          (기존 이름, 계속 받음)
 *   3. application.yml
 *   4. spyglass.properties (옛 설정 파일 — ensureConfigFile 이 yml 로 옮기기 전까지 읽기 전용 대비책)
 *   5. 도메인 파일의 기본값
 *   빈 문자열 환경변수도 "설정됨"으로 본다(명시적으로 끄는 용도 — 예: SPYGLASS_LEGACY_PORTS=).
 *
 * 실패 처리: yml 문법 오류·최상위가 객체가 아님 → 경로마다 경고 한 번(console.warn) 후 파일이 없는 것처럼 동작.
 *   서버가 설정 파일 하나 때문에 죽지 않게 한다. 오류 내용은 configFileError() 로 읽는다(상태 API·doctor 가 "설정 파일 오류" 로 보인다).
 *
 * 캐시: 파일은 처음 읽을 때 한 번 읽고 경로별로 캐시한다(값을 바꾸면 서버 재시작으로 반영). 테스트는 resetConfigCache().
 *
 * 의존성: node:fs·node:path, yaml, ./registry.
 * 호출 흐름: ../settings.ts(호환층: setting/resolveSetting/describeSettings) → resolveProperty() → readConfigFile()/readLegacyProperties().
 *   ensure-config-file.ts 도 configFilePath()/legacyPropertiesPath()/parseProperties() 를 쓴다.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { CONFIG_PROPERTIES, configPropertyByKey, type ConfigProperty, type SettingKey } from './registry';

export type SettingSource = 'env' | 'file' | 'default' | 'unset';

/** 해석 결과 — 값·출처와 함께 어디서 왔는지(환경변수 이름 또는 파일 경로). */
export interface ResolvedProperty {
  value: string | undefined;
  source: SettingSource;
  /** source 가 env 면 실제로 읽은 환경변수 이름, file 이면 파일 경로. */
  origin?: string;
}

// ---------------------------------------------------------------------------
// 경로
// ---------------------------------------------------------------------------

/** 환경변수 값 — 새 이름 우선, 없으면 옛 이름. */
function envValue(p: ConfigProperty): { value: string; name: string } | undefined {
  const fresh = process.env[p.env];
  if (fresh !== undefined) return { value: fresh, name: p.env };
  const legacy = process.env[p.key];
  if (legacy !== undefined) return { value: legacy, name: p.key };
  return undefined;
}

/** 데이터 루트 — 환경변수(새·옛 이름)만 본다. yml 이 이 폴더 아래에 있으므로 파일로 정할 수 없다. */
export function configHome(): string {
  const home = envValue(configPropertyByKey('SPYGLASS_HOME')!)?.value;
  return home || join(process.env.HOME || process.env.USERPROFILE || '/tmp', '.spyglass');
}

/** 설정 파일 경로 — `<home>/config/application.yml`. */
export function configFilePath(): string {
  return join(configHome(), 'config', 'application.yml');
}

/** 옛 설정 파일 경로 — `<home>/config/spyglass.properties`. */
export function legacyPropertiesPath(): string {
  return join(configHome(), 'config', 'spyglass.properties');
}

// ---------------------------------------------------------------------------
// 파일 읽기
// ---------------------------------------------------------------------------

const ymlCache = new Map<string, Record<string, string>>();
const propertiesCache = new Map<string, Record<string, string>>();
const warned = new Set<string>();
/** 경로별 마지막 읽기 오류 — 상태 화면이 "기본값으로 동작 중" 을 알리는 근거. */
const fileErrors = new Map<string, string>();

function warnOnce(path: string, message: string): void {
  if (warned.has(path)) return;
  warned.add(path);
  console.warn(`[spyglass] 설정 파일을 읽지 못해 기본값으로 동작합니다 — ${path}: ${message}`);
}

/** yml 값 하나를 문자열로. 숫자·불리언은 문자열로, 목록은 쉼표로 잇는다. null 은 미설정. */
function scalarToString(v: unknown): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (Array.isArray(v)) return v.map((x) => String(x)).join(',');
  if (typeof v === 'object') return undefined;
  return String(v);
}

/** 중첩 객체 → 점 경로 평평한 맵. `server: {port: 1}` 과 `server.port: 1` 을 똑같이 다룬다. */
function flatten(obj: Record<string, unknown>, prefix: string, out: Record<string, string>): void {
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      flatten(v as Record<string, unknown>, path, out);
    } else {
      const s = scalarToString(v);
      if (s !== undefined) out[path] = s;
    }
  }
}

/** yml 텍스트 → `spyglass.x.y` 경로별 문자열 값. 문법 오류면 throw. 비어 있으면 {}. */
export function parseConfigYaml(text: string): Record<string, string> {
  const doc: unknown = parse(text, { prettyErrors: false });
  if (doc === null || doc === undefined) return {};
  if (typeof doc !== 'object' || Array.isArray(doc)) throw new Error('최상위가 키-값 객체가 아닙니다');
  const out: Record<string, string> = {};
  flatten(doc as Record<string, unknown>, '', out);
  return out;
}

/** application.yml 값(캐시). 파일이 없으면 {}, 읽기·문법 오류면 경고 한 번 후 {}. */
export function readConfigFile(path = configFilePath()): Record<string, string> {
  const hit = ymlCache.get(path);
  if (hit) return hit;
  let parsed: Record<string, string> = {};
  try {
    if (existsSync(path)) parsed = parseConfigYaml(readFileSync(path, 'utf8'));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    fileErrors.set(path, message);
    warnOnce(path, message);
    parsed = {};
  }
  ymlCache.set(path, parsed);
  return parsed;
}

/** application.yml 을 읽지 못한 이유 한 줄. 정상이거나 파일이 없으면 null. 아직 안 읽었으면 지금 읽는다(캐시). */
export function configFileError(path = configFilePath()): string | null {
  readConfigFile(path);
  return fileErrors.get(path) ?? null;
}

/** `KEY=VALUE` 텍스트 파싱(옛 spyglass.properties). 주석·빈 줄·잘못된 줄은 건너뛴다. */
export function parseProperties(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/** 옛 spyglass.properties 값(캐시). 파일이 없거나 읽기 실패면 {}. */
export function readLegacyProperties(path = legacyPropertiesPath()): Record<string, string> {
  const hit = propertiesCache.get(path);
  if (hit) return hit;
  let parsed: Record<string, string> = {};
  try {
    if (existsSync(path)) parsed = parseProperties(readFileSync(path, 'utf8'));
  } catch {
    parsed = {};
  }
  propertiesCache.set(path, parsed);
  return parsed;
}

/**
 * application.yml 에 적혀 있지만 아무 값에도 쓰이지 않는 키(yml 경로, 이름순).
 *   - 등록되지 않은 키: 버전이 오르며 지운 키(4.13~4.15 의 graph.install-timeout-seconds·release.update-check-interval-minutes 등)나 오타.
 *   - 환경변수로만 정하는 키(envOnly — paths.home): 파일에 적어도 무시된다.
 *   조용히 무시되면 사용자는 적용됐다고 믿는다 — doctor·상태 API(config detail)·진단 정보가 이 목록으로 알린다.
 *   파일이 없거나 읽지 못하면 빈 목록(읽기 오류는 configFileError 가 따로 알린다).
 */
export function ignoredConfigKeys(path = configFilePath()): string[] {
  const used = new Set(CONFIG_PROPERTIES.filter((p) => !p.def.envOnly).map((p) => p.path));
  return Object.keys(readConfigFile(path)).filter((k) => !used.has(k)).sort();
}

/** 테스트 전용 — 파일 캐시와 경고 기록 비우기. */
export function resetConfigCache(): void {
  ymlCache.clear();
  propertiesCache.clear();
  warned.clear();
  fileErrors.clear();
}

// ---------------------------------------------------------------------------
// 해석
// ---------------------------------------------------------------------------

/** 항목 하나의 최종 값·출처. 우선순위는 파일 머리 주석 참고. */
export function resolveProperty(key: SettingKey): ResolvedProperty {
  const p = configPropertyByKey(key);
  if (!p) return { value: undefined, source: 'unset' };

  const env = envValue(p);
  if (env) return { value: env.value, source: 'env', origin: env.name };

  if (!p.def.envOnly) {
    const ymlPath = configFilePath();
    const yml = readConfigFile(ymlPath)[p.path];
    if (yml !== undefined) return { value: yml, source: 'file', origin: ymlPath };

    const propsPath = legacyPropertiesPath();
    const prop = readLegacyProperties(propsPath)[p.key];
    if (prop !== undefined) return { value: prop, source: 'file', origin: propsPath };
  }

  return p.def.default !== undefined
    ? { value: p.def.default, source: 'default' }
    : { value: undefined, source: 'unset' };
}

