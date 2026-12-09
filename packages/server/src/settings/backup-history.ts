/**
 * settings/backup-history.ts — 설치 백업 보관·정리·되돌리기 지점·지문 (대상 파일 공용)
 *
 * 책임: spyglass 가 사용자 파일(~/.claude/settings.json, 셸 프로필)을 고칠 때 남긴 백업을 다룬다.
 *   - listBackups: `<대상>.spyglass-bak-…` 백업 목록(최신순). 설치 전 백업과 되돌리기 전 백업을 나눈다.
 *   - pruneBackups: 종류별로 최근 BACKUP_KEEP 개만 남긴다(백업은 지우지 않고 남기되 끝없이 쌓이지 않게).
 *   - findUndoPoint: 설정 화면 [되돌리기] 지점 — 가장 최근 설치 백업이 지금 파일과 다를 때만.
 *     되돌리면 그 백업과 지금 파일이 같아져 버튼이 저절로 사라진다.
 *   - fileFingerprint: 미리보기와 적용 사이에 파일이 바뀌었는지 알아내는 지문.
 *
 * 백업 이름(file-edit-toolkit 이 만든다):
 *   설치 전     <대상>.spyglass-bak-YYYYMMDD-HHMMSS[-rand]
 *   되돌리기 전 <대상>.spyglass-bak-YYYYMMDD-HHMMSS-pre-restore[-rand]
 *   이 두 모양만 다룬다. 다른 이름의 파일은 읽지도 지우지도 않는다 — 사용자가 직접 만든 `<대상>.bak-<날짜>` 나
 *   이름표가 없던 예전 백업(`.bak-…`)도 그대로 둔다. 되돌리기 복원도 isBackupOf 로 이 이름만 받는다.
 *
 * 호출: hook-install.ts(settings.json), proxy-installer.ts(셸 프로필).
 *
 * @module settings/backup-history
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { BACKUP_TAG } from './file-edit-toolkit';

/** 종류별로 남길 백업 수 — 사용자 설정이 아니라 고정값(내재화 원칙). */
export const BACKUP_KEEP = 5;

/** 대상 파일이 없을 때의 지문. */
export const MISSING_FINGERPRINT = 'missing';

/** 백업 파일 하나. */
export interface BackupEntry {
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

function backupPattern(target: string): RegExp {
  const name = basename(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${name}\\.${BACKUP_TAG}-\\d{8}-\\d{6}(?:-[a-z0-9]+)?(-pre-restore(?:-[a-z0-9]+)?)?$`);
}

/** backupPath 가 target 옆에 spyglass 가 만든 백업인지 — 되돌리기 복원의 경로 가드(다른 파일로 덮어쓰지 않게). */
export function isBackupOf(target: string, backupPath: string): boolean {
  return dirname(backupPath) === dirname(target) && backupPattern(target).test(basename(backupPath));
}

/** 대상 파일 원문의 sha256(앞 16자). 없으면 MISSING_FINGERPRINT. */
export async function fileFingerprint(target: string): Promise<string> {
  try {
    const text = await readFile(target, 'utf-8');
    return createHash('sha256').update(text).digest('hex').slice(0, 16);
  } catch {
    return MISSING_FINGERPRINT;
  }
}

/** 대상 파일의 백업 목록 — 최신순. 이름 규칙에 맞는 파일만. */
export async function listBackups(target: string): Promise<BackupEntry[]> {
  const dir = dirname(target);
  const re = backupPattern(target);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out: BackupEntry[] = [];
  for (const name of names) {
    const m = re.exec(name);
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
export async function pruneBackups(target: string, keep: number = BACKUP_KEEP): Promise<string[]> {
  const all = await listBackups(target);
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
 * [되돌리기] 지점 — 가장 최근 설치 백업이 지금 파일과 다를 때만.
 *   같으면(이미 되돌렸거나 설치가 아무것도 바꾸지 않음) null 이라 버튼을 보이지 않는다.
 */
export async function findUndoPoint(target: string): Promise<UndoPoint | null> {
  const latest = (await listBackups(target)).find((b) => b.kind === 'install');
  if (!latest) return null;
  let backupText: string;
  try {
    backupText = await readFile(latest.path, 'utf-8');
  } catch {
    return null;
  }
  const currentText = await readFile(target, 'utf-8').catch(() => null);
  if (currentText === backupText) return null;
  return { backupPath: latest.path, createdAt: latest.mtimeMs };
}
