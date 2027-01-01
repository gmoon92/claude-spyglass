/**
 * lib/mac-files.ts — 파일의 줄을 맥의 파일처럼 쓰게 한다. 데스크톱 앱에만 있다.
 *
 * 끌면 그 파일이 가고, 스페이스는 맥의 미리 보기, 두 번 누르면 늘 쓰는 앱으로 열린다. 브라우저에서는 아무것도 붙이지 않는다.
 * 오른쪽 누름의 [Finder 에서 보기]는 앱이 data-file-path 를 읽어 띄운다(데스크톱 context-menu.js).
 *
 * 호출 흐름: 파일의 줄 → 여기 → electronAPI.files → 데스크톱 files.js
 */
import { useEffect, useState, type DragEvent, type KeyboardEvent } from 'react';

interface FilesBridge {
  icon: (file: string) => Promise<string | null>;
  open: (file: string) => Promise<boolean>;
  look: (file: string) => void;
  drag: (file: string) => void;
}

const bridge = (): FilesBridge | undefined => (window as unknown as { electronAPI?: { files?: FilesBridge } }).electronAPI?.files;
export const hasMacFiles = (): boolean => bridge() !== undefined;

const extOf = (path: string): string => /[^/.](\.[^/.]+)$/.exec(path)?.[1].toLowerCase() ?? '';
/** 그림은 종류마다 하나다. */
const icons = new Map<string, string>();

async function readIcon(path: string): Promise<string | null> {
  const found = await bridge()?.icon(path).catch(() => null);
  if (found) icons.set(extOf(path), found);
  return found ?? null;
}

/** 맥이 그 종류의 파일에 쓰는 그림. 아직이거나 모르면 null. */
export function useFileIcon(path: string): string | null {
  const ext = extOf(path);
  const [icon, setIcon] = useState(() => icons.get(ext) ?? null);
  useEffect(() => {
    let current = true;
    setIcon(icons.get(ext) ?? null);
    if (!icons.has(ext)) void readIcon(path).then((found) => { if (current) setIcon(found); });
    return () => { current = false; };
  }, [ext, path]);
  return icon;
}

export interface MacFileProps {
  draggable?: true;
  'data-file-path'?: string;
  onPointerEnter?: () => void;
  onDragStart?: (e: DragEvent) => void;
  onDoubleClick?: () => void;
  onKeyDown?: (e: KeyboardEvent) => void;
}

/** 단추에 그대로 펼쳐 넣는다. onOpened 를 주면 두 번 눌러 열고, 열었는지를 알린다. */
export function macFileProps(path: string, onOpened?: (opened: boolean) => void): MacFileProps {
  const mac = bridge();
  if (!mac) return {};
  return {
    draggable: true,
    'data-file-path': path,
    // 앱은 끄는 손에 붙일 그림을 미리 받아 두어야 한다.
    onPointerEnter: () => { if (!icons.has(extOf(path))) void readIcon(path); },
    onDragStart: (e) => { e.preventDefault(); mac.drag(path); },
    ...(onOpened ? { onDoubleClick: () => { mac.open(path).then(onOpened, () => onOpened(false)); } } : {}),
    onKeyDown: (e) => {
      if (e.key !== ' ') return;
      e.preventDefault();
      if (!e.repeat) mac.look(path);
    },
  };
}
