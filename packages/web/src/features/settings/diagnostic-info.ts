/**
 * features/settings/diagnostic-info.ts — "진단 정보" 묶음 (순수 함수)
 *
 * 책임: 평소 화면에서 뺀 기술 정보(버전·포트·PID·경로·훅 이벤트·셸 마커·스키마·그래프 회로·CAS·로그)를
 *   섹션 목록 하나로 모은다. 같은 목록을 "진단 정보 펼치기" 화면과 "진단 정보 복사" 텍스트가 함께 쓴다
 *   (보이는 것과 복사되는 것이 어긋나지 않게).
 *
 * 라벨은 번역하지 않는다 — 이슈에 붙여 넣어 개발자가 읽는 정보라 어느 언어 화면에서 복사해도 같아야 한다.
 * 받은 데이터가 없는 섹션은 빠진다(조회 실패한 API 가 있어도 나머지는 복사된다).
 *
 * 개인 경로: 이슈에 그대로 붙여 넣으므로 홈 폴더(사용자 이름이 들어 있다)는 `~` 로 바꾼다(settings.md #23).
 *   브라우저는 홈 위치를 모르므로 받은 경로로 안다 — settings.json(`<홈>/.claude/settings.json`, 서버가 HOME 으로 정한다)
 *   또는 셸 설정 파일(`<홈>/.zshrc` 등 홈 바로 아래). 둘 다 없으면 바꾸지 않는다. 펼침 화면과 복사 텍스트가 같다.
 *
 * @module features/settings/diagnostic-info
 */
import { formatBytes, formatUptime } from '../../lib/settings-format';
import { findStatusItem, type StatusPayload } from '../../lib/status-api';
import type { DiagData, LadybugStatus, LogsData, ProxyStatus, SqliteInfo } from './types';

export interface DiagnosticSources {
  status: StatusPayload | null;
  diag: DiagData | null;
  sqlite: SqliteInfo | null;
  ladybug: LadybugStatus | null;
  proxy: ProxyStatus | null;
  logs: LogsData | null;
}

export interface DiagnosticSection {
  title: string;
  rows: Array<[label: string, value: string]>;
}

const yesNo = (v: boolean) => (v ? 'yes' : 'no');
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : '—');
const list = (xs: readonly string[] | undefined) => (xs && xs.length > 0 ? xs.join(', ') : '—');

/** 받은 경로에서 홈 폴더를 안다. 모르면 null. */
export function homeDirOf(src: Pick<DiagnosticSources, 'diag' | 'proxy'>): string | null {
  const settings = src.diag?.hooks.path.match(/^(\/.+)\/\.claude\/settings\.json$/);
  if (settings) return settings[1];
  const profile = src.proxy?.profilePath.match(/^(\/.+)\/\.(?:zshrc|zprofile|bashrc|bash_profile|profile)$/);
  return profile ? profile[1] : null;
}

/**
 * 글 안의 홈 경로를 `~` 로. 경로 앞머리일 때만(앞이 글 처음·공백·따옴표·괄호·=, 뒤가 / 나 끝·공백·따옴표·괄호) —
 * `/Users/alexander` 처럼 이름이 홈으로 시작할 뿐인 다른 폴더는 그대로 둔다.
 */
