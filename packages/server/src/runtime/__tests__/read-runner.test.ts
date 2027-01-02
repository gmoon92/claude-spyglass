/**
 * 화면 조회 Worker(read-runner·read-worker) — 조회가 메인 스레드 밖에서 돌고, 집계가 길어도 목록과 상태가 기다리지 않는지.
 * 나누기와 겹침은 가짜 Worker 로, 값과 배선은 진짜 Worker 로 본다.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout, setSystemTime, spyOn } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent, createProxyRequest, createRequest, createSession, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../../api';
import { clearToolStatsCache } from '../../routes/tool-stats-cache';
import { invalidateStatusCache } from '../../routes/status';
import { createReadRunner, isAggregate, setReadRunner, type ReadRunner } from '../read-runner';

setDefaultTimeout(30_000);

const RealWorker = globalThis.Worker;
type Asked = { id: number; get?: string; statusAt?: number; alertsAt?: number };

/** 맡은 것을 적어 두기만 하는 Worker — 답은 테스트가 준다. */
class FakeWorker extends EventTarget {
  static all: FakeWorker[] = [];
  static autoReady = true;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  got: Asked[] = [];
  /** 조회가 아닌 말(끝내기·판 번호 표). */
  told: Array<{ type: string }> = [];
  constructor() {
    super();
    FakeWorker.all.push(this);
    if (FakeWorker.autoReady) queueMicrotask(() => this.send({ ready: true }));
  }
  postMessage(m: Asked | { type: string }): void { if ('id' in m) this.got.push(m); else this.told.push(m); }
  terminate(): void {}
  send(data: object): void { this.onmessage?.({ data } as MessageEvent); }
  answer(data: unknown): void {
    this.send({ id: this.got.at(-1)!.id, status: 200, body: new TextEncoder().encode(JSON.stringify({ success: true, data })).buffer });
  }
  crash(): void { this.onerror?.({ message: 'boom' } as ErrorEvent); }
}

const url = (path: string) => new URL(`http://127.0.0.1:45277${path}`);
const until = async (ok: () => boolean) => { while (!ok()) await Bun.sleep(1); };
const json = async (r: Response | Promise<Response>) => (await (await r).json()) as Record<string, unknown>;

