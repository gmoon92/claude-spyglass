/**
 * cli/config.ts — `spyglass config` 명령. 지금 적용되는 설정값과 그 출처를 보여 준다.
 *
 * 책임:
 *   - application.yml 이 없으면 처음 한 번 만든다(ensureConfigFile — 있으면 건드리지 않음). 사용자가 이 명령으로
 *     파일 위치를 확인하고 바로 열어 고칠 수 있게 하기 위함.
 *   - 모든 설정의 실제 적용값·출처(env/file/default/unset)·기본값을 표로 찍는다. `--json` 이면 같은 내용을 JSON 으로.
 *   - 표 만들기(renderConfigTable)는 순수 함수 — 테스트 대상. 값 해석은 하지 않는다(types describeSettings 가 한다).
 *
 * 의존성: @spyglass/types(configFilePath·ensureConfigFile·describeSettings).
 *
 * 호출 흐름:
 *   daemon.ts dispatchDaemonCommand('config', rest)
 *     → configCommand(rest)
 *         → ensureConfigFile() → describeSettings()
 *         → --json ? JSON.stringify : renderConfigTable()
 */

import { describeSettings, ensureConfigFile, type SettingDescription } from '@spyglass/types';

/** `--json` 출력 모양. */
export interface ConfigReport {
  /** application.yml 경로. */
  file: string;
  /** 이번 실행에서 파일을 새로 만들었으면 true. */
  created: boolean;
  settings: SettingDescription[];
}

/** 출처 표기 — env 면 읽은 환경변수 이름, file 이면 파일 이름까지 붙인다. */
function sourceLabel(d: SettingDescription): string {
  if (d.source === 'env') return `env (${d.origin})`;
  if (d.source === 'file') return d.origin?.endsWith('.properties') ? 'file (spyglass.properties)' : 'file';
  return d.source;
}

/** 열 너비를 맞춘 표. 첫 줄에 yml 경로를 적는다. */
export function renderConfigTable(report: ConfigReport): string {
  const header = ['KEY', 'VALUE', 'SOURCE', 'DEFAULT'];
  const rows = report.settings.map((d) => [d.path, d.value ?? '-', sourceLabel(d), d.default ?? '-']);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cells: string[]) => cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i]))).join('  ');

  const out = [
    `config file: ${report.file}${report.created ? ' (created)' : ''}`,
    'priority: env > application.yml > default',
    '',
    line(header),
    line(widths.map((w) => '-'.repeat(w))),
    ...rows.map(line),
  ];
  return out.join('\n');
}

/** 설정 보고서 — 파일을 (없으면) 만든 뒤 적용값을 모은다. */
export function buildConfigReport(): ConfigReport {
  const ensured = ensureConfigFile();
  return { file: ensured.path, created: ensured.created, settings: describeSettings() };
}

/** `spyglass config [--json]` 진입점. */
export function configCommand(args: string[]): void {
  const report = buildConfigReport();
  console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : renderConfigTable(report));
}
