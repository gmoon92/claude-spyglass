/**
 * files.js — 대화가 남긴 파일(K24)을 맥에서 쓰는 일: 그림, 미리 보기, 열기, Finder 에서 보기, 끌어다 놓기.
 *
 * 경로는 화면이 준다. 누르면 실행되는 파일은 열지 않고 Finder 에서 보인다 — Claude 가 만든 것을 읽어 보기 전에 돌리지 않게 한다.
 * 파일은 누르거나 끈 그때만 만진다. 그림은 확장자로만 찾아 파일을 열지 않는다(데스크탑 같은 폴더는 열면 맥이 허락을 묻는다).
 *
 * 의존성: electron 것과 stat 을 받는다. 호출 흐름: 화면 lib/mac-files → preload files → main.js → 여기
 */
import path from 'node:path';

const PATH_MAX = 4096;
const RUNS = new Set(['.app', '.command', '.tool', '.terminal', '.workflow', '.action', '.scpt', '.scptd', '.applescript', '.pkg', '.mpkg', '.jar', '.inetloc', '.fileloc']);

/** 화면이 보낸 값에서 온전한 경로만 받는다. */
const pathOf = (raw) => (typeof raw === 'string' && raw.length <= PATH_MAX && path.isAbsolute(raw) && !raw.includes('\0') ? path.normalize(raw) : null);

/**
 * @param {{
 *   openPath: (file: string) => Promise<string>, showInFolder: (file: string) => void,
 *   home: string, iconOf: (name: string) => Promise<import('electron').NativeImage>, stat: (file: string) => Promise<import('node:fs').Stats>,
 * }} deps iconOf 는 있지 않은 파일의 이름을 받는다
 */
export function createFiles({ openPath, showInFolder, iconOf, stat, home }) {
  const guarded = ['Desktop', 'Documents', 'Downloads', 'Library/Mobile Documents'].map((dir) => `${path.join(home, dir)}/`.toLowerCase());
  /** 확장자마다 하나. */
  const icons = new Map();
  /** 끌기는 기다릴 수 없어, 줄을 그릴 때 받아 둔 그림을 쓴다. */
  const ready = new Map();

  function iconFor(file) {
    const ext = path.extname(file).toLowerCase();
    if (!icons.has(ext)) {
      icons.set(ext, iconOf(`/spyglass-icon${ext}`).then((icon) => {
        if (icon.isEmpty()) return null;
        ready.set(ext, icon);
        return icon;
      }).catch(() => { icons.delete(ext); return null; }));
    }
    return icons.get(ext);
  }

  const runs = async (file) => {
    if (RUNS.has(path.extname(file).toLowerCase())) return true;
    const found = await stat(file);
    return found.isFile() && (found.mode & 0o111) !== 0;
  };

  return {
    async icon(raw) {
      const file = pathOf(raw);
      return file === null ? null : (await iconFor(file))?.toDataURL({ scaleFactor: 2 }) ?? null;
    },
    /** @returns {Promise<boolean>} 열었거나 Finder 에서 보였나 */
    async open(raw) {
      const file = pathOf(raw);
      if (file === null) return false;
      try {
        if (!(await runs(file))) return (await openPath(file)) === '';
        showInFolder(file);
        return true;
      } catch { return false; }
    },
    reveal(raw) {
      const file = pathOf(raw);
      if (file !== null) showInFolder(file);
    },
    look(raw, win) {
      const file = pathOf(raw);
      if (file === null) return;
      // 이 폴더들 안을 미리 보면 맥이 허락을 묻는다. Finder 는 묻지 않는다.
      if (guarded.some((dir) => file.toLowerCase().startsWith(dir))) showInFolder(file);
      else win?.previewFile(file);
    },
    drag(raw, sender) {
      const file = pathOf(raw);
      const icon = file === null ? undefined : ready.get(path.extname(file).toLowerCase());
      if (icon) sender.startDrag({ file, icon });
    },
  };
}