describe('조회 나누기', () => {
  let runner: ReadRunner;
  let heavy: FakeWorker;
  let light: FakeWorker;
  beforeEach(async () => {
    FakeWorker.all = [];
    FakeWorker.autoReady = true;
    globalThis.Worker = FakeWorker as unknown as typeof Worker;
    spyOn(console, 'warn').mockImplementation(() => {});
    runner = createReadRunner('/nowhere.db');
    await until(() => FakeWorker.all.length === 2);
    // 어느 것이 집계 몫인지는 맡겨 보아 안다.
    const probe = runner.get(url('/api/stats/requests'));
    await until(() => FakeWorker.all.some((w) => w.got.length > 0));
    heavy = FakeWorker.all.find((w) => w.got.length > 0)!;
    light = FakeWorker.all.find((w) => w !== heavy)!;
    heavy.answer('probe');
    await probe;
    heavy.got = [];
  });
  afterEach(() => { runner.stop(); globalThis.Worker = RealWorker; setSystemTime(); (console.warn as unknown as { mockRestore(): void }).mockRestore(); });

  it('집계가 도는 동안에도 목록과 상태는 바로 시작한다', async () => {
    const slow = runner.get(url('/api/dashboard'));
    const list = runner.get(url('/api/sessions?limit=10'));
    await until(() => light.got.length === 1);
    light.answer(['s1']);
    expect(await json(list)).toEqual({ success: true, data: ['s1'] });
    const facts = runner.statusFacts(1);
    await until(() => FakeWorker.all[2]?.got.length === 1);
    FakeWorker.all[2]!.send({ id: FakeWorker.all[2]!.got[0]!.id, facts: { todaySessions: 3 } });
    expect(await facts).toMatchObject({ todaySessions: 3 });
    heavy.answer('done');
    expect(await json(slow)).toEqual({ success: true, data: 'done' });
  });

  it('서브에이전트 집계가 도는 동안에도 홈 요약과 세션 목록은 바로 시작한다', async () => {
    const slow = runner.get(url('/api/stats/subagents'));
    await until(() => heavy.got.length === 1);
    const home = runner.get(url('/api/home/summary?today=1'));
    await until(() => light.got.length === 1);
    light.answer('home');
    expect(await json(home)).toEqual({ success: true, data: 'home' });
    const list = runner.get(url('/api/sessions?limit=10'));
    await until(() => light.got.length === 2);
    light.answer(['s1']);
    expect(await json(list)).toEqual({ success: true, data: ['s1'] });
    expect(heavy.got.length).toBe(1); // 아직 도는 중이다
    heavy.answer('done');
    await slow;
  });

  it('하다 만 일을 훑는 동안에도 지금 움직일 일은 바로 시작한다. 치운 줄이 남지 않게 마지막 답은 들고 있지 않는다', async () => {
    const left = runner.get(url('/api/now/left'));
    const now = runner.get(url('/api/now'));
    await until(() => FakeWorker.all[2]?.got.length === 1 && heavy.got.length === 1);
    expect(heavy.got[0].get).toEndWith('/api/now/left');
    FakeWorker.all[2]!.answer(1);
    heavy.answer(2);
    await Promise.all([left, now]);
    expect(isAggregate('/api/now/left')).toBe(false);
  });

  it('반복되는 문제를 먼저 물어도 지금 움직일 일은 바로 시작한다. 하나를 연 조회는 목록 줄에 남는다', async () => {
    const walls = runner.get(url('/api/again'));
    const now = runner.get(url('/api/now'));
    await until(() => FakeWorker.all[2]?.got.length === 1 && heavy.got.length === 1);
    expect([asked(heavy), asked(FakeWorker.all[2]!)]).toEqual([['/api/again'], ['/api/now']]);
    FakeWorker.all[2]!.answer(1);
    heavy.answer(2);
    await Promise.all([walls, now]);
    const one = runner.get(url('/api/again/one?id=w'));
    await until(() => light.got.length === 1);
    light.answer(3);
    await one;
    expect(isAggregate('/api/again')).toBe(false);
  });

  it('훅과 도구를 읽는 동안에도 대화 목록은 바로 시작한다. 마지막 답은 들고 있지 않는다', async () => {
    const tools = runner.get(url('/api/hook-tools'));
    const list = runner.get(url('/api/sessions?limit=10'));
    await until(() => light.got.length === 1 && heavy.got.length === 1);
    expect(asked(heavy)).toEqual(['/api/hook-tools']);
    light.answer(1);
    heavy.answer(2);
    await Promise.all([tools, list]);
    expect(isAggregate('/api/hook-tools')).toBe(false);
  });

  it('늘 실리는 규칙을 세는 동안에도 누른 대화는 바로 시작한다. 마지막 답을 들고 있는다', async () => {
    const rules = runner.get(url('/api/instructions/at-start'));
    const turns = runner.get(url('/api/sessions/a/turns?limit=10'));
    await until(() => light.got.length === 1 && heavy.got.length === 1);
    expect(asked(light)).toEqual(['/api/sessions/a/turns?limit=10']);
    light.answer(1);
    heavy.answer(2);
    await Promise.all([rules, turns]);
    expect(isAggregate('/api/instructions/at-start')).toBe(true);
  });

  it('상태와 지금과 한도는 셋째 줄, 「이 컴퓨터」의 이름은 집계 줄에서 돈다 — 그동안 하루 그림은 기다리지 않고, 셋째 줄은 상태, 지금, 한도의 차례다', async () => {
    const names = '/api/this-computer/talks';
    const limits = ['/api/usage/limits/week', '/api/usage/limits'];
    const all = [...[...limits, names].map((p) => runner.get(url(p))), runner.statusFacts(7), runner.get(url('/api/picture/day?range=day')), runner.get(url('/api/now'))];
    await until(() => FakeWorker.all[2]?.got.length === 1);
    const third = FakeWorker.all[2]!;
    light.answer(1);
    expect(asked(light)).toEqual(['/api/picture/day?range=day']);
    third.send({ id: third.got.at(-1)!.id, facts: {} });
    for (let i = 0; i < 3; i += 1) third.answer(i);
    expect(asked(third)).toEqual(['status', '/api/now', ...limits]);
    expect(asked(heavy)).toEqual([names]);
    heavy.answer(1);
    await Promise.all(all);
    expect(isAggregate(names)).toBe(false);
  });

  it('하루 그림이 도는 동안에도 지금과 작은 그림은 바로 시작한다', async () => {
    const day = runner.get(url('/api/picture/day?range=day'));
    const card = [runner.get(url('/api/now?since=1')), runner.get(url('/api/picture/talk-mini?ids=a'))];
    await until(() => FakeWorker.all[2]?.got.length === 1);
    const third = FakeWorker.all[2]!;
    third.answer(1);
    third.answer(2);
    await Promise.all(card);
    expect(asked(third).sort()).toEqual(['/api/now?since=1', '/api/picture/talk-mini?ids=a']);
    expect(asked(light)).toEqual(['/api/picture/day?range=day']); // 아직 도는 중이다
    light.answer(3);
    await day;
  });

  it('긴 대화를 통째로 읽는 중이면 지금은 목록 줄에서 바로 시작하고, 기다리기만 하는 긴 대화보다는 셋째 줄에서 앞선다', async () => {
    const limits = runner.get(url('/api/usage/limits'));
    await until(() => FakeWorker.all[2]?.got.length === 1);
    const third = FakeWorker.all[2]!;
    const big = runner.get(url('/api/sessions/big/turns?payload=0'));
    const first = runner.get(url('/api/now?since=1'));
    third.answer(1);
    third.answer(2);
    await Promise.all([limits, first]);
    expect(asked(third)).toEqual(['/api/usage/limits', '/api/now?since=1', '/api/sessions/big/turns?payload=0']);
    const card = ['/api/now?since=2', '/api/picture/talk-mini?ids=a'].map((p) => runner.get(url(p)));
    light.answer(3);
    light.answer(4);
    await Promise.all(card);
    expect(asked(light).sort()).toEqual(['/api/now?since=2', '/api/picture/talk-mini?ids=a']);
    third.answer(5);
    await big;
  });

  it('긴 대화를 다 읽어 지금의 줄이 바뀔 때도 도는 것 하나, 기다리는 것 하나이고, 나중에 물은 답이 나중에 간다', async () => {
    const big = runner.get(url('/api/sessions/big/turns?payload=0'));
    await until(() => FakeWorker.all[2]?.got.length === 1);
    const third = FakeWorker.all[2]!;
    const day = runner.get(url('/api/picture/day?range=day'));
    const gone = new AbortController();
    const left = runner.get(url('/api/picture/talk-mini?ids=a'), gone.signal);
    const waiting = [runner.get(url('/api/now')), runner.get(url('/api/now'))];
    third.answer(1); // 여기서부터 셋째 줄은 비어 있다
    await big;
    waiting.push(runner.get(url('/api/now')));
    gone.abort();
    await left;
    light.answer(2);
    await day;
    const later = runner.get(url('/api/now'));
    expect(asked(light)).toEqual(['/api/picture/day?range=day', '/api/now']);
    light.answer('old');
    for (const r of waiting) expect(await json(r)).toEqual({ success: true, data: 'old' });
    light.answer('new');
    expect(await json(later)).toEqual({ success: true, data: 'new' });
    expect(asked(light)).toEqual(['/api/picture/day?range=day', '/api/now', '/api/now']);

    const after = runner.get(url('/api/now'));
    expect(asked(third).at(-1)).toBe('/api/now');
    third.answer(3);
    await after;
  });

  const turns50 = (id: string): string => `/api/sessions/${id}/turns?payload=0&reminders=new&limit=50`;
  const asked = (w: FakeWorker): string[] => w.got.map((m) => (m.get ? m.get.replace('http://127.0.0.1:45277', '') : m.alertsAt !== undefined ? 'alerts' : 'status'));

  it('한 세션을 깊게 세는 조회가 도는 동안에도 다른 세션의 최근 턴은 바로 시작한다', async () => {
    const deep = [runner.get(url('/api/sessions/big/summary')), runner.get(url('/api/friction?session_id=big&from=0&turns=1'))];
    const turns = runner.get(url(turns50('small')));
    expect(asked(light)).toEqual([turns50('small')]);
    light.answer(['t1']);
    expect(await json(turns)).toEqual({ success: true, data: ['t1'] });
    expect(asked(heavy)).toEqual(['/api/sessions/big/summary']); // 아직 도는 중이다
    heavy.answer(1);
    heavy.answer(2);
    await Promise.all(deep);
    // 홈의 「막힌 곳」은 몇 초 걸리는 통계를 기다리지 않게 목록 줄에 남는다.
    const home = runner.get(url('/api/friction'));
    expect(asked(light).at(-1)).toBe('/api/friction');
    light.answer(3);
    await home;
  });

  it('큰 대화의 한 일과 길이를 세는 동안에도 대화 목록과 그 대화의 부탁은 바로 시작한다', async () => {
    const deep = ['did', 'length'].map((what) => runner.get(url(`/api/talks/${what}?id=big`)));
    const quick = ['/api/sessions?limit=10', '/api/talks/asks?id=big', '/api/talks/steps?id=big&turn=t1'];
    const all = quick.map((path) => runner.get(url(path)));
    for (const path of quick) light.answer(path);
    await Promise.all(all);
    expect(asked(light)).toEqual(quick);
    expect(asked(heavy)).toEqual(['/api/talks/did?id=big']); // 아직 도는 중이다
    heavy.answer(1);
    heavy.answer(2);
    await Promise.all(deep);
    expect(isAggregate('/api/talks/length')).toBe(false);
  });

  it('줄일 수 있는 사용량을 세는 동안 대화 목록은 바로 시작하고, 기다리는 줄에서는 대화의 길이가 먼저다', async () => {
    const running = runner.get(url('/api/talks/did?id=big'));
    const waiting = ['savings', 'length'].map((what) => runner.get(url(`/api/talks/${what}?id=big`)));
    const list = runner.get(url('/api/sessions?limit=10'));
    expect(asked(light)).toEqual(['/api/sessions?limit=10']);
    light.answer(1);
    await list;
    for (const n of [1, 2, 3]) heavy.answer(n);
    await Promise.all([running, ...waiting]);
    expect(asked(heavy)).toEqual(['/api/talks/did?id=big', '/api/talks/length?id=big', '/api/talks/savings?id=big']);
  });

  it('파일의 코드 변경 이력을 여는 동안에도 대화 목록은 바로 시작한다', async () => {
    const file = runner.get(url('/api/code/file?path=/repo/cart.js'));
    const list = runner.get(url('/api/sessions?limit=10'));
    light.answer('/api/sessions?limit=10');
    await list;
    expect([asked(light), asked(heavy)]).toEqual([['/api/sessions?limit=10'], ['/api/code/file?path=/repo/cart.js']]);
    heavy.answer(1);
    await file;
  });

  const whole = (id: string, version = ''): string => `/api/sessions/${id}/turns?payload=0&reminders=new&since_version=${version}`;

  it('세션 전체를 처음 받는 조회는 그때 띄운 셋째 줄에서 돈다 — 그동안 다른 세션도 새 턴도 홈 집계도 기다리지 않는다', async () => {
    expect(FakeWorker.all.length).toBe(2);
    const first = runner.get(url(whole('big')));
    await until(() => FakeWorker.all[2]?.got.length === 1);
    const third = FakeWorker.all[2]!;
    expect(asked(third)).toEqual([whole('big')]);
    const light50 = runner.get(url(turns50('small')));
    light.answer(1);
    const changed = runner.get(url(whole('small', 'ab12.3')));
    light.answer(2);
    const tui = runner.get(url('/api/sessions/small/turns')); // 본문을 실으면 최근 100턴뿐이다
    light.answer(3);
    const home = runner.get(url('/api/dashboard'));
    heavy.answer(4);
    await Promise.all([light50, changed, tui, home]);
    expect(asked(light)).toEqual([turns50('small'), whole('small', 'ab12.3'), '/api/sessions/small/turns']);
    third.answer(['t1']);
    expect(await json(first)).toEqual({ success: true, data: ['t1'] });
    expect(FakeWorker.all.length).toBe(3);
  });

  it('전체를 준 판 번호 표는 답보다 먼저 목록 줄로 간다', async () => {
    const first = runner.get(url(whole('big')));
    await until(() => FakeWorker.all[2]?.got.length === 1);
    const third = FakeWorker.all[2]!;
    const turnTable = { key: 'k', sent: { id: 'ab12' } };
    let toldFirst = false;
    void first.then(() => { toldFirst = light.told.length === 1; });
    third.send({ id: third.got[0]!.id, status: 200, body: new ArrayBuffer(0), turnTable });
    await first;
    expect(light.told).toMatchObject([{ type: 'turn-table', turnTable }]);
    expect(toldFirst).toBe(true);
  });

  it('셋째 줄도 죽으면 다시 뜨고, 서버를 끄면 함께 끝난다', async () => {
    const lost = runner.get(url(whole('big')));
    await until(() => FakeWorker.all[2]?.got.length === 1);
    FakeWorker.all[2]!.crash();
    expect((await lost).status).toBe(503);
    const again = runner.get(url(whole('big')));
    await until(() => FakeWorker.all[3]?.got.length === 1);
    FakeWorker.all[3]!.answer(['t1']);
    expect((await again).status).toBe(200);
    runner.stop();
    expect(FakeWorker.all[3]!.told).toEqual([{ type: 'close' }]);
  });

  it('세션을 연달아 누르면 마지막 세션의 최근 턴과 요약이 앞의 것보다 먼저다', async () => {
    const stats = [runner.get(url('/api/dashboard')), runner.get(url('/api/stats/tools'))];
    const all = ['a', 'b', 'c'].flatMap((id) => [
      runner.get(url(`/api/sessions/${id}`)), runner.get(url(turns50(id))), runner.get(url(`/api/sessions/${id}/summary`)),
    ]);
    for (let i = 0; i < 6; i += 1) light.answer(i);
    expect(asked(light)).toEqual(['/api/sessions/a', turns50('c'), turns50('b'), turns50('a'), '/api/sessions/b', '/api/sessions/c']);
    for (let i = 0; i < 5; i += 1) heavy.answer(i);
    expect(asked(heavy)).toEqual(['/api/dashboard', '/api/sessions/c/summary', '/api/sessions/b/summary', '/api/sessions/a/summary', '/api/stats/tools']);
    await Promise.all([...stats, ...all]);
  });

  it('앞서 누른 세션을 다시 누르면 기다리던 조회가 맨 앞으로 온다', async () => {
    const all = ['x', 'a', 'b', 'c', 'a'].flatMap((id) => [runner.get(url(turns50(id))), runner.get(url(`/api/sessions/${id}/summary`))]);
    for (let i = 0; i < 4; i += 1) { light.answer(i); heavy.answer(i); }
    expect(asked(light)).toEqual(['x', 'a', 'c', 'b'].map(turns50));
    expect(asked(heavy)).toEqual(['x', 'a', 'c', 'b'].map((id) => `/api/sessions/${id}/summary`));
    await Promise.all(all);
  });

  it('떠난 세션의 기다리던 조회는 하지 않는다 — 홈 통계가 바로 다음이다', async () => {
    const left = new AbortController();
    const all = ['a', 'b', 'c'].flatMap((id) => [
      runner.get(url(`/api/sessions/${id}/summary`), left.signal), runner.get(url(`/api/friction?session_id=${id}&from=0&turns=1`), left.signal),
    ]);
    const home = runner.get(url('/api/dashboard'));
    left.abort();
    heavy.answer('a');
    expect(asked(heavy)).toEqual(['/api/sessions/a/summary', '/api/dashboard']); // 이미 시작한 것은 끝까지 돈다
    heavy.answer('home');
    expect(await json(home)).toEqual({ success: true, data: 'home' });
    await Promise.all(all); // 떠난 요청도 끝난다
    expect(heavy.got.length).toBe(2);
  });

  it('여럿이 기다리는 조회는 모두 떠나야 빠진다', async () => {
    const running = runner.get(url('/api/requests'));
    const [first, second, third] = [new AbortController(), new AbortController(), new AbortController()];
    const gone = [runner.get(url(turns50('a')), first.signal), runner.get(url(turns50('a')), second.signal)];
    first.abort();
    const stays = runner.get(url(turns50('a')), third.signal);
    second.abort();
    const late = runner.get(url(turns50('b')), first.signal); // 줄에 서기 전에 떠났다
    light.answer('running');
    light.answer(['t1']);
    expect(asked(light)).toEqual(['/api/requests', turns50('a')]);
    expect(await json(stays)).toEqual({ success: true, data: ['t1'] });
    await Promise.all([running, ...gone, late]);

    // 모두 떠난 뒤 다시 물으면 새로 선다.
    const busy = runner.get(url('/api/requests'));
    const left = new AbortController();
    const dropped = runner.get(url(turns50('c')), left.signal);
    left.abort();
    const again = runner.get(url(turns50('c')));
    light.answer('busy');
    light.answer(['t2']);
    expect(await json(again)).toEqual({ success: true, data: ['t2'] });
    await Promise.all([busy, dropped]);
  });

  it('집계가 밀려 있고 세션을 계속 눌러도 알림 판정은 도는 것 하나만 기다린다', async () => {
    const before = ['/api/dashboard', '/api/stats/tools', '/api/sessions/a/summary'].map((p) => runner.get(url(p)));
    const alerts = runner.alertFacts(7);
    const after = runner.get(url('/api/sessions/b/summary'));
    heavy.answer('dashboard');
    expect(asked(heavy)).toEqual(['/api/dashboard', 'alerts']);
    heavy.send({ id: heavy.got.at(-1)!.id, alerts: {} });
    await alerts;
    for (let i = 0; i < 3; i += 1) heavy.answer(i);
    await Promise.all([...before, after]);
  });

  it('겹친 조회는 도는 것과 기다리는 것 하나씩만 둔다 — 밀린 「최근 7일」은 가장 나중 요청의 기간으로 한 번 읽는다', async () => {
    const t = Date.now();
    const range = (days: number, now: number) => `/api/dashboard?from=${now - days * 86_400_000}&to=${now}`;
    setSystemTime(new Date(t));
    const running = runner.get(url(range(7, t)));
    const asks = [5_000, 10_000, 20_000].map((later) => {
      setSystemTime(new Date(t + later));
      return runner.get(url(range(7, t + later)));
    });
    const day = runner.get(url(range(1, t + 20_000)));
    const project = runner.get(url(`${range(7, t + 20_000)}&project=x`));
    heavy.answer('첫 7일');
    expect(await json(running)).toEqual({ success: true, data: '첫 7일' });
    expect(heavy.got.at(-1)!.get).toEndWith(range(7, t + 20_000));
    heavy.answer('다음 7일');
    for (const r of asks) expect(await json(r)).toEqual({ success: true, data: '다음 7일' });
    heavy.answer('하루');
    expect(await json(day)).toEqual({ success: true, data: '하루' });
    heavy.answer('프로젝트');
    expect(await json(project)).toEqual({ success: true, data: '프로젝트' });
    expect(heavy.got.length).toBe(4);
  });

  it('자정을 넘긴 「오늘」은 앞의 것과 묶지 않는다', async () => {
    const midnight = new Date().setHours(24, 0, 0, 0);
    setSystemTime(new Date(midnight - 1_000));
    const all = [runner.get(url('/api/stats/requests')), runner.get(url('/api/usage/today'))];
    setSystemTime(new Date(midnight + 1_000));
    all.push(runner.get(url('/api/usage/today')));
    for (let i = 1; i <= 3; i++) {
      expect(heavy.got.length).toBe(i);
      heavy.answer(i);
    }
    await Promise.all(all);
  });

  it('이미 시작한 조회에는 붙지 않는다 — 그 뒤에 생긴 기록이 빠진다', async () => {
    const before = runner.get(url('/api/requests'));
    const after = runner.get(url('/api/requests'));
    const same = runner.get(url('/api/requests'));
    light.answer(['a']);
    expect(await json(before)).toEqual({ success: true, data: ['a'] });
    light.answer(['a', 'b']);
    expect(await json(after)).toEqual({ success: true, data: ['a', 'b'] });
    expect(await json(same)).toEqual({ success: true, data: ['a', 'b'] });
    expect(light.got.length).toBe(2);
  });

  it('Worker 가 죽으면 걸린 조회를 503 으로 끝내고, 다음 조회 때 다시 띄운다', async () => {
    const lost = [runner.get(url('/api/sessions')), runner.get(url('/api/requests'))];
    light.crash();
    for (const r of await Promise.all(lost)) {
      expect(r.status).toBe(503);
      expect(await json(r)).toEqual({ success: false, error: 'boom', retry_after_ms: 1000 });
    }
    // 돌던 것도, 줄에서 기다리다 끝난 것도 새로 읽는다.
    const again = [runner.get(url('/api/requests')), runner.get(url('/api/sessions'))];
    await until(() => FakeWorker.all.length === 3 && FakeWorker.all[2].got.length === 1);
    FakeWorker.all[2].answer('back');
    FakeWorker.all[2].answer('back');
    for (const r of again) expect(await json(r)).toEqual({ success: true, data: 'back' });
  });

  it('이어서 죽으면 다시 띄우는 간격이 늘고, 그동안의 조회는 바로 503 을 받는다', async () => {
    const at = Date.now();
    setSystemTime(new Date(at));
    let workers = 2;
    const crashOnce = async () => {
      const r = runner.get(url('/api/sessions'));
      await until(() => FakeWorker.all.at(-1)!.got.length === 1 || light.got.length === 1);
      (FakeWorker.all.length === 2 ? light : FakeWorker.all.at(-1)!).crash();
      light.got = [];
      await r;
    };
    await crashOnce();
    await crashOnce(); // 첫 실패 뒤에는 바로 띄운다
    workers = FakeWorker.all.length;
    expect(await json(runner.get(url('/api/sessions')))).toMatchObject({ error: 'read worker is not running', retry_after_ms: 1000 });
    expect(FakeWorker.all.length).toBe(workers);
    // 다시 띄운 것도 죽으면 두 배를 쉰다 — 503 에 싣는 간격도 같다.
    setSystemTime(new Date(at + 1000));
    const third = runner.get(url('/api/sessions'));
    await until(() => FakeWorker.all.length === workers + 1 && FakeWorker.all.at(-1)!.got.length === 1);
    FakeWorker.all.at(-1)!.crash();
    expect(await json(third)).toMatchObject({ error: 'boom', retry_after_ms: 2000 });
  });

  it('멈추면 기다리던 조회가 끝난다 — 서버 종료를 붙잡지 않는다', async () => {
    const waiting = [runner.get(url('/api/dashboard')), runner.get(url('/api/sessions'))];
    runner.stop();
    for (const r of await Promise.all(waiting)) expect(r.status).toBe(503);
  });
});

