/**
 * context-menu.js — 오른쪽 누르기 메뉴의 항목을 고른다(순수 — 문구와 복사는 인자로 받는다).
 *
 * 고른 글은 복사, 입력 칸은 오려두기·복사·붙여넣기·전체 선택, 화면이 번호·경로를 붙인 줄([data-copy-id]·[data-copy-path])은
 * 그 값을 복사한다. 파일의 줄([data-file-path])은 Finder 에서도 보인다. 이름 가리기가 켜져 있으면 화면이 그 값을 붙이지 않는다.
 *
 * 호출 흐름: preload contextmenu → 'app:copy-target' → main.js(readCopyTarget) → 'context-menu' → contextMenuItems → popup
 */

/** @typedef {{ id: string | null, path: string | null, file?: string | null }} CopyTarget */

const text = (v) => (typeof v === 'string' && v !== '' ? v : null);

/** 화면이 보낸 값에서 글자만 받는다. @returns {CopyTarget} */
export function readCopyTarget(raw) {
  return { id: text(raw?.id), path: text(raw?.path), file: text(raw?.file) };
}

/**
 * @param {Pick<import('electron').ContextMenuParams, 'isEditable' | 'selectionText' | 'editFlags'>} params
 * @param {CopyTarget | null} target 누른 자리에서 가장 가까운 번호·경로
 * @param {Record<string, any>} m desktop-text menu
 * @param {(text: string) => void} copyText
 * @param {(file: string) => void} reveal
 * @returns {import('electron').MenuItemConstructorOptions[]} 보여 줄 것이 없으면 빈 목록
 */
export function contextMenuItems({ isEditable, selectionText, editFlags }, target, m, copyText, reveal) {
  const edit = [];
  if (isEditable) {
    edit.push(
      { role: 'cut', label: m.cut, enabled: editFlags.canCut },
      { role: 'copy', label: m.copy, enabled: editFlags.canCopy },
      { role: 'paste', label: m.paste, enabled: editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', label: m.selectAll, enabled: editFlags.canSelectAll },
    );
  } else if (selectionText.trim() !== '') {
    edit.push({ role: 'copy', label: m.copy });
  }

  const values = [];
  if (target?.file) values.push({ label: m.showInFinder, click: () => reveal(target.file) });
  if (target?.id) values.push({ label: m.copyId, click: () => copyText(target.id) });
  if (target?.path) values.push({ label: m.copyPath, click: () => copyText(target.path) });

  return edit.length > 0 && values.length > 0 ? [...edit, { type: 'separator' }, ...values] : [...edit, ...values];
}
