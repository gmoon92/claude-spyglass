/**
 * scripts/smoke-release.ts 가 망가진 배포 파일을 실제로 막는지 본다.
 * 컴파일은 하지 않는다 — 실행 파일 자리에 지금 소스를 켜는 셸 스크립트를 두고, 한 곳씩 망가뜨린다.
 */
import { afterEach, beforeEach, expect, it, setDefaultTimeout } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

setDefaultTimeout(120_000); // 서버를 네 번까지 켠다

const ROOT = join(import.meta.dir, '../../../..');
const BUN = readFileSync(join(ROOT, '.bun-version'), 'utf8').trim();
const V = '9.9.9';
const SERVER = join(ROOT, 'packages/server/src/index.ts');
const APP = 'Claude Spyglass.app/Contents/Resources';
const BINS = [
  `release/spyglass-${V}-darwin-arm64/bin/spyglass`,
  `release/spyglass-${V}-darwin-x64/bin/spyglass`,
  `desktop/mac-arm64/${APP}/bin/spyglass-server`,
  `desktop/mac/${APP}/bin/spyglass-server`,
];

let dist: string;

function writeServer(bin: string, body: string, bunVersion = BUN): void {
  const path = join(dist, bin);
  mkdirSync(dirname(path), { recursive: true });
  // 켤 수 없는 구조는 파일에 든 버전 글자만 보므로 주석으로 넣어 둔다
  writeFileSync(path, `#!/bin/sh\n# Bun v${bunVersion}\n${body}\n`);
  chmodSync(path, 0o755);
}

const GRAPH_OFF = `--preload '${join(import.meta.dir, 'graph-off-preload.ts')}'`;

/** 배포본처럼 보이게 한다 — 소스로 켜면 Bun 이 켠 폴더의 설정 파일을 읽으므로 다른 폴더로 옮겨 켜고, 그래프는 끈다. */
const fromSource = (env = '', cd = `cd '${ROOT}'`, bunArgs = GRAPH_OFF): string =>
  `${cd}\nexport SPYGLASS_WEB_ROOT='${join(dist, 'web')}' SPYGLASS_MIGRATIONS_ROOT='${join(ROOT, 'packages/storage/migrations')}' ${env}\nexec '${process.execPath}' ${bunArgs} '${SERVER}' "$@"`;

function smoke(env: Record<string, string | undefined> = process.env): { code: number; out: string } {
  const r = Bun.spawnSync([process.execPath, join(ROOT, 'scripts/smoke-release.ts'), V, dist], { env, stderr: 'pipe' });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
}

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), 'spyglass-smoke-test-'));
  mkdirSync(join(dist, 'web'));
  writeFileSync(join(dist, 'web/index.html'), '<!doctype html><div id="root"></div>');
  for (const bin of BINS) writeServer(bin, fromSource());
  for (const mac of ['mac-arm64', 'mac']) for (const lang of ['ko', 'en', 'ja', 'zh_CN']) mkdirSync(join(dist, 'desktop', mac, APP, `${lang}.lproj`));
});
afterEach(() => rmSync(dist, { recursive: true, force: true }));

it('멀쩡하면 0 으로 끝난다', () => {
  const { code, out } = smoke();
  expect({ code, out }).toMatchObject({ code: 0 });
  expect(out).toContain('모두 통과');
});

it('그래프를 여는 서버가 있으면 1 로 끝난다', () => {
  for (const bin of BINS) writeServer(bin, fromSource('', undefined, ''));
  const { code, out } = smoke();
  expect(code).toBe(1);
  expect(out).toMatch(/서버 \w+: 관계 그래프를 열지 않음/);
});

it('켜지지 않는 서버가 하나라도 있으면 1 로 끝나고 어느 것인지 알린다', () => {
  for (const bin of BINS.slice(2)) writeServer(bin, 'echo "dyld: broken" >&2; exit 3');
  const { code, out } = smoke();
  expect(code).toBe(1);
  expect(out).toMatch(/앱 안의 서버 (arm64|x64): \/health/);
  expect(out).toContain('dyld: broken');
  expect(out).not.toMatch(/Homebrew 용 서버 \w+: /);
});

it('앱 버전이 다르면 1 로 끝난다', () => {
  for (const bin of BINS) writeServer(bin, fromSource('SPYGLASS_APP_VERSION=1.0.0'));
  const { code, out } = smoke();
  expect(code).toBe(1);
  expect(out).toMatch(/서버 \w+: \/health/);
});

it('켠 폴더의 설정 파일과 부품을 읽으면 1 로 끝난다', () => {
  for (const bin of BINS) writeServer(bin, fromSource('', ''));
  const { code, out } = smoke();
  expect(code).toBe(1);
  expect(out).toMatch(/서버 \w+: 켠 폴더의 파일을 읽지 않음/);
});

it('켤 수 없는 구조는 건너뛴다고 적되, 안에 든 Bun 이 다르면 1 로 끝난다', () => {
  for (const bin of BINS) writeServer(bin, fromSource(), '1.0.0');
  // Rosetta 가 없는 Mac 처럼 보이게 한다(리눅스에서는 다른 구조를 원래 못 켠다)
  const tools = join(dist, 'tools');
  mkdirSync(tools);
  writeFileSync(join(tools, 'arch'), '#!/bin/sh\nexit 1\n');
  chmodSync(join(tools, 'arch'), 0o755);
  const { code, out } = smoke({ ...process.env, PATH: `${tools}:${process.env.PATH}` });
  expect(code).toBe(1);
  expect(out).toContain('건너뜀');
  expect(out.match(/서버 \w+: Bun 버전 1\.0\.0/g)).toHaveLength(2);
});
