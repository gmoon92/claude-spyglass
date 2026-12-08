/**
 * 환경 체크 — Bun 버전.
 *
 * 변경 이유: Bun 최소 버전 정책 변경 시. settings.json·훅 판정은 상태 판정 하나(status/evaluate.ts, checks/status.ts)로 옮겼다(B7).
 */

import { execSync } from 'child_process';
import type { CheckResult } from '../output';
import { t } from '../../i18n';

/**
 * 1. Bun 버전 확인 (≥ 1.0)
 */
export function checkBunVersion(): CheckResult {
  try {
    const output = execSync('bun --version', { encoding: 'utf-8' }).trim();
    const version = output.replace(/^v/, '');
    const [major] = version.split('.');

    if (parseInt(major, 10) >= 1) {
      return {
        status: 'ok',
        message: t('checks.environment.bun.ok', { version }),
      };
    }

    return {
      status: 'fail',
      message: t('checks.environment.bun.fail', { version }),
      hint: t('checks.environment.bun.hint-upgrade'),
    };
  } catch {
    return {
      status: 'fail',
      message: t('checks.environment.bun.fail-not-installed'),
      hint: t('checks.environment.bun.hint-install'),
    };
  }
}
