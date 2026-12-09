/**
 * settings/hook-install.ts — 훅 설치 미리보기·백업 보관·되돌리기 지점 (E2)
 *
 * 책임:
 *   1) 설치 전후 hooks 를 이벤트별로 비교해 "무엇이 바뀌는지" 를 사람이 읽을 줄로 만든다(describeHookChanges).
 *      다른 도구가 단 훅이 지워지는 경우를 따로 골라 화면이 경고할 수 있게 한다.
 *   2) 미리보기와 적용 사이에 settings.json 이 바뀌었는지 알아내는 지문(settingsFingerprint).
 *      미리보기로 확인한 내용과 다른 파일 위에 덮어쓰지 않기 위해서다.
 *   3) 설치 백업을 지우지 않고 남긴다. 대신 종류별로 최근 BACKUP_KEEP 개만 둔다(pruneSettingsBackups).
 *   4) 설정 화면의 [되돌리기] 가 쓸 지점 — 가장 최근 설치 백업이 지금 파일과 다를 때만(findUndoPoint).
 *      되돌린 뒤에는 그 백업과 지금 파일이 같아져 버튼이 저절로 사라진다.
 *
 * 백업 이름(file-edit-toolkit 이 만든다):
 *   설치 전     settings.json.bak-YYYYMMDD-HHMMSS[-rand]
 *   되돌리기 전 settings.json.bak-YYYYMMDD-HHMMSS-pre-restore[-rand]
 *   이 두 모양만 다룬다. 다른 이름의 파일은 읽지도 지우지도 않는다.
 *
 * 의존성: node:fs/promises, node:crypto. settings.json 경로는 claude-hooks.getSettingsPath(HOME 을 따른다).
 *
 * @module settings/hook-install
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { getSettingsPath, type JsonValue, type SettingsObject } from './claude-hooks';

/** 종류별로 남길 백업 수 — 사용자 설정이 아니라 고정값(내재화 원칙). */
export const BACKUP_KEEP = 5;

/** settings.json 이 없을 때의 지문. */
export const MISSING_FINGERPRINT = 'missing';

/** 이벤트 하나의 변화. */
export interface HookChange {
  event: string;
  /** added: 새 이벤트, replaced: 내용이 바뀜, unchanged: 그대로. */
  kind: 'added' | 'replaced' | 'unchanged';
  /** 지워지는 줄(설치 전에만 있던 훅). */
  removed: string[];
  /** 새로 생기는 줄(설치 후에만 있는 훅). */
  added: string[];
  /** removed 중 spyglass 가 아닌 훅 — 다른 도구가 단 것이라 지워지면 그 도구가 멈춘다. */
  foreignRemoved: string[];
}

/** 백업 파일 하나. */
export interface SettingsBackup {
  path: string;
  kind: 'install' | 'pre-restore';
  mtimeMs: number;
}

/** 설정 화면 [되돌리기] 지점. */
export interface UndoPoint {
  backupPath: string;
  /** 백업을 만든 시각(= 설치한 시각). */
  createdAt: number;
}

const BACKUP_RE = /^settings\.json\.bak-\d{8}-\d{6}(?:-[a-z0-9]+)?(-pre-restore(?:-[a-z0-9]+)?)?$/;
const SPYGLASS_MARK = 'spyglass-collect.sh';

function isPlainObject(v: unknown): v is Record<string, JsonValue> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 이벤트 값(matcher 묶음 배열)을 훅 하나당 한 줄로 편다.
 *   보이는 문구: `[matcher] command` (matcher 가 없거나 '*' 이면 생략). command 가 없으면 JSON 그대로.
 *   비교 키: matcher + 훅 객체 전체 JSON — timeout 같은 옵션만 바뀌어도 다르다고 본다.
 */
function hookLines(value: JsonValue | undefined): Array<{ key: string; text: string }> {
  if (!Array.isArray(value)) return value === undefined ? [] : [{ key: JSON.stringify(value), text: JSON.stringify(value) }];
  const out: Array<{ key: string; text: string }> = [];
  for (const group of value) {
    if (!isPlainObject(group) || !Array.isArray(group.hooks)) {
      out.push({ key: JSON.stringify(group), text: JSON.stringify(group) });
      continue;
    }
    const matcher = typeof group.matcher === 'string' ? group.matcher : '';
    const prefix = matcher && matcher !== '*' ? `[${matcher}] ` : '';
    for (const hook of group.hooks) {
      const cmd = isPlainObject(hook) && typeof hook.command === 'string' ? hook.command : JSON.stringify(hook);
      out.push({ key: `${matcher}\u0000${JSON.stringify(hook)}`, text: `${prefix}${cmd}` });
    }
  }
  return out;
}

