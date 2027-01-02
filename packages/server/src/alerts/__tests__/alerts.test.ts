/**
 * 알림 여섯 종류 — 무엇을 알리고(facts·judge), 같은 일을 몇 번 알리고(log), 화면이 무엇을 받는지(routes/alerts).
 * 실제 OS 알림은 데스크톱 앱이 띄운다. 여기서는 기록까지만 본다.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createEvent, createProxyRequest, runMigrations } from '@spyglass/storage';
import { alertsRouter } from '../../routes/alerts';
import { readAlertFacts } from '../facts';
import { judgeAlerts, type AlertCandidate } from '../judge';
import { listAlerts, recordAlerts, setMuted } from '../log';
import { startAlertWatch } from '../watch';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date(2026, 11, 28, 12, 0).getTime();

let db: Database;
let seq = 0;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

/** 1분마다 보는 감시 한 번. */
const check = (now = NOW): void => recordAlerts(db, judgeAlerts(readAlertFacts(db, now), now), now);
const kinds = (): string[] => listAlerts(db).map((a) => a.kind);

function session(id: string, over: { hub_role?: string; orca_terminal?: string; ended_at?: number } = {}, at = NOW): void {
  db.query('INSERT INTO sessions (id, project_name, started_at, ended_at, hub_role, orca_terminal, alias_no) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, 'demo-app', at - 60 * MIN, over.ended_at ?? null, over.hub_role ?? null, over.orca_terminal ?? null, ++seq);
  hook(id, at - MIN);
}
function hook(sessionId: string, at: number): void {
  db.query("INSERT INTO requests (id, session_id, timestamp, type, turn_id) VALUES (?, ?, ?, 'prompt', ?)").run(`r${++seq}`, sessionId, at, `t${seq}`);
}
function fail(sessionId: string, times: number, lastAt = NOW - MIN, tool = 'Bash'): void {
  for (let i = times - 1; i >= 0; i--) {
    createEvent(db, {
      event_id: `e${++seq}`, event_type: 'PostToolUseFailure', session_id: sessionId, timestamp: lastAt - i * 1000,
      payload: JSON.stringify({ tool_name: tool, error: 'Exit code 1\nerror: bad' }),
    });
  }
}
function request(at: number, over: { org?: string; limits?: Record<string, string>; output?: number } = {}): void {
  createProxyRequest(db, {
    id: `p${++seq}`, timestamp: at, method: 'POST', path: '/v1/messages', status_code: 200, response_time_ms: 0,
    anthropic_org_id: over.org ?? 'org-a', tokens_output: over.output,
    rate_limit_json: over.limits ? JSON.stringify(over.limits) : undefined,
  } as Parameters<typeof createProxyRequest>[1]);
}
const five = (status: string, resetsAt = NOW + 60 * MIN) => ({
  '5h-status': status, '5h-utilization': '0.91', '5h-reset': String(resetsAt / 1000),
});

describe('오래 선 물음', () => {
  const ask = (sessionId: string, at: number, command = 'deploy') => createEvent(db, {
    event_id: `e${++seq}`, event_type: 'PermissionRequest', session_id: sessionId, timestamp: at,
    payload: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
  });

  test('5분부터 한 물음에 한 번. 다음 물음은 다시 알린다', () => {
    session('s1');
    ask('s1', NOW);
    check(NOW + 4 * MIN);
    expect(kinds()).toEqual([]);
    for (const after of [5, 6, 31, 23 * 60]) check(NOW + after * MIN);
    expect(listAlerts(db)).toMatchObject([{ kind: 'waiting', asked_at: NOW, session: { id: 's1' } }]);
    hook('s1', NOW + DAY - 30 * MIN); // 답하지 않고 새로 부탁했다
    ask('s1', NOW + DAY - 29 * MIN);
    check(NOW + DAY - 23 * MIN);
    expect(kinds()).toEqual(['waiting', 'waiting']);
  });

  test('워커의 물음은 알리지 않고, 여럿이어도 묶지 않으며, 물음의 글은 기록에 남기지 않는다', () => {
    session('worker', { hub_role: 'worker' });
    ask('worker', NOW);
    for (const id of ['a', 'b', 'c', 'd', 'e']) { session(id); ask(id, NOW, 'deploy --token abc'); }
    check(NOW + 6 * MIN);
    expect(listAlerts(db).map((a) => a.session?.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(JSON.stringify(db.query('SELECT * FROM metadata').all())).not.toContain('deploy');
  });
});

describe('같은 도구 연속 실패', () => {
  test('네 번째부터 알리고, 그 세션은 그날 다시 알리지 않는다', () => {
    session('s1');
    fail('s1', 3);
    check();
    expect(kinds()).toEqual([]);
    fail('s1', 1, NOW - MIN + 1000);
    check();
    fail('s1', 5, NOW + MIN, 'Edit');
    check(NOW + 2 * MIN);
    expect(listAlerts(db)).toMatchObject([{ kind: 'failures', tool: 'Bash', streak: 4, count: 1, session: { id: 's1', project_name: 'demo-app' } }]);
  });

  test('사이에 같은 도구가 성공했으면 네 번 실패해도 알리지 않는다', () => {
    session('s1');
    fail('s1', 4);
    db.query("INSERT INTO requests (id, session_id, timestamp, type, tool_name, event_type, duration_ms) VALUES ('pre-ok', 's1', ?, 'tool_call', 'Bash', 'tool', 100)")
      .run(NOW - MIN - 1500);
    check();
    expect(kinds()).toEqual([]);
  });

  test('워커와 끝난 세션, 10분 넘게 지난 실패는 뺀다. 메인과, 역할 표시 없이 Orca 에서 도는 대화는 알린다', () => {
    session('hub-worker', { hub_role: 'worker', orca_terminal: 'term_1' });
    session('orca-only', { orca_terminal: 'term_2' });
    session('ended', { ended_at: NOW - MIN });
    session('old');
    session('main', { hub_role: 'main', orca_terminal: 'term_3' });
    for (const id of ['hub-worker', 'orca-only', 'ended', 'main']) fail(id, 4);
    fail('old', 4, NOW - 11 * MIN);
    check();
    expect(listAlerts(db).map((a) => a.session?.id).sort()).toEqual(['main', 'orca-only']);
  });
});

describe('컨텍스트', () => {
  const used = (id: string, tokens: number, version: string | null = '2.1.358') => createProxyRequest(db, {
    id: `p${++seq}`, timestamp: NOW - MIN, method: 'POST', path: '/v1/messages', status_code: 200, session_id: id,
    model: 'claude-haiku-4-5', tokens_input: tokens, tokens_output: 10, client_user_agent: version && `claude-cli/${version} (external, cli)`,
  } as Parameters<typeof createProxyRequest>[1]);

  test('85% 이상인 진행 중 세션을 나눈 값과 함께 알린다. 무엇으로 나눌지 모르는 세션은 알리지 않는다', () => {
    check();
    for (const id of ['full', 'half', 'nameless']) session(id);
    used('full', 180_000);
    used('half', 100_000);
    used('nameless', 180_000, null);
    check();
    expect(listAlerts(db)).toMatchObject([{ kind: 'context', pct: 90, basis: { max: 200_000, why: 'model' }, session: { id: 'full' } }]);
  });

  test('처음 볼 때 이미 찬 세션은 알리지 않고, 그 뒤에 찬 세션부터 알린다. 다른 종류는 처음부터 알린다', () => {
    session('before');
    used('before', 180_000);
    fail('before', 4);
    check();
    expect(kinds()).toEqual(['failures']);
    session('later');
    used('later', 180_000);
    check(NOW + MIN);
    check(NOW + 2 * MIN);
    expect(listAlerts(db).filter((a) => a.kind === 'context').map((a) => a.session?.id)).toEqual(['later']);
  });
});

describe('구독 한도', () => {
  test('헤더 상태가 바뀔 때 단계마다 한 번. 값이 높아도 allowed 면 알리지 않는다', () => {
    request(NOW, { limits: five('allowed') });
    check();
    expect(kinds()).toEqual([]);
    request(NOW + 1, { limits: five('allowed_warning') });
    check(NOW + 1);
    check(NOW + MIN);
    request(NOW + 2 * MIN, { limits: five('rejected') });
    check(NOW + 2 * MIN);
    expect(listAlerts(db)).toMatchObject([{ kind: 'limit', window: 'five_hour', status: 'rejected' }, { status: 'allowed_warning', pct: 91 }]);
  });

  test('계정이 둘이면 따로 판정하고, 계정 값은 기록에 남기지 않는다', () => {
    request(NOW - 3, { org: 'org-secret-a', limits: five('allowed_warning') });
    request(NOW - 2, { org: 'org-secret-b', limits: five('allowed') });
    request(NOW - 1, { org: 'org-secret-a', limits: five('allowed_warning') });
    check();
    expect(kinds()).toEqual(['limit']);
    request(NOW + 1, { org: 'org-secret-b', limits: five('allowed_warning') });
    check(NOW + 1);
    expect(kinds()).toEqual(['limit', 'limit']);
    expect(JSON.stringify(db.query("SELECT value FROM metadata WHERE key LIKE 'alerts.%'").all())).not.toContain('org-secret');
  });

  test('자정이 지나도 같은 창의 같은 단계는 다시 알리지 않는다', () => {
    const reset = NOW + 14 * 60 * MIN;
    request(NOW, { limits: five('allowed_warning', reset) });
    check();
    const tomorrow = NOW + 13 * 60 * MIN;
    request(tomorrow, { limits: five('allowed_warning', reset) });
    check(tomorrow);
    expect(kinds()).toEqual(['limit']);
  });
});

describe('수집 끊김', () => {
  test('훅만 멈추고 요청이 이어지면, 30분 뒤 첫 요청에서 5분이 지나 한 번 알린다', () => {
    hook('s1', NOW);
    for (let m = 1; m <= 60; m++) request(NOW + m * MIN);
    check(NOW + 35 * MIN);
    expect(kinds()).toEqual([]);
    check(NOW + 36 * MIN);
    check(NOW + 60 * MIN);
    expect(kinds()).toEqual(['silence']);
  });

  test('쉬다가 다시 쓸 때 요청이 훅보다 몇 초 먼저 온 것은 끊김이 아니다', () => {
    hook('s1', NOW);
    const back = NOW + 95 * MIN;
    request(back);
    check(back + 1000);
    hook('s1', back + 3000);
    request(back + 4000);
    check(back + 6 * MIN);
    expect(kinds()).toEqual([]);
  });

  test('프록시를 쓰지 않거나 훅을 받은 적이 없으면 알 수 없으므로 알리지 않는다', () => {
    hook('s1', NOW);
    check(NOW + 5 * 60 * MIN);
    expect(kinds()).toEqual([]);
    db.run('DELETE FROM requests');
    request(NOW);
    check(NOW + 60 * MIN);
    expect(kinds()).toEqual([]);
  });
});

describe('평소 하루의 3배', () => {
  const days = (count: number) => { for (let d = 1; d <= count; d++) request(NOW - d * DAY, { output: 1000 }); };

  test('오늘 쓴 양이 3배를 넘으면 하루 한 번', () => {
    days(14);
    request(NOW - 2 * MIN, { output: 3000 });
    check();
    expect(kinds()).toEqual([]);
    request(NOW - MIN, { output: 100 });
    check();
    check(NOW + 60 * MIN);
    expect(kinds()).toEqual(['usage']);
  });

  test('기록이 14일이 안 되면 끈다', () => {
    days(13);
    request(NOW - MIN, { output: 9000 });
    check();
    expect(kinds()).toEqual([]);
  });
});

describe('기록', () => {
  const found = (id: string): AlertCandidate => ({ kind: 'failures', detail: { session_id: id, tool: 'Bash', streak: 4 }, once: [{ key: id, until: NOW + DAY }] });

  test('5분 안에 셋까지는 하나씩, 넷부터는 묶음 하나로 바꾸고 번호를 지킨다', () => {
    recordAlerts(db, ['a', 'b', 'c'].map(found), NOW);
    expect(listAlerts(db)).toHaveLength(3);
    recordAlerts(db, [found('d')], NOW + MIN);
    const [group] = listAlerts(db);
    expect(listAlerts(db)).toHaveLength(1);
    expect(group).toMatchObject({ count: 4, session: null });
    recordAlerts(db, [found('e')], NOW + 2 * MIN);
    expect(listAlerts(db)).toEqual([{ ...group, count: 5 }]);
    recordAlerts(db, [found('f')], NOW + 10 * MIN);
    expect(listAlerts(db)).toHaveLength(2);
  });

  test('최근 50개만 남긴다', () => {
    for (let i = 0; i < 55; i++) recordAlerts(db, [found(`s${i}`)], NOW + i * 6 * MIN);
    expect(listAlerts(db)).toHaveLength(50);
    expect(listAlerts(db)[0].session?.id).toBe('s54');
  });

  test('그만 보기 — 목록에서 빠지고 새로 적지 않는다. 다시 켜면 있던 것이 돌아온다', async () => {
    recordAlerts(db, [found('a')], NOW);
    setMuted(db, 'failures', true);
    recordAlerts(db, [found('b')], NOW + MIN);
    expect(listAlerts(db)).toEqual([]);
    setMuted(db, 'failures', false);
    expect(listAlerts(db).map((a) => a.session?.id)).toEqual(['a']);
  });
});

describe('/api/alerts', () => {
  const call = async (path: string, body?: unknown) => {
    const res = await alertsRouter(new Request(`http://localhost${path}`, body ? { method: 'POST', body: JSON.stringify(body) } : undefined), db);
    return { status: res!.status, body: await res!.json() as { data?: { alerts: unknown[]; muted: string[] } } };
  };

  test('목록과 그만 보기', async () => {
    session('s1');
    fail('s1', 4);
    check();
    expect((await call('/api/alerts')).body.data).toMatchObject({ alerts: [{ kind: 'failures' }], muted: [] });
    expect((await call('/api/alerts/mute', { kind: 'failures', muted: true })).body.data).toEqual({ alerts: [], muted: ['failures'] });
    expect((await call('/api/alerts/mute', { kind: 'failures', muted: false })).body.data?.muted).toEqual([]);
  });

  test('모르는 종류는 400', async () => {
    expect((await call('/api/alerts/mute', { kind: 'other', muted: true })).status).toBe(400);
    expect((await call('/api/alerts/mute', { kind: 'limit' })).status).toBe(400);
  });
});

test('감시는 멈춘 뒤에 읽기가 끝나도 적지 않는다', async () => {
  session('s1', {}, Date.now());
  fail('s1', 4, Date.now());
  const { promise: asked, resolve: onAsk } = Promise.withResolvers<void>();
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  const stop = startAlertWatch(db, async (now) => {
    onAsk();
    await released;
    return readAlertFacts(db, now);
  }, 1);
  await asked;
  stop();
  release();
  await Bun.sleep(5);
  expect(kinds()).toEqual([]);
});
