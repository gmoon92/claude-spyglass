/** 켠 뒤 관계 그래프를 언제부터 저절로 열어도 되는가(graph-start.ts). */
import { afterEach, describe, expect, it } from 'bun:test';
import { createGraphStart, graphMayOpen, setGraphStart, type GraphStart } from '../graph-start';

let start: GraphStart;
let opened: boolean;
const begin = (times: { quietMs: number; nobodyMs: number; latestMs: number }) => {
  start = createGraphStart(times);
  opened = false;
  void start.ready.then((may) => { opened = may; });
  start.serving();
};
afterEach(() => { start.stop(); setGraphStart(null); });

describe('그래프를 저절로 여는 때', () => {
  it('첫 화면의 조회가 모두 답하고 조용해진 뒤다. 못 읽은 조회도 답한 것이다', async () => {
    begin({ quietMs: 60, nobodyMs: 30, latestMs: 5_000 });
    const [one, two] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    start.watch(one.promise);
    start.watch(two.promise);
    one.resolve();
    await Bun.sleep(120);
    expect(opened).toBe(false); // 하나가 아직 도는 중이다
    two.reject(new Error('read failed'));
    await Bun.sleep(10);
    expect(opened).toBe(false);
    await start.ready;
  });

  it('조용해지기 전에 또 물으면 다시 기다린다', async () => {
    begin({ quietMs: 100, nobodyMs: 5_000, latestMs: 5_000 });
    start.watch(Promise.resolve());
    await Bun.sleep(40);
    const next = Promise.withResolvers<void>();
    start.watch(next.promise);
    await Bun.sleep(150);
    expect(opened).toBe(false);
    next.resolve();
    await start.ready;
  });

  it('아무도 묻지 않으면 잠깐 뒤, 끝나지 않는 조회가 있어도 가장 늦은 때에는 연다', async () => {
    begin({ quietMs: 5_000, nobodyMs: 20, latestMs: 5_000 });
    await start.ready;
    begin({ quietMs: 5_000, nobodyMs: 5_000, latestMs: 20 });
    start.watch(new Promise(() => {}));
    await start.ready;
  });

  it('서버가 답하기 시작한 때부터 센다. 켜는 데 오래 걸려도 그 전에는 열지 않는다', async () => {
    start = createGraphStart({ quietMs: 20, nobodyMs: 20, latestMs: 20 });
    opened = false;
    void start.ready.then((may) => { opened = may; });
    await Bun.sleep(80);
    expect(opened).toBe(false);
    start.serving();
    await start.ready;
  });

  it('그 전에 서버가 멈추면 열지 않는다. 기다리던 정리는 끝나야 해서 바로 답한다', async () => {
    begin({ quietMs: 20, nobodyMs: 20, latestMs: 20 });
    const reading = Promise.withResolvers<void>();
    start.watch(reading.promise);
    setGraphStart(start);
    const cleanup = graphMayOpen();
    start.stop();
    expect(await cleanup).toBe(false);
    reading.resolve();
    await Bun.sleep(60);
    expect(opened).toBe(false);
  });

  it('그날의 정리는 같은 때를 기다린다. 켜는 중이 아니면 기다리지 않는다', async () => {
    expect(await graphMayOpen()).toBe(true);
    begin({ quietMs: 20, nobodyMs: 40, latestMs: 5_000 });
    setGraphStart(start);
    expect(await graphMayOpen()).toBe(true);
    expect(opened).toBe(true);
  });
});
