/**
 * config/ensure-config-file — 처음 실행 때 `<home>/config/application.yml` 을 만든다.
 *
 * 책임:
 *   - 파일이 없을 때만 만든다. 있으면 절대 덮어쓰지 않는다(쓰기 플래그 'wx' — 동시에 두 프로세스가 불러도 안전).
 *   - 옛 `<home>/config/spyglass.properties` 가 있으면 그 값을 해당 항목에 주석을 풀어 옮긴다.
 *     properties 파일은 지우지 않는다(셸 수집 훅이 아직 읽는다).
 *   - 만든 뒤 로더 캐시를 비워 같은 프로세스에서 바로 반영되게 한다.
 *
 * 의존성: node:fs·node:path, ./loader(경로·properties 파싱·캐시), ./registry, ./template.
 * 호출 흐름: (다음 작업에서) 서버 기동·`spyglass config` 명령 → ensureConfigFile() → renderConfigTemplate() → writeFileSync.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { configFilePath, legacyPropertiesPath, parseProperties, resetConfigCache } from './loader';
import { configPropertyByKey, type SettingKey } from './registry';
import { renderConfigTemplate } from './template';

export interface EnsureConfigFileResult {
  path: string;
  /** 이번 호출로 새로 만들었으면 true. 이미 있었으면 false(내용은 그대로). */
  created: boolean;
  /** spyglass.properties 에서 옮긴 키(옛 환경변수 이름). */
  migrated: SettingKey[];
  /** 옮기지 못한 properties 키. */
  skipped: string[];
}

/** application.yml 이 없으면 기본 파일을 만든다. 있으면 아무것도 하지 않는다. */
export function ensureConfigFile(): EnsureConfigFileResult {
  const path = configFilePath();
  if (existsSync(path)) return { path, created: false, migrated: [], skipped: [] };

  const migrated: Record<string, string> = {};
  const leftovers: string[] = [];
  const skipped: string[] = [];
  const propsPath = legacyPropertiesPath();
  if (existsSync(propsPath)) {
    try {
      for (const [k, v] of Object.entries(parseProperties(readFileSync(propsPath, 'utf8')))) {
        const p = configPropertyByKey(k);
        if (p && !p.def.envOnly) migrated[k] = v;
        else { leftovers.push(`${k}=${v}`); skipped.push(k); }
      }
    } catch {
      // 읽지 못하면 옮기지 않고 기본 파일만 만든다 — 원본은 그대로 남아 로더가 계속 읽는다.
    }
  }

  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(path, renderConfigTemplate(migrated, leftovers), { encoding: 'utf8', flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return { path, created: false, migrated: [], skipped: [] };
    throw e;
  }
  resetConfigCache();
  return { path, created: true, migrated: Object.keys(migrated) as SettingKey[], skipped };
}
