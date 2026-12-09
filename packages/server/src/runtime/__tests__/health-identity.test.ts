/**
 * health-identity.test.ts — /health 가 spyglass 임을 밝히는 고유 필드 계약
 *
 * 훅(hooks/spyglass-collect.sh::is_spyglass_at)이 옛 포트로 다시 보내기 전에 이 필드로 spyglass 인지 확인한다.
 * version 은 판별에 쓰지 않는다(값이 바뀔 수 있다). 필드 이름·값을 바꾸면 훅 판별도 함께 바꿔야 한다.
 */

import { describe, it, expect, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, closeDatabase } from '@spyglass/storage';
import { handleRequest } from '../dispatch';
import { getVersionCache } from '../../version-checker';

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰면 상대 정리가 이쪽 DB 를 지운다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-health-'));
const db = new SpyglassDatabase({ dbPath: join(TEST_DIR, 'test.db'), autoInit: true });
afterAll(() => closeDatabase());

describe('/health 식별 필드', () => {
  it('service: "spyglass" 와 status: "ok" 를 준다', async () => {
    const res = await handleRequest(new Request('http://127.0.0.1:45277/health'), db);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.service).toBe('spyglass');
    expect(body.status).toBe('ok');
  });

  it('version 은 실행 중 버전이다(하드코딩 0.1.0 아님)', async () => {
    const res = await handleRequest(new Request('http://127.0.0.1:45277/health'), db);
    const body = await res.json();
    expect(body.version).toBe(getVersionCache().runningVersion);
    expect(body.version).not.toBe('0.1.0');
  });
});

// 임시 폴더 정리 — 파일 끝에 두어 다른 정리(DB 닫기) 뒤에 돈다.
afterAll(() => { rmSync(TEST_DIR, { recursive: true, force: true }); });
