/**
 * worker-stop-churn.ts — worker-stop.test.ts 가 자식 프로세스로 돌리는 반복기(테스트 파일 아님).
 * 실행기를 만들고 Worker 가 아직 모듈을 불러오는 짧은 사이(3·5·8ms)에 stop 하기를 반복한다.
 * 예전 stop(terminate)은 이 사이에 Bun 1.3.12 를 segfault 로 죽였다(server.test 20회 중 5회).
 */
import { createWorkerRunner } from '../worker-runner';

for (const delay of [3, 5, 8]) {
  for (let i = 0; i < 25; i++) {
    const runner = createWorkerRunner(':memory:');
    if (!runner) throw new Error('worker unavailable');
    await Bun.sleep(delay);
    runner.stop();
    await Bun.sleep(15);
  }
}
console.log('churn-ok');
