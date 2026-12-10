/**
 * meta-doc-versions.test.ts — 메타 문서 내용 이력(DF5, ADR-008 결정 2, 마이그레이션 079).
 *
 * 배경: meta_documents 는 first_seen_at·last_seen_at·deleted_at 만 갖고, 다시 스캔하면 내용을 덮어쓴다.
 *   그래서 "이 스킬 설명을 언제 고쳤나" 를 알 수 없었다(히트율을 고친 날 전후로 나눌 수 없음).
 *
 * 기대(동기화 경로 그대로 — syncCwd/syncGlobalOnce → upsertOne):
 *  - 처음 본 문서는 내용 해시 1행(first_seen_at = last_seen_at = 그 스캔 시각).
 *  - 내용이 같으면 새 행 없이 직전 행의 last_seen_at 만 갱신한다.
 *  - 내용이 바뀌면 새 행. 예전 내용으로 되돌려도 새 행이다(A → B → A 는 3행 — 바뀐 날이 남는다).
 *  - 해시는 파일 전체(frontmatter + 본문) sha256 hex.
 *  - 사라진 문서는 soft-delete 될 뿐 이력 행을 더하지 않는다.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import * as realOs from 'node:os';

let FAKE_HOME = realOs.homedir();
mock.module('node:os', () => ({ ...realOs, homedir: () => FAKE_HOME }));

const { syncCwd, syncGlobalOnce } = await import('../synchronizer');
import { SpyglassDatabase, closeDatabase, listMetaDocumentVersions } from '@spyglass/storage';

const fs = require('fs') as typeof import('fs');
const path = require('path') as typeof import('path');

const TEST_DIR = fs.mkdtempSync(path.join(realOs.tmpdir(), 'spyglass-versions-'));
const TEST_DB_PATH = path.join(TEST_DIR, 'test.db');
let db: SpyglassDatabase;
let HOME_BASE: string;
let REPO: string;

type Version = { meta_document_id: number; content_hash: string; first_seen_at: number; last_seen_at: number };

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function writeAgent(root: string, name: string, content: string): string {
  const dir = path.join(root, '.claude', 'agents');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.md`);
  fs.writeFileSync(file, content);
  return file;
}

function docId(name: string): number {
  return (db.instance.query('SELECT id FROM meta_documents WHERE name = ?').get(name) as { id: number }).id;
}

function versionsOf(name: string): Version[] {
  return db.instance.query(
    `SELECT meta_document_id, content_hash, first_seen_at, last_seen_at
       FROM meta_document_versions WHERE meta_document_id = ? ORDER BY first_seen_at, id`,
  ).all(docId(name)) as Version[];
}

const sync = () => syncCwd(db.instance, REPO, { force: true });

beforeEach(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  HOME_BASE = fs.mkdtempSync(path.join(realOs.tmpdir(), 'spyglass-versions-home-'));
  FAKE_HOME = fs.realpathSync(HOME_BASE);
  REPO = path.join(FAKE_HOME, 'repo');
  fs.mkdirSync(path.join(REPO, '.git'), { recursive: true });
});

afterEach(() => {
  closeDatabase();
  for (const ext of ['', '-wal', '-shm']) { try { fs.unlinkSync(TEST_DB_PATH + ext); } catch {} }
  try { fs.rmSync(HOME_BASE, { recursive: true, force: true }); } catch {}
});

afterAll(() => {
  FAKE_HOME = realOs.homedir();
  try { fs.rmSync(TEST_DIR, { recursive: true, force: true }); } catch {}
});

describe('메타 문서 내용 이력', () => {
  const A = '---\nname: builder\ndescription: 처음 설명\n---\n본문\n';
  const B = '---\nname: builder\ndescription: 고친 설명\n---\n본문\n';

  it('처음 본 문서는 파일 전체 sha256 으로 1행', () => {
    writeAgent(REPO, 'builder', A);
    sync();
    const [v, ...rest] = versionsOf('builder');
    expect(rest).toHaveLength(0);
    expect(v.content_hash).toBe(sha256(A));
    expect(v.first_seen_at).toBe(v.last_seen_at);
  });

  it('내용이 같으면 새 행 없이 last_seen_at 만 갱신', () => {
    writeAgent(REPO, 'builder', A);
    sync();
    const [before] = versionsOf('builder');
    sync();
    const after = versionsOf('builder');
    expect(after).toHaveLength(1);
    expect(after[0].first_seen_at).toBe(before.first_seen_at);
    expect(after[0].last_seen_at).toBeGreaterThan(before.last_seen_at);
  });

  it('내용이 바뀌면 새 행, 되돌려도 새 행(A → B → A = 3행)', () => {
    writeAgent(REPO, 'builder', A);
    sync();
    writeAgent(REPO, 'builder', B);
    sync();
    writeAgent(REPO, 'builder', A);
    sync();
    const vs = versionsOf('builder');
    expect(vs.map((v) => v.content_hash)).toEqual([sha256(A), sha256(B), sha256(A)]);
    // 공개 읽기 함수도 같은 순서로 준다.
    expect(listMetaDocumentVersions(db.instance, docId('builder')).map((v) => v.content_hash)).toEqual(vs.map((v) => v.content_hash));
    expect(vs[1].first_seen_at).toBeGreaterThan(vs[0].last_seen_at - 1);
  });

  it('사라진 문서는 이력 행을 더하지 않는다(soft-delete 만)', () => {
    const file = writeAgent(REPO, 'builder', A);
    writeAgent(REPO, 'keep', '---\nname: keep\n---\n');
    sync();
    fs.rmSync(file);
    sync();
    expect(versionsOf('builder')).toHaveLength(1);
  });

  it('글로벌(~/.claude) 문서도 이력을 남긴다', () => {
    const G = '---\nname: globalone\n---\n글로벌 본문\n';
    writeAgent(FAKE_HOME, 'globalone', G);
    syncGlobalOnce(db.instance, { force: true });
    expect(versionsOf('globalone').map((v) => v.content_hash)).toEqual([sha256(G)]);
  });
});
