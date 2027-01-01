/** GET /api/picture/docs — 문서마다 불린 날과 고친 날. 폴더 이름이나 「/이름」으로 불러도 한 줄이다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createRequest, createSession, recordMetaDocumentVersion, runMigrations, upsertMetaDocument } from '@spyglass/storage';
import type { DocDays } from '@spyglass/types';
import { apiRouter } from '../api';

const at = (daysAgo: number): number => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - daysAgo); return d.getTime(); };
const day = (daysAgo: number): string => new Date(at(daysAgo)).toLocaleDateString('en-CA');
let db: Database;
let n = 0;

const doc = (type: 'skill' | 'agent' | 'command', name: string, file: string): number => upsertMetaDocument(db, {
  type, name, source: 'projectSettings', source_root: '/work', file_path: file, description: null, user_invocable: true, frontmatter_json: null, seen_at: at(20),
});
const call = (tool: 'Skill' | 'Agent', name: string, daysAgo: number) => createRequest(db, {
  id: `r${n++}`, session_id: 's', timestamp: at(daysAgo) + 1, type: 'tool_call', event_type: 'tool', tool_name: tool, tool_detail: name,
} as Parameters<typeof createRequest>[1]);

beforeAll(() => {
  db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 's', project_name: '가나', started_at: at(40) });
  const report = doc('skill', 'write:report', '/work/skills/report-writer/SKILL.md');
  const quiet = doc('agent', 'checker', '/work/agents/checker.md');
  for (const [hash, ago] of [['a', 40], ['b', 35], ['c', 5], ['d', 5], ['e', 0]] as const) recordMetaDocumentVersion(db, { meta_document_id: report, content_hash: hash, seen_at: at(ago) });
  recordMetaDocumentVersion(db, { meta_document_id: quiet, content_hash: 'a', seen_at: at(3) }); // 처음 본 것은 고친 것이 아니다
  for (const ago of [40, 29, 2, 2, 0]) call('Skill', 'write:report', ago);
  call('Skill', 'report-writer', 2);
  createRequest(db, { id: `r${n++}`, session_id: 's', timestamp: at(1) + 1, type: 'prompt', event_type: 'prompt', slash_command: 'write:report' } as Parameters<typeof createRequest>[1]);
  call('Agent', 'unknown-agent', 1);
});
afterAll(() => db.close());

it('30일 동안 불렸거나 고친 문서를 많이 불린 것부터 준다', async () => {
  const res = (await apiRouter(new Request('http://x/api/picture/docs'), db))!;
  const { data } = await res.json() as { data: DocDays };
  expect(data).toEqual({
    from: day(29), to: day(0),
    docs: [
      { name: 'write:report', kind: 'skill', days: [{ date: day(29), calls: 1 }, { date: day(2), calls: 3 }, { date: day(1), calls: 1 }, { date: day(0), calls: 1 }], edited: [day(5), day(0)] },
      { name: 'unknown-agent', kind: 'agent', days: [{ date: day(1), calls: 1 }], edited: [] },
    ],
  });
});
