/**
 * Vite가 Node에서 호출하는 spyglassBaseUrl이 임시 홈의 YAML을 실제로 적용하는지 검증한다.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { spyglassBaseUrl } from '../../../../types/src/settings';

test('Node에서 HOME과 SPYGLASS_HOME에 있는 YAML을 읽는다', () => {
  const home = mkdtempSync(join(tmpdir(), 'vite home '));
  try {
    for (const key of ['SPYGLASS_PATHS_HOME', 'SPYGLASS_HOME', 'SPYGLASS_HOST', 'SPYGLASS_SERVER_HOST', 'SPYGLASS_PORT', 'SPYGLASS_SERVER_PORT']) {
      vi.stubEnv(key, undefined);
    }
    vi.stubEnv('HOME', home);
    const custom = join(home, 'custom data');
    for (const [root, port] of [[join(home, '.spyglass'), 41321], [custom, 41322]] as const) {
      mkdirSync(join(root, 'config'), { recursive: true });
      writeFileSync(join(root, 'config', 'application.yml'), `spyglass: {server: {host: localhost, port: ${port}}}`);
    }
    expect(spyglassBaseUrl()).toBe('http://localhost:41321');
    vi.stubEnv('SPYGLASS_HOME', custom);
    expect(spyglassBaseUrl()).toBe('http://localhost:41322');
  } finally {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});
