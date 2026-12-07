/**
 * 용량 불변식 가드 2 — 실제 저장 경로로 쌓은 대화의 "요청 1건당 관리 오버헤드" 예산.
 *
 * 시나리오(운영 패턴 축소판): 한 세션이 60번 요청한다. 매 요청은 지금까지의 대화 전체를 다시 보내고
 * (append 구조 — 조각 수가 요청마다 늘어남), 같은 20KB system-reminder(CLAUDE.md·메모리 주입)를 단다.
 *
 * 예산:
 *  - 본문 저장소(artifacts)를 뺀 바이트(proxy_requests 행 + 조각 목록 + 그 인덱스) ≤ 요청당 2KB
 *    → 조각 1개당 행을 두면(2026-12 이전: 조각당 ~250B × 3 구조) 여기서 깨진다.
 *  - 반복되는 system-reminder 는 본문 저장소에 한 번만 — 전체 본문 저장소 증가가 reminder 1벌 수준.
 *
 * 깨지면: 새 컬럼·인덱스·manifest 형식이 요청당 비용을 키웠는지 본다(macOS 면 dbstat 으로 테이블별 확인).
 * 측정은 VACUUM 후 page_count 로 한다 — dbstat 은 Linux Bun 내장 SQLite 에 없다.
 */

import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createProxyRequest } from '../queries/proxy';
import { storeProxyPayloadChunks, MANIFEST_CHUNKS } from '../queries/proxy-payload';
import { splitConversation } from '../artifacts';

const REQUESTS = 60;
const REMINDER = '<system-reminder>\n' + '프로젝트 규칙 본문 '.repeat(1100) + '\n</system-reminder>'; // ~20KB

/** VACUUM 후 DB 전체 바이트 — dbstat 은 Linux Bun 내장 SQLite 에 없어 page_count 로 잰다. */
function compactBytes(db: Database): number {
  db.run('VACUUM');
  const pc = (db.query('PRAGMA page_count').get() as { page_count: number }).page_count;
  const ps = (db.query('PRAGMA page_size').get() as { page_size: number }).page_size;
  return pc * ps;
}

describe('storage budget — 요청당 관리 오버헤드', () => {
  test('append 대화 60건 + 반복 20KB reminder', () => {
    const db = new Database(':memory:');
    runMigrations(db);
    const baseline = compactBytes(db); // 빈 스키마
    const messages: Array<{ role: string; content: string }> = [];
    for (let i = 0; i < REQUESTS; i++) {
      messages.push({ role: i % 2 ? 'assistant' : 'user', content: `턴 ${i} 본문 `.repeat(40) + i });
      const body = JSON.stringify({ model: 'claude-opus-5-5', system: [{ type: 'text', text: 'You are Claude Code' }], messages, tools: [{ name: 'Read' }] });
      const split = splitConversation(body)!;
      const id = `p${i}`;
      createProxyRequest(db, {
        id, timestamp: 1_000 + i, method: 'POST', path: '/v1/messages', session_id: 's1',
        payload: null, payload_algo: null, payload_manifest_algo: MANIFEST_CHUNKS,
        system_reminder: REMINDER,
      });
      storeProxyPayloadChunks(db, id, split.chunks, 1_000 + i);
    }

    // 전체 − (본문 지운 뒤) = 본문, (본문 지운 뒤) − (빈 스키마) = 관리 오버헤드(행·목록·인덱스).
    const total = compactBytes(db);
    db.run('DELETE FROM artifacts');
    const withoutContent = compactBytes(db);
    const content = total - withoutContent;
    const overhead = withoutContent - baseline;

    if (process.env.BUDGET_REPORT) console.log(`[budget] overhead/request=${Math.round(overhead / REQUESTS)}B content=${content}B reminder=${Buffer.byteLength(REMINDER)}B`);
    // 요청당 관리 오버헤드 ≤ 2KB
    expect(overhead / REQUESTS).toBeLessThanOrEqual(2_048);
    // reminder 60벌(1.2MB 평문)이 본문 저장소에 한 번만 — 본문 전체가 reminder 3벌 미만
    expect(content).toBeLessThan(Buffer.byteLength(REMINDER) * 3);
  });
});