/**
 * 설치 전(current)과 후(merged)의 hooks 를 이벤트별로 비교한다. 이벤트 이름순.
 *   설치는 프로필에 있는 이벤트만 통째로 바꾸므로 merged 에 있는 이벤트만 본다(나머지는 그대로 남는다).
 */
export function describeHookChanges(current: SettingsObject, merged: SettingsObject): HookChange[] {
  const before = isPlainObject(current.hooks) ? current.hooks : {};
  const after = isPlainObject(merged.hooks) ? merged.hooks : {};
  const changes: HookChange[] = [];
  for (const event of Object.keys(after).sort()) {
    const had = event in before;
    if (had && JSON.stringify(before[event]) === JSON.stringify(after[event])) {
      changes.push({ event, kind: 'unchanged', removed: [], added: [], foreignRemoved: [] });
      continue;
    }
    const b = hookLines(before[event]);
    const a = hookLines(after[event]);
    const aKeys = new Set(a.map((l) => l.key));
    const bKeys = new Set(b.map((l) => l.key));
    const removed = b.filter((l) => !aKeys.has(l.key)).map((l) => l.text);
    const added = a.filter((l) => !bKeys.has(l.key)).map((l) => l.text);
    changes.push({
      event,
      kind: had ? 'replaced' : 'added',
      removed,
      added,
      foreignRemoved: removed.filter((t) => !t.includes(SPYGLASS_MARK)),
    });
  }
  return changes;
}

/** settings.json 원문의 sha256(앞 16자). 없으면 MISSING_FINGERPRINT. */
export async function settingsFingerprint(): Promise<string> {
  try {
    const text = await readFile(getSettingsPath(), 'utf-8');
    return createHash('sha256').update(text).digest('hex').slice(0, 16);
  } catch {
    return MISSING_FINGERPRINT;
  }
}

/** settings.json 이 있는데 JSON 객체로 읽히지 않으면 true — 설치하면 파일을 새로 쓰게 된다. */
export async function isSettingsUnreadable(): Promise<boolean> {
  let text: string;
  try {
    text = await readFile(getSettingsPath(), 'utf-8');
  } catch {
    return false; // 없음 — 새로 만드는 것이라 읽기 실패가 아니다.
  }
  try {
    return !isPlainObject(JSON.parse(text));
  } catch {
    return true;
  }
}

/** settings.json 백업 목록 — 최신순. 이름 규칙에 맞는 파일만. */
export async function listSettingsBackups(): Promise<SettingsBackup[]> {
  const dir = dirname(getSettingsPath());
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out: SettingsBackup[] = [];
  for (const name of names) {
    const m = BACKUP_RE.exec(name);
    if (!m) continue;
    const path = join(dir, name);
    try {
      const st = await stat(path);
      if (!st.isFile()) continue;
      out.push({ path, kind: m[1] ? 'pre-restore' : 'install', mtimeMs: st.mtimeMs });
    } catch {
      // 목록을 읽는 사이 지워짐 — 건너뛴다.
    }
  }
  // 같은 초에 만든 백업은 mtime 이 같을 수 있어 이름(시각이 들어 있다)으로 한 번 더 가른다.
  return out.sort((x, y) => y.mtimeMs - x.mtimeMs || basename(y.path).localeCompare(basename(x.path)));
}

/** 종류별로 최근 keep 개만 남기고 지운다. 지운 경로를 돌려준다(실패는 건너뛴다). */
export async function pruneSettingsBackups(keep: number = BACKUP_KEEP): Promise<string[]> {
  const all = await listSettingsBackups();
  const removed: string[] = [];
  for (const kind of ['install', 'pre-restore'] as const) {
    for (const b of all.filter((x) => x.kind === kind).slice(keep)) {
      try {
        await unlink(b.path);
        removed.push(b.path);
      } catch {
        // 권한·이미 없음 — 정리는 최선 노력.
      }
    }
  }
  return removed;
}

/**
 * [되돌리기] 지점 — 가장 최근 설치 백업이 지금 settings.json 과 다를 때만.
 *   같으면(이미 되돌렸거나 설치가 아무것도 바꾸지 않음) null 이라 버튼을 보이지 않는다.
 */
export async function findUndoPoint(): Promise<UndoPoint | null> {
  const latest = (await listSettingsBackups()).find((b) => b.kind === 'install');
  if (!latest) return null;
  let backupText: string;
  try {
    backupText = await readFile(latest.path, 'utf-8');
  } catch {
    return null;
  }
  let currentText: string | null = null;
  try {
    currentText = await readFile(getSettingsPath(), 'utf-8');
  } catch {
    currentText = null;
  }
  if (currentText === backupText) return null;
  return { backupPath: latest.path, createdAt: latest.mtimeMs };
}
