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
 *   설치 전     settings.json.spyglass-bak-YYYYMMDD-HHMMSS[-rand]
 *   되돌리기 전 settings.json.spyglass-bak-YYYYMMDD-HHMMSS-pre-restore[-rand]
 *   이 두 모양만 다룬다. 다른 이름의 파일은 읽지도 지우지도 않는다.
 *
 * 의존성: 백업 목록·정리·되돌리기 지점·지문은 backup-history.ts(셸 프로필과 공용)에 위임한다.
 *   settings.json 경로는 claude-hooks.getSettingsPath(HOME 을 따른다).
 *
 * @module settings/hook-install
 */
import { readFile } from 'node:fs/promises';
import { getSettingsPath, SPYGLASS_HOOK_MARK, type JsonValue, type SettingsObject } from './claude-hooks';
import {
  BACKUP_KEEP,
  fileFingerprint,
  findUndoPoint as findUndoPointOf,
  listBackups,
  pruneBackups,
  type BackupEntry,
  type UndoPoint,
} from './backup-history';

export { BACKUP_KEEP, MISSING_FINGERPRINT, type UndoPoint } from './backup-history';

/** 이벤트 하나의 변화. */
export interface HookChange {
  event: string;
  /** added: 새 이벤트, replaced: 내용이 바뀜, removed: 이벤트가 통째로 빠짐(은퇴 이벤트), unchanged: 그대로. */
  kind: 'added' | 'replaced' | 'removed' | 'unchanged';
  /** 지워지는 줄(설치 전에만 있던 훅). */
  removed: string[];
  /** 새로 생기는 줄(설치 후에만 있는 훅). */
  added: string[];
  /** removed 중 spyglass 가 아닌 훅 — 다른 도구가 단 것이라 지워지면 그 도구가 멈춘다. */
  foreignRemoved: string[];
}

/** 백업 파일 하나(backup-history BackupEntry 와 같다). */
export type SettingsBackup = BackupEntry;

function isPlainObject(v: unknown): v is Record<string, JsonValue> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 이벤트 값(matcher 묶음 배열)을 훅 하나당 한 줄로 편다.
 *   보이는 문구: `[matcher] command` (matcher 가 없거나 '*' 이면 생략). command 가 없으면 JSON 그대로.
 *   비교 키: matcher + 훅 객체 전체 JSON — timeout 같은 옵션만 바뀌어도 다르다고 본다.
 *   options: 명령 말고 적힌 것. 지워지는 줄과 생기는 줄의 문구가 같을 때만 뒤에 붙여 무엇이 다른지 보인다.
 */
interface HookLine { key: string; text: string; options?: string }

function hookLines(value: JsonValue | undefined): HookLine[] {
  if (!Array.isArray(value)) return value === undefined ? [] : [{ key: JSON.stringify(value), text: JSON.stringify(value) }];
  const out: HookLine[] = [];
  for (const group of value) {
    if (!isPlainObject(group) || !Array.isArray(group.hooks)) {
      out.push({ key: JSON.stringify(group), text: JSON.stringify(group) });
      continue;
    }
    const matcher = typeof group.matcher === 'string' ? group.matcher : '';
    const prefix = matcher && matcher !== '*' ? `[${matcher}] ` : '';
    for (const hook of group.hooks) {
      const cmd = isPlainObject(hook) && typeof hook.command === 'string' ? hook.command : JSON.stringify(hook);
      const { command: _command, type: _type, ...options } = isPlainObject(hook) ? hook : {};
      out.push({ key: `${matcher}\u0000${JSON.stringify(hook)}`, text: `${prefix}${cmd}`, options: JSON.stringify(options) });
    }
  }
  return out;
}

/** lines 가운데 other 에 없는 것. 같은 훅이 둘이었다가 하나가 되면 그 하나도 없어진 것이다. */
function linesMissingFrom(other: HookLine[], lines: HookLine[]): HookLine[] {
  const left = new Map<string, number>();
  for (const { key } of other) left.set(key, (left.get(key) ?? 0) + 1);
  return lines.filter(({ key }) => {
    const n = left.get(key) ?? 0;
    left.set(key, n - 1);
    return n <= 0;
  });
}

function textsOf(lines: HookLine[], opposite: HookLine[]): string[] {
  const same = new Set(opposite.map((l) => l.text));
  return lines.map((l) => (l.options && same.has(l.text) ? `${l.text} ${l.options}` : l.text));
}

/**
 * 설치 전(current)과 후(merged)의 hooks 를 이벤트별로 비교한다. 이벤트 이름순.
 *   설치는 프로필 이벤트의 spyglass 훅을 바꾸고 은퇴 이벤트(claude-hooks RETIRED_HOOK_EVENTS)의 spyglass 훅을 지운다.
 *   은퇴 이벤트는 키가 통째로 빠질 수 있어 설치 전 이벤트도 함께 본다 — 빠진 이벤트는 removed.
 *   foreignRemoved 는 이제 보통 비어 있다 — 이벤트 값이 배열이 아니어서 통째로 바뀌는 경우만 남는다.
 */
export function describeHookChanges(current: SettingsObject, merged: SettingsObject): HookChange[] {
  const before = isPlainObject(current.hooks) ? current.hooks : {};
  const after = isPlainObject(merged.hooks) ? merged.hooks : {};
  const changes: HookChange[] = [];
  for (const event of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const had = event in before;
    if (!(event in after)) {
      const removed = hookLines(before[event]).map((l) => l.text);
      changes.push({ event, kind: 'removed', removed, added: [], foreignRemoved: removed.filter((t) => !t.includes(SPYGLASS_HOOK_MARK)) });
      continue;
    }
    if (had && JSON.stringify(before[event]) === JSON.stringify(after[event])) {
      changes.push({ event, kind: 'unchanged', removed: [], added: [], foreignRemoved: [] });
      continue;
    }
    const b = hookLines(before[event]);
    const a = hookLines(after[event]);
    const gone = linesMissingFrom(a, b);
    const fresh = linesMissingFrom(b, a);
    const removed = textsOf(gone, fresh);
    const added = textsOf(fresh, gone);
    changes.push({
      event,
      kind: had ? 'replaced' : 'added',
      removed,
      added,
      foreignRemoved: removed.filter((t) => !t.includes(SPYGLASS_HOOK_MARK)),
    });
  }
  return changes;
}

/** settings.json 원문의 sha256(앞 16자). 없으면 MISSING_FINGERPRINT. */
export function settingsFingerprint(): Promise<string> {
  return fileFingerprint(getSettingsPath());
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
export function listSettingsBackups(): Promise<SettingsBackup[]> {
  return listBackups(getSettingsPath());
}

/** 종류별로 최근 keep 개만 남기고 지운다. 지운 경로를 돌려준다. */
export function pruneSettingsBackups(keep: number = BACKUP_KEEP): Promise<string[]> {
  return pruneBackups(getSettingsPath(), keep);
}

/** 설정 화면 [훅 설치 되돌리기] 지점 — 가장 최근 설치 백업이 지금 settings.json 과 다를 때만. */
export function findUndoPoint(): Promise<UndoPoint | null> {
  return findUndoPointOf(getSettingsPath());
}
