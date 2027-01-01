/**
 * 놓침 후보 판정 저장 (5.1 HR3a, Migration 083, 기획 hitrate-plan 1절·K1·K4·K8).
 *
 * 고정하는 것:
 *  - 판정 단위는 사람 턴 묶음 × 문서 (turn_id, kind, doc). 판정은 yes(맞음)·no(아님)·unknown(모름) 셋(K4).
 *  - 한 사례에 한 행 — 다시 판정하면 판정·판정 시각만 바뀐다(바꾸기). 처음 판정 때 세션·프로젝트·턴 시각·근거 발췌를 같이 남긴다.
 *  - 근거 발췌는 그 묶음 사람 프롬프트 앞 80자, 경로는 {path} 로 바꾼다(기획 9절 — 경로는 저장할 때 지운다).
 *  - 원문(requests)·세션이 정리돼도 판정과 발췌는 남고, 365일 요약 정리(pruneSummaryTables)에서만 지워진다.
 *  - 원문에도 판정 행에도 없는 턴은 저장하지 않는다(null — 서버가 404).
 *  - countJudgedMisses: 기간·프로젝트 안 판정 "맞음" 수(히트율 분모의 판정 놓침, K1).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createSession } from '../queries/session/write';
import { createRequest } from '../queries/request/write';
import { deleteOldData, pruneSummaryTables } from '../queries/session/retention';
import {
  countJudgedMisses, deleteDocVerdict, listDocVerdicts, upsertDocVerdict, verdictExcerpt,
} from '../queries/hit-rate/miss-judgments';

const DAY = 86_400_000;
const NOW = Date.now();
let db: Database;
let seq = 0;

const prompt = (session: string, turn: string, at: number, text: string): void => {
  seq += 1;
  createRequest(db, {
    id: `r${seq}`, session_id: session, turn_id: turn, timestamp: at, type: 'prompt', preview: text,
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
  } as never);
};
const tool = (session: string, turn: string, at: number): void => {
  seq += 1;
  createRequest(db, {
    id: `r${seq}`, session_id: session, turn_id: turn, timestamp: at, type: 'tool_call', tool_name: 'Bash',
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
  } as never);
};
const commit = { kind: 'skill', name: 'commit' } as const;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 's1', project_name: 'hub', started_at: NOW - 3 * DAY });
  createSession(db, { id: 's2', project_name: 'shop', started_at: NOW - 3 * DAY });
  prompt('s1', 's1-T1', NOW - 2 * DAY, '변경 내용 정리해서   /Users/someone/work/hub/packages/a.ts 랑 같이 올려 줘');
  tool('s1', 's1-T1', NOW - 2 * DAY + 10);
  prompt('s1', 's1-T2', NOW - DAY, '이번엔 테스트만');
  prompt('s2', 's2-T1', NOW - DAY, '배포 전에 커밋');
});
afterEach(() => db.close());

describe('upsertDocVerdict — 처음 판정', () => {
  test('판정과 함께 세션·턴 시각·근거 발췌를 남기고 listDocVerdicts 로 읽는다', () => {
    const row = upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'yes', judged_at: NOW });
    expect(row).toMatchObject({ turn_id: 's1-T1', session_id: 's1', turn_at: NOW - 2 * DAY, verdict: 'yes', judged_at: NOW });
    expect(listDocVerdicts(db, commit)).toEqual([
      { turn_id: 's1-T1', session_id: 's1', turn_at: NOW - 2 * DAY, verdict: 'yes', judged_at: NOW, excerpt: '변경 내용 정리해서 {path} 랑 같이 올려 줘' },
    ]);
  });

  test('발췌의 비밀번호는 가려서 준다. 받는 쪽이 낱말로 쪼개면 알아볼 수 없다', () => {
    prompt('s1', 's1-T3', NOW - DAY, 'DB_PASSWORD=made-up-1 로 커밋해 줘');
    upsertDocVerdict(db, { turn_id: 's1-T3', ...commit, verdict: 'yes', judged_at: NOW });
    expect(listDocVerdicts(db, commit).map((r) => r.excerpt)).toEqual(['DB_PASSWORD=[가림] 로 커밋해 줘']);
  });

  test('원문에도 판정에도 없는 턴은 저장하지 않는다', () => {
    expect(upsertDocVerdict(db, { turn_id: 'nope-T9', ...commit, verdict: 'yes', judged_at: NOW })).toBeNull();
    expect(listDocVerdicts(db, commit)).toEqual([]);
  });

  test('모르는 판정 값은 거절한다', () => {
    expect(() => upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'maybe' as never, judged_at: NOW })).toThrow();
  });
});

describe('upsertDocVerdict — 바꾸기(K4)', () => {
  test('같은 사례는 한 행, 판정·판정 시각만 바뀐다', () => {
    upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'yes', judged_at: NOW });
    upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'no', judged_at: NOW + 5 });
    const rows = listDocVerdicts(db, commit);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ verdict: 'no', judged_at: NOW + 5, turn_at: NOW - 2 * DAY });
  });

  test('원문이 정리된 뒤에도 기존 판정은 바꿀 수 있다(턴 시각·발췌 유지)', () => {
    upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'yes', judged_at: NOW });
    db.run('DELETE FROM requests');
    const row = upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'unknown', judged_at: NOW + 9 });
    expect(row).toMatchObject({ verdict: 'unknown', turn_at: NOW - 2 * DAY, excerpt: '변경 내용 정리해서 {path} 랑 같이 올려 줘' });
  });

  test('같은 턴이라도 문서가 다르면 다른 사례다', () => {
    upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'yes', judged_at: NOW });
    upsertDocVerdict(db, { turn_id: 's1-T1', kind: 'skill', name: 'push', verdict: 'no', judged_at: NOW });
    expect(listDocVerdicts(db, commit).map((r) => r.verdict)).toEqual(['yes']);
    expect(listDocVerdicts(db, { kind: 'skill', name: 'push' }).map((r) => r.verdict)).toEqual(['no']);
  });
});

describe('deleteDocVerdict — 되돌리기', () => {
  test('지우면 목록에서 빠지고, 없는 것을 지워도 오류가 아니다', () => {
    upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'yes', judged_at: NOW });
    expect(deleteDocVerdict(db, { turn_id: 's1-T1', ...commit })).toBe(true);
    expect(deleteDocVerdict(db, { turn_id: 's1-T1', ...commit })).toBe(false);
    expect(listDocVerdicts(db, commit)).toEqual([]);
  });
});

describe('listDocVerdicts — 기간·순서', () => {
  test('판정 시각 최근순, fromTs/toTs 는 턴 시각 기준', () => {
    upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'yes', judged_at: NOW + 1 });
    upsertDocVerdict(db, { turn_id: 's1-T2', ...commit, verdict: 'no', judged_at: NOW + 2 });
    expect(listDocVerdicts(db, commit).map((r) => r.turn_id)).toEqual(['s1-T2', 's1-T1']);
    expect(listDocVerdicts(db, { ...commit, fromTs: NOW - DAY - 1 }).map((r) => r.turn_id)).toEqual(['s1-T2']);
    expect(listDocVerdicts(db, { ...commit, toTs: NOW - DAY - 1 }).map((r) => r.turn_id)).toEqual(['s1-T1']);
  });
});

describe('보존 — 원문 정리 뒤에도 남고 365일 요약 정리에서만 지운다', () => {
  test('원문·세션 정리(deleteOldData) 뒤 판정과 발췌가 남는다', () => {
    upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'yes', judged_at: NOW });
    deleteOldData(db, NOW + DAY);
    expect(db.query('SELECT COUNT(*) n FROM requests').get()).toEqual({ n: 0 });
    expect(listDocVerdicts(db, commit)).toEqual([
      expect.objectContaining({ turn_id: 's1-T1', verdict: 'yes', excerpt: '변경 내용 정리해서 {path} 랑 같이 올려 줘' }),
    ]);
  });

  test('요약 보존 기간(365일)이 지나면 정리된다', () => {
    upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'yes', judged_at: NOW });
    expect(pruneSummaryTables(db, NOW + 300 * DAY, 365).miss_judgments).toBe(0);
    expect(pruneSummaryTables(db, NOW + 400 * DAY, 365).miss_judgments).toBe(1);
    expect(listDocVerdicts(db, commit)).toEqual([]);
  });
});

describe('countJudgedMisses — 판정 "맞음" 수(K1 분모)', () => {
  test('문서별 맞음만, 기간·프로젝트로 거른다', () => {
    upsertDocVerdict(db, { turn_id: 's1-T1', ...commit, verdict: 'yes', judged_at: NOW });
    upsertDocVerdict(db, { turn_id: 's1-T2', ...commit, verdict: 'no', judged_at: NOW });
    upsertDocVerdict(db, { turn_id: 's2-T1', ...commit, verdict: 'yes', judged_at: NOW });
    upsertDocVerdict(db, { turn_id: 's2-T1', kind: 'agent', name: 'commit', verdict: 'yes', judged_at: NOW });
    expect(countJudgedMisses(db, { fromTs: 0, toTs: NOW })).toEqual(new Map([['skill:commit', 2], ['agent:commit', 1]]));
    expect(countJudgedMisses(db, { fromTs: 0, toTs: NOW, project: 'hub' })).toEqual(new Map([['skill:commit', 1]]));
    expect(countJudgedMisses(db, { fromTs: NOW - DAY - 1, toTs: NOW, project: 'hub' })).toEqual(new Map());
  });
});

describe('verdictExcerpt — 근거 발췌 규칙', () => {
  test('공백을 하나로, 경로는 {path}, 80자에서 자르고 … 를 붙인다', () => {
    expect(verdictExcerpt('a\n\n  b')).toBe('a b');
    expect(verdictExcerpt('~/work/x.md 와 C:\\Users\\me\\a.txt 그리고 ./rel/b.ts')).toBe('{path} 와 {path} 그리고 {path}');
    expect(verdictExcerpt('가'.repeat(100))).toBe(`${'가'.repeat(80)}…`);
    expect(verdictExcerpt('   ')).toBeNull();
    expect(verdictExcerpt(null)).toBeNull();
  });

  test('경로가 아닌 슬래시(명령·분수·URL 경로 아님)는 그대로 둔다', () => {
    expect(verdictExcerpt('/commit 해 줘, 1/2 만')).toBe('/commit 해 줘, 1/2 만');
  });
});