describe('진짜 Worker', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spyglass-read-worker-'));
  const NOW = Date.now();
  let db: SpyglassDatabase;
  let runner: ReadRunner;
  beforeAll(() => {
    db = new SpyglassDatabase({ dbPath: join(dir, 't.db'), autoInit: true });
    const q = db.instance;
    createSession(q, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });
    createRequest(q, { id: 'p1', session_id: 's1', turn_id: 'T1', timestamp: NOW - 60_000, type: 'prompt', tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, payload: '{"prompt":"x"}' } as never);
    createRequest(q, { id: 'b1', session_id: 's1', turn_id: 'T1', timestamp: NOW - 59_000, type: 'tool_call', event_type: 'tool', tool_name: 'Bash', tool_detail: 'ls', tokens_input: 3, tokens_output: 4, tokens_total: 7, duration_ms: 12, payload: '{}' } as never);
    createProxyRequest(q, { id: 'x1', timestamp: NOW - 58_000, method: 'POST', path: '/v1/messages', status_code: 200, session_id: 's1', turn_id: 'T1', model: 'claude-sonnet-5-6', tokens_input: 5, tokens_output: 6, response_time_ms: 900 } as never);
    runner = createReadRunner(join(dir, 't.db'));
  });
  afterEach(() => { setReadRunner(null); invalidateStatusCache(); });
  afterAll(() => { runner.stop(); db.close(); rmSync(dir, { recursive: true, force: true }); });

  const call = async (path: string) => {
    const res = await apiRouter(new Request(url(path)), db.instance);
    return { status: res.status, type: res.headers.get('Content-Type'), body: await res.json() };
  };
  /** 부를 때마다 바뀌는 값(지금 시각·걸린 시간·맥의 남은 디스크)을 지운다. */
  const stable = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x) => (['at', 'checkedAt', 'computed_at', 'computed_ms', 'generated_at', 'as_of', 'asOf', 'from', 'to', 'freeBytes'].includes(k) ? null : x)));

  const PATHS = [
    '/api/dashboard', `/api/dashboard?from=${NOW - 86_400_000}`, '/api/home/summary', '/api/usage/today', '/api/usage/top-sessions', '/api/usage/top-asks', '/api/usage/week', '/api/usage/limits',
    '/api/stats/sessions', '/api/stats/requests', '/api/stats/cache', '/api/stats/proxy', '/api/stats/subagents', '/api/stats/tools',
    '/api/metrics/model-usage', '/api/metrics/tool-categories', '/api/metrics/burn-rate', '/api/metrics/cache-trend',
    '/api/sessions', '/api/sessions/active', '/api/sessions/s1', '/api/sessions/s1/turns', '/api/sessions/s1/requests', '/api/sessions/s1/summary',
    '/api/sessions/s1/compactions', '/api/sessions/s1/subagent-usage', '/api/sessions/context?ids=s1', '/api/sessions/activity?ids=s1',
    '/api/requests', '/api/requests/top', '/api/requests/by-type/prompt', '/api/requests/p1/payload', '/api/projects', '/api/projects/hub/sessions',
    '/api/friction', '/api/friction/week', '/api/events', '/api/conversations?session_id=s1', '/api/instructions/footprint', '/api/proxy-requests', '/api/proxy-requests/stats',
    '/api/proxy/active-sessions', '/api/system-prompts', '/api/meta-docs', '/api/now', '/api/now/left', '/api/status', '/api/requests?limit=-1', '/api/none',
  ];
  it.each(PATHS)('%s — 메인 스레드에서 읽은 것과 같은 응답', async (path) => {
    setReadRunner(null);
    clearToolStatsCache();
    const here = await call(path);
    invalidateStatusCache();
    setReadRunner(runner);
    const there = await call(path);
    expect({ ...there, body: stable(there.body) }).toEqual({ ...here, body: stable(here.body) });
  });

  it('DB 파일을 잠깐 못 열면 「또」는 채우는 중이고, 열리면 그 Worker 가 그대로 답한다', async () => {
    const path = join(dir, 'denied.db');
    const own = new SpyglassDatabase({ dbPath: path, autoInit: true });
    const reader = createReadRunner(path);
    chmodSync(path, 0);
    const denied = await reader.get(url('/api/again'));
    expect([denied.status, await denied.json()]).toEqual([202, { success: true, status: 'computing', retry_after_ms: 1500 }]);
    expect((await reader.get(url('/api/sessions'))).status).toBe(503); // 다른 조회의 화면은 이 답을 모른다
    chmodSync(path, 0o600);
    expect((await reader.get(url('/api/again'))).status).toBe(200);
    reader.stop();
    own.close();
  });

  it('하루 그림은 알림 뒤에 끝난 요청이 많으면 먼저 답하고, 답한 뒤에 세어 다음 답에 넣는다', async () => {
    const path = join(dir, 'picture.db');
    const own = new SpyglassDatabase({ dbPath: path, autoInit: true });
    const q = own.instance;
    createSession(q, { id: 'p', project_name: 'hub', started_at: NOW - 3_600_000 });
    createEvent(q, { event_id: 'start', event_type: 'SessionStart', session_id: 'p', timestamp: NOW - 3_600_000, payload: '{}' } as never);
    const prompt = (turn: string, at: number, prompt_origin: string) => createRequest(q, { id: turn, session_id: 'p', turn_id: turn, timestamp: at, type: 'prompt', prompt_origin, payload: '{}' } as never);
    for (let i = 0; i < 10; i++) {
      const at = NOW - 3_000_000 + i * 60_000;
      prompt(`m${i}`, at, 'human');
      prompt(`n${i}`, at + 20_000, 'auto');
      createEvent(q, { event_id: `e${i}`, event_type: 'Stop', session_id: 'p', timestamp: at + 40_000, payload: '{}' } as never);
    }
    const reader = createReadRunner(path);
    const read = async () => (await json(reader.get(url('/api/picture/day')))) as { status?: string; data: { alive: { done: unknown[] } } };
    const first = await read();
    expect([first.status, first.data.alive.done.length]).toEqual(['stale', 0]);
    let last = first;
    while (last.status === 'stale') { await Bun.sleep(100); last = await read(); }
    expect([last.status, last.data.alive.done.length]).toEqual([undefined, 10]);
    reader.stop();
    own.close();
  });

  it('알림 판정에 쓸 값도 Worker 가 읽는다', async () => {
    expect(await runner.alertFacts(NOW)).toMatchObject({ contexts: [], failures: [], limits: [], usage: { typical_day: null } });
  });

  it('메인 스레드가 방금 쓴 기록이 다음 조회에 보인다', async () => {
    setReadRunner(runner);
    const before = (await call('/api/dashboard')).body as { data: { summary: { totalSessions: number } } };
    createSession(db.instance, { id: 's2', project_name: 'hub', started_at: NOW });
    createRequest(db.instance, { id: 'p2', session_id: 's2', turn_id: 'T2', timestamp: NOW, type: 'prompt', tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, payload: '{}' } as never);
    const after = (await call('/api/dashboard')).body as typeof before;
    expect(after.data.summary.totalSessions).toBe(before.data.summary.totalSessions + 1);
  });

  it('방금 쓴 토큰도 보인다 — 읽기 연결이 들고 있던 호출 목록을 다시 쓰지 않는다', async () => {
    const total = async () => ((await call(`/api/dashboard?from=${NOW - 3_600_000}`)).body as { data: { summary: { totalTokens: number } } }).data.summary.totalTokens;
    setReadRunner(runner);
    const before = await total();
    createProxyRequest(db.instance, { id: 'x2', timestamp: NOW, method: 'POST', path: '/v1/messages', status_code: 200, session_id: 's1', turn_id: 'T1', model: 'claude-sonnet-5-6', tokens_input: 100, tokens_output: 0, response_time_ms: 9 } as never);
    expect(await total()).toBe(before + 100);
  });

  it('세션 전체를 받은 뒤 첫 새 턴에서는 바뀐 턴만 온다', async () => {
    setReadRunner(runner);
    type Answer = { data: Array<{ turn_id: string }>; meta: { version: string; partial: boolean } };
    const ask = async (version: string) => (await call(`/api/sessions/s3/turns?payload=0&reminders=new&since_version=${version}`)).body as Answer;
    const prompt = (n: number) => createRequest(db.instance, { id: `s3-p${n}`, session_id: 's3', turn_id: `s3-T${n}`, timestamp: NOW + n, type: 'prompt', tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0 } as never);
    createSession(db.instance, { id: 's3', project_name: 'hub', started_at: NOW });
    prompt(1);
    prompt(2);
    const first = await ask('');
    expect([first.meta.partial, first.data.length]).toEqual([false, 2]);
    prompt(3);
    const next = await ask(first.meta.version);
    expect([next.meta.partial, next.data.map((t) => t.turn_id)]).toEqual([true, ['s3-T3']]);
    // 다시 전체를 받아도(새로 고침) 그다음은 바뀐 턴만이다.
    const reloaded = await ask('');
    expect([reloaded.meta.partial, reloaded.data.length]).toEqual([false, 3]);
    prompt(4);
    expect((await ask(reloaded.meta.version)).data.map((t) => t.turn_id)).toEqual(['s3-T4']);
  });

  it('화면이 연결을 끊은 것이 줄까지 전해진다', async () => {
    const { promise: arrived, resolve } = Promise.withResolvers<AbortSignal | undefined>();
    setReadRunner({ ...runner, get: async (_url, signal) => { resolve(signal); await until(() => signal?.aborted === true); return new Response(); } });
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => apiRouter(req, db.instance) });
    const left = new AbortController();
    const asking = fetch(new URL('/api/sessions/s1/summary', server.url), { signal: left.signal }).catch(() => null);
    const signal = await arrived;
    left.abort();
    await asking;
    await until(() => signal!.aborted);
    await server.stop(true);
  });

  it('조회가 도는 동안 메인 스레드에서 DB 를 읽지 않는다', async () => {
    setReadRunner(runner);
    const query = spyOn(db.instance, 'query');
    for (const path of ['/api/dashboard', '/api/sessions', '/api/requests', '/api/meta-docs', '/api/metrics/cache-trend']) await call(path);
    expect(query).not.toHaveBeenCalled();
    query.mockRestore();
  });
});
