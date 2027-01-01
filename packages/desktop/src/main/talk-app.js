/**
 * talk-app.js — 그 대화가 도는 터미널 앱을 찾는다. 모르면 null 이고, 틀린 앱을 주느니 모른다고 한다.
 *
 * 그 대화를 연 claude 프로세스에서 부모를 따라 올라가 첫 .app 을 본다. 번호는 서버가 안다(GET /api/this-computer/pid).
 * 서버가 모르면(옛 Claude Code, 옛 서버) 작업 폴더의 이름이 같은 claude 프로세스로 찾는다.
 *   - 같은 이름의 폴더에서 여럿이 돌면 모두 같은 앱일 때만 그 앱을 준다. 갈리거나 하나라도 모르면 null.
 *   - 부모가 끊겼으면(tmux, 앱이 다시 켜진 iTerm) null.
 *   - 터미널을 따로 도는 도우미 앱에 맡기는 앱이 있다(Orca). 응용 프로그램 폴더 밖의 앱이면 식별자가 같은 본 앱을 찾는다.
 * 프로세스의 환경 변수와 인자는 읽지 않는다 — 비밀값이 있을 수 있다. ps 의 comm 과 lsof 의 작업 폴더만 본다.
 *
 * 의존성: run 을 받는다(main.js 가 execFile 을 준다). 호출 흐름: 화면 lib/talk-app → preload talkApp → main.js → findTalkApp
 */
import path from 'node:path';

const PS = '/bin/ps';
const LSOF = '/usr/sbin/lsof';
const PLUTIL = '/usr/bin/plutil';
const PARENTS_MAX = 30;

/** 프로그램 경로에서 가장 바깥 .app. */
const appOf = (program) => /^(\/.*?\.app)\//.exec(program)?.[1] ?? null;

function readProcesses(text) {
  const all = new Map();
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (m) all.set(Number(m[1]), { parent: Number(m[2]), program: m[3] });
  }
  return all;
}

/** lsof -Fpn: p<번호> 줄 뒤에 n<경로> 줄이 온다. */
function readFolders(text) {
  const folders = [];
  let pid = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid !== null) folders.push({ pid, folder: line.slice(1) });
  }
  return folders;
}

/** 그 프로세스를 띄운 가장 가까운 앱. */
function appAbove(processes, from) {
  let pid = from;
  for (let i = 0; i < PARENTS_MAX && processes.has(pid); i++) {
    const { program, parent } = processes.get(pid);
    const app = appOf(program);
    if (app !== null) return app;
    pid = parent;
  }
  return null;
}

/** 작업 폴더의 이름이 같은 claude 프로세스들. */
async function inFolder(processes, folder, run) {
  const talks = [...processes].filter(([, p]) => path.basename(p.program) === 'claude').map(([pid]) => pid);
  if (talks.length === 0) return [];
  return readFolders(await run(LSOF, ['-a', '-d', 'cwd', '-p', talks.join(','), '-Fpn'])).filter((t) => path.basename(t.folder) === folder).map((t) => t.pid);
}

/**
 * @param {{ id?: unknown, folder?: unknown } | null} talk 대화 번호와 그 대화를 연 폴더의 이름(경로 아님). 화면이 준 값이라 여기서 검사한다
 * @param {{ run: (program: string, args: string[]) => Promise<string>, pidOf: (id: string) => Promise<number | null>, home: string }} deps run 은 실패해도 그때까지의 출력을 준다
 * @returns {Promise<{ name: string, path: string } | null>}
 */
export async function findTalkApp(talk, { run, pidOf, home }) {
  const id = typeof talk?.id === 'string' && talk.id !== '' ? talk.id : null;
  const folder = typeof talk?.folder === 'string' && talk.folder !== '' && !talk.folder.includes('/') ? talk.folder : null;
  if (id === null && folder === null) return null;
  const pid = id === null ? null : await pidOf(id);
  if (pid === null && folder === null) return null;
  const processes = readProcesses(await run(PS, ['-axo', 'pid=,ppid=,comm=']));
  const pids = pid === null ? await inFolder(processes, folder, run) : [pid];
  const apps = new Set(pids.map((p) => appAbove(processes, p)));
  if (apps.size !== 1) return null;
  let [found] = apps;
  if (found === null) return null;

  const installed = (app) => ['/Applications/', '/System/Applications/', `${home}/Applications/`].some((dir) => app.startsWith(dir));
  if (!installed(found)) {
    const idOf = async (app) => (await run(PLUTIL, ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', `${app}/Contents/Info.plist`])).trim();
    const id = await idOf(found);
    const running = [...new Set([...processes.values()].map((p) => appOf(p.program)).filter((app) => app !== null && installed(app)))];
    const ids = id === '' ? [] : await Promise.all(running.map(idOf));
    found = running.find((_, i) => ids[i] === id) ?? null;
  }
  return found && { name: path.basename(found, '.app'), path: found };
}
