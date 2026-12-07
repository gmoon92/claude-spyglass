/**
 * settings — spyglass 설정 단일 출처(SSoT). Spring application.properties 와 같은 역할.
 *
 * 설정 파일: `~/.spyglass/config/spyglass.properties`
 *   - 형식: `KEY=VALUE` 한 줄에 하나, `#` 주석, 값의 앞뒤 따옴표는 벗긴다.
 *   - 셸에서도 그대로 읽힌다 — 수집 훅·`~/.zshrc` 함수가 같은 파일을 읽는다.
 *
 * 우선순위: 환경변수 > 설정 파일 > 아래 SETTINGS 의 기본값.
 *   (한 번만 바꿔 보고 싶을 때는 `SPYGLASS_PORT=… bun run dev` 처럼 환경변수로 덮는다.)
 *
 * 규칙: 코드에서 `process.env.SPYGLASS_*` 를 직접 읽지 않는다 — `setting()` 또는 `settingsEnv()` 만.
 *   새 설정은 SETTINGS 에 기본값·설명과 함께 등록한다. 지키는 테스트: types `settings-registry.test.ts`.
 *
 * 파일은 처음 읽을 때 한 번 읽고 경로별로 캐시한다(값을 바꾸면 서버 재시작으로 반영).
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface SettingDef {
  /** 미설정 시 값. undefined = 기본값 없음(꺼짐·자동 결정). */
  default?: string;
  description: string;
  /** 무엇이 바뀌는지 묶음 — 설정 화면·문서 정렬용. */
  group: 'server' | 'storage' | 'diag' | 'logs' | 'security' | 'paths' | 'tui' | 'hook' | 'release';
}

/** GLASS 를 전화 키패드로 친 번호(G=4 L=5 A=2 S=7 S=7). IANA 미할당·macOS 임시 포트 범위 밖. */
export const DEFAULT_SPYGLASS_PORT = 45277;

