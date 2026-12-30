/**
 * GET /api/measure/human-prompts 의 종류 판정 — 저장된 출처, 예약·전송 기록, 글의 꼴로 가르고 빼지 않는다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createEvent, createRequest, createSession, setSessionHubEnv, type MeasureQuery } from '@spyglass/storage';
import { getHumanPromptStats, type PromptKind } from '../hub-measure/human-prompts';

const T = 1_700_000_000_000;
const MIN = 60_000;
const TMP = mkdtempSync(join(tmpdir(), 'spyglass-human-prompts-'));
let db: SpyglassDatabase;
let seq = 0;

const prompt = (text: string | null, over: Record<string, unknown> = {}) => {
  const id = `p${String(++seq).padStart(5, '0')}`;
  createRequest(db.instance, {
    id, session_id: 'main', turn_id: `main-T${seq}`, timestamp: T + seq, type: 'prompt', prompt_origin: 'human',
    payload: text === null ? undefined : JSON.stringify({ prompt: text, cwd: '/w/hub' }), ...over,
  } as never);
};
const tool = (tool_name: string, tool_input: object, over: Record<string, unknown> = {}) => createRequest(db.instance, {
  id: `t${++seq}`, session_id: 'other', timestamp: T, type: 'tool_call', event_type: 'tool', tool_name,
  tool_command: (tool_input as { command?: string }).command, payload: JSON.stringify({ tool_name, tool_input }), ...over,
} as never);
const query = (over: Partial<MeasureQuery> = {}): MeasureQuery => ({ from: T, to: T + MIN, cwdBy: 'session_start', ...over });

const CASES: Array<[kind: PromptKind, why: string, text: string, over?: Record<string, unknown>]> = [
  ['typed', '친 글', '이 화면 왜 느려?'],
  ['typed', '붙여 넣은 덩어리에 친 말이 섞임', '이거 봐 줘 <pasted_content id="1">긴 로그</pasted_content id="1">'],
  ['typed', '짧은 말은 전송 기록과 같아도 우연일 수 있다', '계속 해'],
  ['typed', '전송 기록과 같지만 10분보다 오래 전', '오래된 전송 글이다 확인 바람'],
  ['typed', '자기 세션이 보낸 글', '내가 다른 터미널로 보낸 글이다'],
  ['typed', '예약보다 먼저 친 같은 글', '나중에 예약할 점검 문장이다'],
  ['pasted', '붙여 넣은 글과 그림뿐', '<pasted_content id="2">지시서</pasted_content id="2">\n[Image #1]'],
  ['scheduled', '등록한 예약 글', '워커 상태를  점검한다'],
  ['scheduled', '출처가 auto 여도 예약이 먼저', '[점검] orca orchestration check 로 본다', { prompt_origin: 'auto' }],
  ['other_session', '세션 메시지 태그', '<cross-session-message from="a">끝</cross-session-message>'],
  ['other_session', '새 지시로 저장된 세션 메시지', '<cross-session-message from="a">다음 일</cross-session-message>', { prompt_origin: 'auto', prompt_instruction: 'peer' }],
  ['scheduled', '등록 기록이 지워진 예약 실행', '등록 기록이 없는 점검 글', { prompt_origin: 'auto', prompt_instruction: 'scheduled' }],
  ['other_session', '허브 머리', '[허브] 구역을 맞추자'],
  ['other_session', '다른 세션의 terminal send', '빌드 결과를 정리해서 보고해라'],
  ['hub_script', '허브 스크립트 문장', '메인이 보내는 dispatch 메일 지시를 받아 수행한다'],
  ['hook_output', '훅 출력', 'Stop hook feedback: 남은 일이 있다'],
  ['orca_notice', '메일 알림', 'You have 2 orchestration messages. Run `orca orchestration check`.', { prompt_origin: 'auto' }],
  ['task_notification', '작업 알림', '<task-notification>\n<task-id>1</task-id>', { prompt_origin: 'auto' }],
  ['local_command', '로컬 명령', '<local-command-stdout>x</local-command-stdout>', { prompt_origin: 'auto' }],
  ['compact_summary', '압축 요약', 'This session is being continued from a previous conversation', { prompt_origin: 'auto' }],
  ['auto', '이유를 모르는 자동 입력', '<system-reminder>x</system-reminder>', { prompt_origin: 'auto' }],
  ['unknown', '보류로 저장됨', 'Your claude.ai usage limit has reset', { prompt_origin: 'unknown' }],
  ['orca_notice', '출처가 저장되지 않은 행은 같은 분류기로 본다', '새 메일이 왔다. orca orchestration check 로 읽는다', { prompt_origin: null }],
];

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  for (const id of ['main', 'other']) createSession(db.instance, { id, project_name: 'hub', started_at: T - 5000 });
  setSessionHubEnv(db.instance, 'main', { hub_role: 'worker' });
  createEvent(db.instance, { event_id: 'start', event_type: 'SessionStart', session_id: 'main', cwd: '/w/start', timestamp: T - 5000, payload: '{}' });
  tool('CronCreate', { cron: '* * * * *', prompt: '워커 상태를 점검한다' }, { timestamp: T - MIN });
  tool('ScheduleWakeup', { prompt: '[점검] orca orchestration check 로 본다' }, { timestamp: T - 6 * 24 * 60 * MIN });
  tool('CronCreate', { prompt: '나중에 예약할 점검 문장이다' }, { timestamp: T + MIN });
  const send = (text: string) => ({ command: `orca terminal send term_1 --text "${text}" --enter` });
  tool('Bash', send('빌드 결과를 정리해서 보고해라'));
  tool('Bash', send('계속 해'));
  tool('Bash', send('오래된 전송 글이다 확인 바람'), { timestamp: T - 11 * MIN });
  tool('Bash', send('내가 다른 터미널로 보낸 글이다'), { session_id: 'main' });
  for (const [, , text, over] of CASES) prompt(text, over);
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('getHumanPromptStats', () => {
  it('종류를 가르고, 어느 것도 빼지 않는다', () => {
    const r = getHumanPromptStats(db.instance, query());
    expect(r.rows.map((x, i) => [x.kind, CASES[i][1]])).toEqual(CASES.map(([kind, why]) => [kind, why]));
    expect(r).toMatchObject({ prompts: CASES.length, sessions: 1, truncated: false, archived_rows_skipped: false });
    expect(r.by_kind.typed?.prompts).toBe(CASES.filter(([k]) => k === 'typed').length);
  });

  it('턴 번호·역할·글자 수를 준다 — typed_chars 는 친 글자만', () => {
    const { rows } = getHumanPromptStats(db.instance, query());
    expect(rows[0]).toMatchObject({ session_id: 'main', hub_role: 'worker', chars: 10, typed_chars: 10 });
    expect(rows[1].turn).toBe(rows[0].turn! + 1);
    expect(rows[1].typed_chars).toBe('이거 봐 줘'.length);
    expect(rows[1].chars).toBeGreaterThan(rows[1].typed_chars!);
    expect(rows.filter((r) => r.kind !== 'typed').every((r) => r.typed_chars === 0)).toBe(true);
  });

  it('kind 를 주면 목록만 좁히고 종류별 합은 전체를 센다', () => {
    const all = getHumanPromptStats(db.instance, query());
    const r = getHumanPromptStats(db.instance, query({ kinds: ['pasted', 'hook_output'] }));
    expect(r.rows.map((x) => x.kind)).toEqual(['pasted', 'hook_output']);
    expect(r.by_kind).toEqual(all.by_kind);
  });

  it('폴더는 시작한 폴더가 기본이고, event 면 프롬프트가 들어온 폴더다', () => {
    expect(getHumanPromptStats(db.instance, query({ cwdPrefix: '/w/start' })).prompts).toBe(CASES.length);
    expect(getHumanPromptStats(db.instance, query({ cwdPrefix: '/w/hub' })).prompts).toBe(0);
    expect(getHumanPromptStats(db.instance, query({ cwdPrefix: '/w/hub', cwdBy: 'event' })).prompts).toBe(CASES.length);
  });

  it('원문을 읽지 못하면 unknown 이고 글자 수는 null — 짐작해 채우지 않는다', () => {
    prompt(null, { timestamp: T + 5 * MIN, turn_id: null });
    expect(getHumanPromptStats(db.instance, query({ from: T + 5 * MIN, to: T + 5 * MIN })).rows)
      .toMatchObject([{ kind: 'unknown', turn: null, chars: null, typed_chars: null }]);
  });

  it('같은 시각에 한 번에 읽는 양보다 많아도 빠짐없이 읽고, 상한을 넘으면 truncated', () => {
    const at = T + 9 * MIN;
    db.instance.transaction(() => { for (let i = 0; i < 5001; i++) prompt('말', { timestamp: at }); })();
    const r = getHumanPromptStats(db.instance, query({ from: at, to: at }));
    expect(r).toMatchObject({ prompts: 5001, truncated: true });
    expect(r.rows).toHaveLength(5000);
    expect(new Set(r.rows.map((x) => x.turn)).size).toBe(5000);
  });
});
