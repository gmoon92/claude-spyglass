/**
 * 서버 체크 — 설정 포트를 누가 쓰고 있는가.
 *
 * 변경 이유: 서버 포트·바인딩 정책 변경 시.
 *
 * 판정(설정 PORT·HOST 기준 — runtime/config, 서버가 실제로 쓰는 값):
 *   - 비어 있음            → ok  (서버 꺼짐 — 띄우면 이 포트를 쓴다)
 *   - spyglass 가 쓰는 중   → ok  (GET /health 의 service:'spyglass', 옛 서버는 status·timestamp 형태)
 *   - 다른 프로그램이 쓰는 중 → warn
 *   포트만 보면 spyglass 가 떠 있을 때 늘 "사용 중" 이 되므로 /health 로 주인을 확인한다.
 */

import type { CheckResult } from '../output';
import { t } from '../../i18n';
import { HOST, PORT } from '../../runtime/config';

/** /health 응답 대기 — doctor 를 붙잡지 않게 짧게. */
const HEALTH_TIMEOUT_MS = 1000;

/** 점검 대상 — 서버가 실제로 쓰는 설정 값. */
export function serverPortTarget(): { port: number; host: string } {
  return { port: PORT, host: HOST };
}

/**
 * 7. 서버 포트 확인
 * @param target 테스트가 임시 포트를 주입한다. 기본은 serverPortTarget().
 */
export async function checkServerPort(target = serverPortTarget()): Promise<CheckResult> {
  const { port, host } = target;
  if (isFree(port, host)) {
    return { status: 'ok', message: t('checks.server.port.ok', { port }) };
  }
  if (await isSpyglass(port, host)) {
    return { status: 'ok', message: t('checks.server.port.running', { port }) };
  }
  return {
    status: 'warn',
    message: t('checks.server.port.warn', { port }),
    hint: t('checks.server.port.hint', { port }),
  };
}

/** 잠깐 열어 보고 바로 닫는다. 열 수 없으면 누군가 쓰는 중. */
function isFree(port: number, hostname: string): boolean {
  try {
    const probe = Bun.serve({ port, hostname, fetch: () => new Response('') });
    probe.stop(true);
    return true;
  } catch {
    return false;
  }
}

async function isSpyglass(port: number, host: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(`http://${host}:${port}/health`, { signal: controller.signal });
    if (!res.ok) return false;
    const body = (await res.json()) as { service?: unknown; status?: unknown; timestamp?: unknown };
    return body.service === 'spyglass' || (body.status === 'ok' && typeof body.timestamp === 'number');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