/** 모든 spyglass 설정. 여기 없는 키를 코드에서 읽으면 테스트가 실패한다. */
export const SETTINGS = {
  // --- server ---
  SPYGLASS_PORT: { default: String(DEFAULT_SPYGLASS_PORT), group: 'server', description: '서버·proxy 포트. Claude 세션의 ANTHROPIC_BASE_URL 이 이 포트를 가리킨다' },
  SPYGLASS_LEGACY_PORTS: { default: '9999', group: 'server', description: '전환 기간에 함께 받는 옛 포트(쉼표 구분). 빈 값이면 끔 — 옛 포트로 띄운 세션이 다 끝난 뒤 비운다' },
  SPYGLASS_HOST: { default: '127.0.0.1', group: 'server', description: '바인드 주소' },
  SPYGLASS_SHUTDOWN_TIMEOUT_MS: { default: '10000', group: 'server', description: '종료 시 진행 중 작업을 기다리는 최대 시간(ms)' },
  SPYGLASS_CORS_ORIGINS: { group: 'server', description: '추가로 허용할 CORS origin(쉼표 구분). 기본은 로컬 주소만' },
  SPYGLASS_LANG: { group: 'server', description: '서버·TUI 메시지 언어(ko|en). 없으면 시스템 언어' },
  SPYGLASS_WEB_ROOT: { group: 'paths', description: '웹 정적 파일 폴더. 없으면 packages/web/dist' },
  SPYGLASS_SKIP_BOOT_PREREQS: { group: 'server', description: '1 이면 기동 시 그래프 엔진·웹 빌드 보강을 건너뜀' },
  SPYGLASS_UPDATE_CHANNEL: { group: 'release', description: '설치 형태(git|tarball|desktop) — 자동 업데이트 경로 결정' },
  SPYGLASS_APP_VERSION: { group: 'release', description: '앱 버전 표기 덮어쓰기(데스크톱 번들용)' },

  // --- paths ---
  SPYGLASS_HOME: { group: 'paths', description: 'spyglass 데이터 루트. 없으면 ~/.spyglass' },
  SPYGLASS_DB_PATH: { group: 'paths', description: 'SQLite DB 경로. 없으면 <home>/spyglass.db' },
  SPYGLASS_MIGRATIONS_ROOT: { group: 'paths', description: '마이그레이션 SQL 폴더(데스크톱 번들용)' },
  SPYGLASS_PID_FILE: { group: 'paths', description: '데몬 PID 파일. 없으면 ~/.spyglass/server.pid' },

  // --- storage ---
  SPYGLASS_RETENTION_DAYS: { default: '30', group: 'storage', description: '원본 보존 일수. 지나면 삭제' },
  SPYGLASS_ARCHIVE_DAYS: { default: '7', group: 'storage', description: '이 일수가 지난 데이터는 DB 에서 압축 Archive 파일로 옮긴다(보존 일수보다 작아야 함). 0 이면 끔' },
  SPYGLASS_SUMMARY_RETENTION_DAYS: { default: '365', group: 'storage', description: '허브 요약 테이블 보존 일수' },
  SPYGLASS_VACUUM_FULL_THRESHOLD_MB: { default: '256', group: 'storage', description: 'auto_vacuum 이 FULL 인 DB 에서 full VACUUM 을 할 빈 공간 임계(MB)' },
  SPYGLASS_DISK_MIN_FREE_MB: { default: '200', group: 'storage', description: '남은 디스크가 이보다 작으면 비필수 쓰기 중단(MB)' },
  SPYGLASS_DISK_WARN_FREE_MB: { default: '1024', group: 'storage', description: '남은 디스크 경고 기준(MB)' },

  // --- security ---
  SPYGLASS_ENCRYPTION: { group: 'security', description: 'on 이면 본문 at-rest 암호화(AES-256-GCM)' },
  SPYGLASS_ENCRYPTION_KEY: { group: 'security', description: '암호화 키(base64 32B). 없으면 키 파일' },

  // --- diag / logs ---
  SPYGLASS_DIAG_ENABLED: { group: 'diag', description: '1 이면 진단 로그 파일·정보성 콘솔 출력(평문 payload 가 디스크에 남음)' },
  SPYGLASS_DIAG_LOG_DIR: { group: 'diag', description: '진단 로그 폴더. 없으면 ~/.spyglass/logs' },
  SPYGLASS_DIAG_RAW_SSE: { group: 'diag', description: '1 이면 proxy SSE 원문까지 진단 로그에' },
  SPYGLASS_RAW_LOG_RETENTION_DAYS: { default: '7', group: 'logs', description: '로그 파일 버킷 보존 일수' },
  SPYGLASS_SERVER_LOG: { group: 'logs', description: '서버 로그 파일 경로 덮어쓰기' },
  SPYGLASS_DAEMON_LOG: { group: 'logs', description: '데몬 stdout/stderr 경로 덮어쓰기' },

  // --- hook (수집 훅은 같은 파일을 셸에서 읽는다) ---
  SPYGLASS_HUB_ENV_KEYS: { group: 'hook', description: '수집 훅이 서버로 넘길 환경변수 허용 목록(쉼표 구분)' },
  SPYGLASS_TIMEOUT: { default: '1', group: 'hook', description: '수집 훅의 서버 요청 타임아웃(초)' },

  // --- tui ---
  SPYGLASS_API_URL: { group: 'tui', description: 'TUI 가 붙을 서버 주소. 없으면 http://127.0.0.1:<SPYGLASS_PORT>' },
  SPYGLASS_PROJECT: { group: 'tui', description: 'TUI 가 보여줄 프로젝트. 없으면 현재 폴더' },
  SPYGLASS_ALL_PROJECTS: { group: 'tui', description: '1 이면 TUI 가 전체 프로젝트를 보여줌' },
  SPYGLASS_NO_MOTION: { group: 'tui', description: '1 이면 TUI 애니메이션 끔' },
} as const satisfies Record<string, SettingDef>;

export type SettingKey = keyof typeof SETTINGS;

