/**
 * worker-stop.test.ts — 문서 건강 Worker 를 띄운 직후 멈춰도 프로세스가 죽지 않는다.
 *
 * 왜: Bun 1.3.12 는 큰 import 묶음을 평가하는 중인 Worker 를 terminate 하면 segfault 로 프로세스째 죽는다
 *   (최소 재현: compute-worker 를 만들고 5ms 뒤 terminate × 60 → 5회 중 3회 충돌, 빈 Worker 는 0회).
 *   서버를 띄우자마자 내리는 server.test 가 20회 중 5회 이렇게 죽었다. stop 은 닫기 메시지를 보내
 *   Worker 가 초기화를 마친 뒤 스스로 끝나게 한다. 충돌은 테스트 프로세스를 죽이므로 자식 프로세스에서 돌린다.
 */
import { describe, it, expect } from 'bun:test';
import { join } from 'node:path';

describe('문서 건강 Worker 멈추기', () => {
  it('띄운 직후(모듈 불러오는 중) 멈추기를 반복해도 프로세스가 끝까지 산다', () => {
    const r = Bun.spawnSync(['bun', join(import.meta.dir, 'worker-stop-churn.ts')], { stdout: 'pipe', stderr: 'pipe' });
    const out = r.stdout.toString() + r.stderr.toString();
    expect(out).not.toContain('Segmentation fault');
    expect(r.exitCode).toBe(0);
    expect(out).toContain('churn-ok');
  }, 60_000);
});
