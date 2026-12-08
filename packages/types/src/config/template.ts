/**
 * config/template — 기본 application.yml 본문을 만든다(파일 쓰기는 하지 않음 — ensure-config-file.ts 가 한다).
 *
 * 책임:
 *   - 사용자가 바꿀 만한 항목(featured)만 "한국어 설명 + 환경변수 이름 + 주석 처리된 기본값" 으로 적는다.
 *     나머지 키는 적지 않는다 — 파일에 직접 쓰면 적용되고, 전체 목록은 `spyglass config` 로 본다.
 *   - 옮겨 올 값(옛 spyglass.properties)이 주어지면 그 항목만 주석을 풀어 값을 적는다.
 *   - 옮기지 못한 줄(등록되지 않은 키·파일로 정할 수 없는 키)은 맨 끝에 주석으로 남긴다(값을 잃지 않게).
 *
 * 의존성: ./registry(CONFIG_DOMAINS·CONFIG_PROPERTIES), ./schema.
 * 호출 흐름: ensure-config-file.ts → renderConfigTemplate() → 파일 쓰기.
 */

import { CONFIG_ROOT, configPath, envNameForPath, type ConfigPropertyDef } from './schema';
import { CONFIG_DOMAINS } from './registry';

const INDENT = '    ';

/** yml 스칼라 — 정수는 그대로, 나머지는 큰따옴표(JSON 문자열은 YAML 큰따옴표 문자열과 같다). */
export function yamlScalar(value: string): string {
  return /^(0|-?[1-9]\d*)$/.test(value) ? value : JSON.stringify(value);
}

const HEADER = [
  '# spyglass 설정 파일 — Spring 의 application.yml 처럼 설정은 이 파일 하나에서 바꿉니다.',
  '#',
  '# 여기에는 바꿀 만한 값만 적어 두었습니다. 다른 설정과 지금 적용된 값·출처는 `spyglass config` 로 봅니다',
  '#   (거기 나온 키를 같은 들여쓰기로 이 파일에 적으면 적용됩니다).',
  '#',
  "# 바꾸는 법: 바꿀 줄 맨 앞의 '#' 을 지우고 값을 고친 뒤 서버를 다시 시작합니다.",
  '#   주석으로 남아 있는 값이 기본값입니다.',
  '#',
  '# 우선순위: 환경변수 > 이 파일 > 기본값',
  '#   환경변수 이름은 경로를 대문자·밑줄로 바꾼 것입니다(spyglass.server.port → SPYGLASS_SERVER_PORT).',
  '#   예전 이름(SPYGLASS_PORT 등)도 계속 받습니다.',
  '#',
  '# 이 파일은 처음 실행할 때 한 번만 만들어지며, 이후에는 spyglass 가 덮어쓰지 않습니다.',
  '',
];

function renderProperty(prefix: string, name: string, def: ConfigPropertyDef, migrated: string | undefined): string[] {
  const env = envNameForPath(configPath(prefix, name));
  const lines = [`${INDENT}# ${def.description}`];
  if (def.envOnly) {
    lines.push(`${INDENT}# 이 파일이 그 폴더 안에 있어 여기서는 정할 수 없습니다 — 환경변수 ${env} (예전 이름 ${def.legacyEnv}) 로만 바꿉니다.`);
    return lines;
  }
  const legacy = def.legacyEnv === env ? '' : ` (예전 이름 ${def.legacyEnv})`;
  lines.push(`${INDENT}# 환경변수: ${env}${legacy}${def.default === undefined ? ' · 기본값 없음' : ''}`);
  if (migrated !== undefined) {
    lines.push(`${INDENT}${name}: ${yamlScalar(migrated)}   # spyglass.properties 에서 옮김`);
  } else {
    lines.push(def.default === undefined ? `${INDENT}# ${name}:` : `${INDENT}# ${name}: ${yamlScalar(def.default)}`);
  }
  return lines;
}

/**
 * 기본 application.yml 본문.
 * @param migrated 옛 환경변수 이름(SettingKey) → 값. 이 항목들은 주석을 풀어 적는다.
 * @param leftovers 옮기지 못한 `KEY=VALUE` 줄 — 맨 끝에 주석으로 남긴다.
 */
export function renderConfigTemplate(migrated: Record<string, string> = {}, leftovers: string[] = []): string {
  const out = [...HEADER, `${CONFIG_ROOT}:`];
  for (const domain of CONFIG_DOMAINS) {
    // 바꿀 만한 항목(featured)과 옛 파일에서 옮겨 온 항목만 적는다. 적을 것이 없는 도메인은 블록째 생략.
    const entries = Object.entries(domain.properties as Record<string, ConfigPropertyDef>)
      .filter(([, def]) => def.featured || migrated[def.legacyEnv] !== undefined);
    if (entries.length === 0) continue;
    out.push('', `  # ── ${domain.title} (${CONFIG_ROOT}.${domain.prefix}.*) ──`, `  ${domain.prefix}:`);
    entries.forEach(([name, def], i) => {
      if (i > 0) out.push('');
      out.push(...renderProperty(domain.prefix, name, def, migrated[def.legacyEnv]));
    });
  }
  if (leftovers.length > 0) {
    out.push('', '# spyglass.properties 에서 옮기지 못한 줄(등록되지 않은 키이거나 이 파일로 정할 수 없는 키):');
    for (const l of leftovers) out.push(`#   ${l}`);
  }
  out.push('');
  return out.join('\n');
}