/** 설정 파일 경로 — HOME 기준(테스트는 preload 가 HOME 을 임시 폴더로 바꾼다). */
export function settingsFilePath(): string {
  const home = process.env.SPYGLASS_HOME
    || join(process.env.HOME || process.env.USERPROFILE || '/tmp', '.spyglass');
  return join(home, 'config', 'spyglass.properties');
}

/** `KEY=VALUE` 텍스트 파싱. 주석·빈 줄·잘못된 줄은 건너뛴다. */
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

const fileCache = new Map<string, Record<string, string>>();

/** 설정 파일 값(캐시). 파일이 없거나 읽기 실패면 {}. */
export function readSettingsFile(path = settingsFilePath()): Record<string, string> {
  const hit = fileCache.get(path);
  if (hit) return hit;
  let parsed: Record<string, string> = {};
  try {
    if (existsSync(path)) parsed = parseProperties(readFileSync(path, 'utf8'));
  } catch {
    parsed = {};
  }
  fileCache.set(path, parsed);
  return parsed;
}

/** 테스트 전용 — 파일 캐시 비우기. */
export function resetSettingsCacheForTests(): void {
  fileCache.clear();
}

export type SettingSource = 'env' | 'file' | 'default' | 'unset';

/** 값과 출처. 빈 문자열 환경변수도 "설정됨"으로 본다(명시적으로 끄는 용도). */
export function resolveSetting(key: SettingKey): { value: string | undefined; source: SettingSource } {
  const env = process.env[key];
  if (env !== undefined) return { value: env, source: 'env' };
  const file = readSettingsFile()[key];
  if (file !== undefined) return { value: file, source: 'file' };
  const def = (SETTINGS[key] as SettingDef).default;
  return def !== undefined ? { value: def, source: 'default' } : { value: undefined, source: 'unset' };
}

/** 설정값(문자열). 없으면 undefined. */
export function setting(key: SettingKey): string | undefined {
  return resolveSetting(key).value;
}

/** 정수 설정. 값이 없거나 정수가 아니면 레지스트리 기본값, 그것도 없으면 fallback. */
export function settingInt(key: SettingKey, fallback?: number): number | undefined {
  const n = parseInt(setting(key) ?? '', 10);
  if (Number.isFinite(n)) return n;
  const d = parseInt((SETTINGS[key] as SettingDef).default ?? '', 10);
  return Number.isFinite(d) ? d : fallback;
}

/** 1/true/on/yes 면 true. */
export function settingFlag(key: SettingKey): boolean {
  const v = (setting(key) ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

/**
 * `env` 객체를 인자로 받는 함수(테스트 주입용)에 넘길 병합 env — 기본값 < 파일 < process.env.
 * 등록된 SPYGLASS_* 키만 채우고 나머지는 process.env 그대로.
 */
export function settingsEnv(): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(SETTINGS) as SettingKey[]) {
    if (merged[key] === undefined) {
      const v = setting(key);
      if (v !== undefined) merged[key] = v;
    }
  }
  return merged;
}

/** 설정 화면·CLI 용 — 모든 설정의 현재 값·출처·기본값·설명. 키 값은 가린다. */
export function describeSettings(): Array<{ key: SettingKey; value: string | null; source: SettingSource; default: string | null; description: string; group: string }> {
  return (Object.keys(SETTINGS) as SettingKey[]).map((key) => {
    const def = SETTINGS[key] as SettingDef;
    const { value, source } = resolveSetting(key);
    const secret = key === 'SPYGLASS_ENCRYPTION_KEY';
    return {
      key,
      value: value === undefined ? null : secret ? '********' : value,
      source,
      default: def.default ?? null,
      description: def.description,
      group: def.group,
    };
  });
}

/** 기본 포트로 만든 서버 주소 — TUI·CLI·안내 문구용. */
export function spyglassBaseUrl(): string {
  const host = setting('SPYGLASS_HOST') ?? '127.0.0.1';
  return `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${settingInt('SPYGLASS_PORT', DEFAULT_SPYGLASS_PORT)}`;
}
