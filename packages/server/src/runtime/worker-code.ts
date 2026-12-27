/**
 * runtime/worker-code.ts — Worker 진입 파일과 그것이 부르는 모듈을 묶어 메모리에 두고, 그 코드로 Worker 를 띄운다.
 *
 * 왜 있나: Worker 는 뜰 때마다 모듈 100여 개를 파일에서 새로 연다. 있는 파일도 열기가 가끔 거부되는 기계에서는(macOS EPERM)
 *   그중 하나만 거부돼도 Worker 가 뜨지 못한다. 여기서는 파일마다 다시 읽어 한 번 묶고, 그 뒤로는 파일을 열지 않는다.
 *   Worker 안에서 다시 읽는 preload 플러그인은 쓰지 못한다 — onLoad 로 준 모듈의 export 를 Worker 가 찾지 못한다(Bun 1.4.4 실측).
 * 묶은 코드는 처음 읽은 것이 남는다 — 서버가 떠 있는 동안 코드가 바뀌어도, 다시 띄운 Worker 는 메인 스레드와 같은 옛 코드다.
 * 컴파일된 단일 실행 파일에서는 쓰지 않는다 — 코드가 실행 파일 안에 있어 열 파일이 없다.
 */
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** 파일 하나·경로 하나를 다시 읽는 횟수와 간격. */
const FILE_TRIES = 20;
const FILE_WAIT_MS = 10;
/** 묶기 전체를 다시 하는 횟수와 간격 — 폴더 읽기 거부는 파일마다 다시 할 수 없다. */
const BUNDLE_TRIES = 10;
const BUNDLE_WAIT_MS = 100;

/** 파일 읽기와 경로 찾기 — 테스트가 거부를 흉내 낼 때 바꾼다. */
export interface WorkerCodeIo {
  read(path: string): Promise<string>;
  resolve(specifier: string, fromDir: string): string;
}
const realIo: WorkerCodeIo = { read: (path) => readFile(path, 'utf8'), resolve: (specifier, fromDir) => Bun.resolveSync(specifier, fromDir) };

/** 정한 횟수까지 다시 한다. 마지막 실패는 그대로 던진다. */
async function retry<T>(tries: number, waitMs: number, run: () => T | Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await run();
    } catch (err) {
      if (n >= tries) throw err;
      await Bun.sleep(waitMs);
    }
  }
}

/** Bun.build 의 실패는 까닭이 errors 안에 있다. */
function reasonOf(err: unknown): string {
  const inner = err instanceof AggregateError ? err.errors[0] : err;
  return inner instanceof Error || (inner && typeof inner === 'object' && 'message' in inner) ? String((inner as Error).message) : String(inner);
}

/** 진입 파일을 모듈까지 한 덩어리로 묶는다. */
export async function bundleWorker(entry: string, io: WorkerCodeIo = realIo): Promise<string> {
  const build = async (): Promise<string> => {
    const out = await Bun.build({
      entrypoints: [entry],
      target: 'bun',
      plugins: [{
        name: 'retry-read',
        setup(b) {
          b.onResolve({ filter: /.*/ }, async ({ path, importer }) => {
            if (!importer) return undefined; // 진입 파일
            const found = await retry(FILE_TRIES, FILE_WAIT_MS, () => io.resolve(path, dirname(importer)));
            return isAbsolute(found) ? { path: found } : undefined; // bun:sqlite·node:fs 같은 내장 모듈은 그대로 둔다
          });
          b.onLoad({ filter: /\.(ts|js|json)$/ }, async ({ path }) => {
            const text = await retry(FILE_TRIES, FILE_WAIT_MS, () => io.read(path));
            const loader = path.endsWith('.ts') ? 'ts' : path.endsWith('.json') ? 'json' : 'js';
            // 묶으면 파일 위치가 사라진다 — 제 폴더를 쓰는 모듈(migrator 등)에 원래 폴더를 적어 준다.
            return { contents: text.replace(/\bimport\.meta\.dir\b/g, () => JSON.stringify(dirname(path))), loader };
          });
        },
      }],
    });
    return out.outputs[0].text();
  };
  try {
    return await retry(BUNDLE_TRIES, BUNDLE_WAIT_MS, build);
  } catch (err) {
    throw new Error(`cannot load worker code: ${reasonOf(err)}`);
  }
}

/**
 * runtime/ 안의 Worker 파일을 띄울 주소. 컴파일된 단일 실행 파일은 컴파일 루트 기준 문자열 경로로만 찾는다
 * (docs-health/worker-runner.ts workerSpec 과 같은 이유).
 */
export const runtimeWorkerSpec = async (file: string): Promise<string> =>
  import.meta.dir.startsWith('/$bunfs') ? `./runtime/${file}` : workerCodeUrl(join(import.meta.dir, file));

const urls = new Map<string, Promise<string>>();

/**
 * 진입 파일을 묶은 코드의 주소(new Worker 에 준다). 한 번 묶으면 다시 읽지 않는다.
 * 묶지 못하면 이번만 진입 파일의 주소를 준다 — Worker 가 모듈을 직접 연다. 실패는 남기지 않아 다음에 다시 묶는다.
 */
export function workerCodeUrl(entry: string): Promise<string> {
  let url = urls.get(entry);
  if (!url) {
    url = bundleWorker(entry).then(
      (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' })),
      (err: Error) => {
        urls.delete(entry);
        console.warn(`[Server] ${err.message} — loading ${entry} from its files`);
        return pathToFileURL(entry).href;
      },
    );
    urls.set(entry, url);
  }
  return url;
}