export function tildeHome(text: string, home: string | null): string {
  if (!home) return text;
  const escaped = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(^|[\\s"'(=])${escaped}(?=[/\\s"')]|$)`, 'g'), '$1~');
}

export function buildDiagnosticSections(src: DiagnosticSources): DiagnosticSection[] {
  const home = homeDirOf(src);
  return collectSections(src).map((s) => ({ ...s, rows: s.rows.map(([k, v]): [string, string] => [k, tildeHome(v, home)]) }));
}

function collectSections(src: DiagnosticSources): DiagnosticSection[] {
  const out: DiagnosticSection[] = [];
  const { status, diag, sqlite, ladybug, proxy, logs } = src;

  if (status) {
    // 설정 파일에 적혀 있지만 쓰이지 않는 키(지운 키·오타) — 판정은 정상이라 detail 에만 있어 따로 한 줄로 드러낸다.
    const ignored = findStatusItem(status, 'config')?.detail.ignoredKeys;
    out.push({
      title: 'Status',
      rows: [
        ['overall', status.overall],
        ['checkedAt', iso(status.checkedAt)],
        ...status.items.map((it): [string, string] => [
          it.id,
          `${it.level} (${it.reason}) ${JSON.stringify(it.detail)}`,
        ]),
        ...(Array.isArray(ignored) && ignored.length > 0 ? [['config ignored keys', ignored.map(String).join(', ')] as [string, string]] : []),
      ],
    });
  }

  if (diag) {
    const v = diag.versions;
    const running = status?.items.find((it) => it.id === 'version')?.detail as { runningVersion?: string } | undefined;
    const ver = (x: { available: boolean; version: string | null; raw: string | null }) =>
      x.available ? x.version || x.raw || '?' : 'missing';
    out.push({
      title: 'Versions',
      rows: [
        ['spyglass', running?.runningVersion ?? '—'],
        ['Bun', ver(v.bun)],
        ['Claude Code', ver(v.claude)],
        ['Git', ver(v.git)],
        ['curl', ver(v.curl)],
        ['jq', ver(v.jq)],
      ],
    });
    const s = diag.server;
    out.push({
      title: 'Server',
      rows: [
        ['port', String(s.port)],
        ['pid', String(s.pid)],
        ['uptime', formatUptime(s.uptimeSec)],
        ['home', s.spyglassHome],
        ['cwd', s.cwd],
        ['logsDir', s.logsDir],
      ],
    });
    const h = diag.hooks;
    out.push({
      title: 'Hooks',
      rows: [
        ['settings.json', h.path],
        ['exists / parsed', `${yesNo(h.exists)} / ${yesNo(h.parsed)}`],
        ['SPYGLASS_DIR', h.spyglassDir ?? '—'],
        ['registered', `${h.totalRegistered ?? h.registeredCount} (profile ${h.profileEventCount ?? h.expectedCount})`],
        ['missing events', list(h.missingProfileEvents)],
        ['hook script', h.hookFiles ? `${h.hookFiles.script} (${h.hookFiles.source})` : '—'],
        ['missing files', list(h.hookFiles?.missing)],
      ],
    });
  }

  if (proxy) {
    out.push({
      title: 'Proxy',
      rows: [
        ['shell', proxy.shell],
        ['profile', proxy.profilePath],
        ['installed / corrupted', `${yesNo(proxy.installed)} / ${yesNo(proxy.corrupted)}`],
        ['markers open / close', `${yesNo(proxy.hasMarkerOpen)} / ${yesNo(proxy.hasMarkerClose)}`],
      ],
    });
  }

  if (sqlite || diag) {
    const rows: Array<[string, string]> = [];
    if (sqlite) {
      rows.push(['db', `${sqlite.dbPath} (${formatBytes(sqlite.dbSizeBytes)})`]);
      const m = sqlite.migration;
      rows.push(['schema', m.version != null ? `v${m.version} ${m.filename ?? ''}`.trim() : '—']);
      if (sqlite.cas && sqlite.cas.casRowCount > 0) {
        const c = sqlite.cas;
        rows.push(['cas', `${c.savedPct.toFixed(1)}% saved · ${formatBytes(c.logicalBytes)} → ${formatBytes(c.uniqueBytes)} · ${c.artifactCount}/${c.chunkRefCount} chunks`]);
      }
    }
    if (diag) rows.push(['retention', `${diag.retention.days}d`]);
    out.push({ title: 'Storage', rows });
  }

  if ((diag || ladybug) && diag?.graph.client?.state !== 'off') {
    const rows: Array<[string, string]> = [];
    if (ladybug) {
      rows.push(['engine', ladybug.installed ? `Ladybug ${ladybug.version ?? ''} (${ladybug.method})`.trim() : `missing${ladybug.error ? ` — ${ladybug.error}` : ''}`]);
    }
    if (diag) {
      const g = diag.graph;
      rows.push(['circuit', `${g.circuit.state} · failures ${g.circuit.consecutiveFailures} · fallback ${g.circuit.fallbackRate}`]);
      rows.push(['sync', `${g.sync.running ? 'running' : 'stopped'} · cursor ${g.sync.cursor ?? '—'}`]);
      rows.push(['cache', `${g.cacheDir} (${formatBytes(g.cacheSizeBytes)})`]);
    }
    out.push({ title: 'Graph', rows });
  }

  if (logs) {
    out.push({
      title: 'Logs',
      rows: [
        ['dir', logs.dir],
        ...logs.files.map((f): [string, string] => [f.name, `${formatBytes(f.sizeBytes)} · ${iso(f.mtimeMs)}`]),
      ],
    });
  }
  return out;
}

/** 이슈에 붙여 넣을 평문. 첫 줄에 만든 시각과 브라우저 정보를 남긴다. */
export function formatDiagnosticText(sections: DiagnosticSection[], now: number, userAgent: string): string {
  const lines = ['# spyglass diagnostic info', `generated: ${new Date(now).toISOString()}`, `browser: ${userAgent}`];
  for (const s of sections) {
    lines.push('', `## ${s.title}`);
    for (const [k, v] of s.rows) lines.push(`${k}: ${v}`);
  }
  return lines.join('\n') + '\n';
}

/** `https://` 의 빗금은 경로가 아니다. 빈칸이 든 폴더 이름도 있어 따옴표·괄호·쌍점까지 지운다. */
const PATHS = /file:\/\/[^"\n()]*|(?:~|(?<![\w/.])(?<!:(?=\/\/)))\/(?=\S)[^"\n():]*/g;

/** 오류의 원문. 무엇이 들었는지 몰라 가리기를 켠 동안에는 통째로 가린다. */
const ERRORS = /("error":")(?:[^"\\]|\\.)+(?=")|^(missing — ).+/g;

/** 남에게 보내는 글. 경로에는 사람과 회사의 이름이 들어 있어 모두 지운다. hide 는 가리기를 켰을 때만 준다. */
export function shareText(src: DiagnosticSources, now: number, userAgent: string, hide?: (text: string) => string): string {
  const clean = (v: string): string => (hide ? v.replace(ERRORS, (x, quoted?: string, plain?: string) => (quoted ?? plain ?? '') + hide(x)) : v).replace(PATHS, '…');
  const own = (src.status?.diagnostics ?? []).map((d): [string, string] => [d.id, `${d.level} (${d.reason}) ${JSON.stringify(d.detail)}`]);
  const sections = [...buildDiagnosticSections(src), ...(own.length > 0 ? [{ title: 'Collector', rows: own }] : [])];
  return formatDiagnosticText(sections.map((s) => ({ ...s, rows: s.rows.map(([k, v]): [string, string] => [k, clean(v)]) })), now, userAgent);
}
