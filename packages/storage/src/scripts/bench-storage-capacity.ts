/**
 * bench-storage-capacity.ts — 저장 용량·성능 전/후 비교 벤치마크 (storage-capacity-2-adr.md "결과" 의 측정 도구).
 *
 * ⚠️ DB 를 수정한다(마이그레이션·VACUUM·쓰기·정리). 반드시 운영 DB 의 **복사본**에 돌린다:
 *   sqlite3 -readonly ~/.spyglass/spyglass.db ".backup /tmp/bench.db"
 *   HOME=/tmp/bench-home bun run packages/storage/src/scripts/bench-storage-capacity.ts <code root> /tmp/bench.db <label>
 *
 * 전/후 비교: 예전 커밋을 `git archive <sha> packages | tar -x -C /tmp/old` 로 꺼내 <code root> 로 주고,
 *   같은 복사본을 두 벌 만들어 각각 돌린다. 출력은 JSON 한 줄.
 *
 * 재는 것: 마이그레이션·reminder 이관 시간, VACUUM 후 크기·상위 테이블, 원문 재조립 300건, 실제 대화 50건 재저장
 * (요청당 지연·증가량), CAS 통계, 세션 턴 조회, 가장 오래된 5일치 보존 정리.
 */
import { Database } from 'bun:sqlite';
const [ROOT = new URL("../../../..", import.meta.url).pathname, DBP, LABEL = "run"] = process.argv.slice(2);
if (!DBP) throw new Error("usage: bench-storage-capacity.ts <code root> <db copy> [label]");
if (DBP.endsWith("/.spyglass/spyglass.db")) throw new Error("운영 DB 에 직접 돌리지 마라 — 복사본을 쓴다");
const S = `${ROOT}/packages/storage/src`;
const { runMigrations } = await import(`${S}/migrator.ts`);
const pp = await import(`${S}/queries/proxy-payload.ts`);
const { createProxyRequest, getProxyRequestById } = await import(`${S}/queries/proxy.ts`);
const { splitConversation } = await import(`${S}/artifacts/index.ts`);
const { getCasStats } = await import(`${S}/queries/cas-stats.ts`);
const { deleteOldData } = await import(`${S}/queries/session/retention.ts`);
const turn = await import(`${S}/queries/request/turn.ts`);
const sr = await import(`${S}/queries/system-reminder.ts`).catch(() => null);

const db = new Database(DBP);
const out: Record<string, unknown> = { label: LABEL };
const ms = (f: () => void) => { const t = performance.now(); f(); return performance.now() - t; };
const stats = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]; return { avg: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), n: a.length }; };
const size = () => { db.run('VACUUM'); return (db.query('PRAGMA page_count').get() as any).page_count * (db.query('PRAGMA page_size').get() as any).page_size; };
const tables = () => Object.fromEntries((db.query("SELECT name, ROUND(SUM(pgsize)/1048576.0,1) mb FROM dbstat GROUP BY name ORDER BY SUM(pgsize) DESC LIMIT 6").all() as any[]).map((r) => [r.name, r.mb]));

// 1) 마이그레이션 + 기동 시 이관(새 코드만 실제 작업)
out.migrate_ms = +ms(() => runMigrations(db)).toFixed(0);
if (sr?.migrateSystemRemindersToCas) out.reminder_backfill_ms = +ms(() => sr.migrateSystemRemindersToCas(db)).toFixed(0);
out.size_mb = +(size() / 1048576).toFixed(1);
out.tables_mb = tables();

// 2) 원문 재조립(읽기) — 같은 300건
const algo = pp.MANIFEST_CHUNKS ?? pp.MANIFEST_CHUNKS_V1;
const ids = (db.query(`SELECT id FROM proxy_requests WHERE payload_manifest_algo = ? ORDER BY id LIMIT 300`).all(algo) as any[]).map((r) => r.id);
const lat: number[] = []; const bodies: string[] = [];
for (const id of ids) { const row = getProxyRequestById(db, id); let r: any; lat.push(ms(() => { r = pp.reconstructProxyPayloadText(db, row); })); if (bodies.length < 50 && r.text) bodies.push(r.text); }
out.read_reconstruct_ms = stats(lat);

// 3) 쓰기 — 실제 대화 50건을 새 요청으로 다시 저장(조각 대부분이 이미 있는 운영 패턴)
const rem = (db.query("SELECT system_reminder FROM proxy_requests WHERE system_reminder IS NOT NULL LIMIT 1").get() as any)?.system_reminder
  ?? (sr ? [...sr.loadSystemReminderTexts(db, [(db.query('SELECT system_reminder_ref r FROM proxy_requests WHERE system_reminder_ref IS NOT NULL LIMIT 1').get() as any).r]).values()][0] : null);
const before = size();
const w: number[] = [];
bodies.forEach((b, i) => { const sp = splitConversation(b)!; const id = `bench-${i}`; w.push(ms(() => db.transaction(() => {
  createProxyRequest(db, { id, timestamp: Date.now(), method: 'POST', path: '/v1/messages', session_id: 'bench', payload_manifest_algo: algo, system_reminder: rem });
  pp.storeProxyPayloadChunks(db, id, sp.chunks, Date.now());
})())); });
out.write_request_ms = stats(w);
out.growth_per_request_kb = +(((size() - before) / bodies.length) / 1024).toFixed(1);

// 4) CAS 통계(설정 패널)
const cs: number[] = []; for (let i = 0; i < 5; i++) cs.push(ms(() => getCasStats(db)));
out.cas_stats_ms = stats(cs);

// 5) 세션 턴 조회(웹 세션 상세) — 요청 많은 세션 5개
const sess = (db.query('SELECT session_id FROM proxy_requests WHERE session_id IS NOT NULL GROUP BY session_id ORDER BY COUNT(*) DESC LIMIT 5').all() as any[]).map((r) => r.session_id);
const tl: number[] = []; for (const s of sess) tl.push(ms(() => turn.getTurnsBySession(db, s, { includePayload: false })));
out.turns_ms = stats(tl);

// 6) 보존 기간 정리 — 가장 오래된 5일치
const minTs = (db.query('SELECT MIN(timestamp) m FROM proxy_requests').get() as any).m;
out.retention_gc_ms = +ms(() => deleteOldData(db, minTs + 5 * 86_400_000)).toFixed(0);
out.size_after_gc_mb = +(size() / 1048576).toFixed(1);
console.log(JSON.stringify(out));
