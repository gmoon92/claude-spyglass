/**
 * preload.cjs — Renderer 격리 통신 통로 (security bridge).
 *
 * @description
 *   contextIsolation:true + sandbox:true + nodeIntegration:false 환경에서 메인 프로세스 ↔ 렌더러 사이의
 *   안전한 통신 통로를 정의한다.
 *
 *   왜 .cjs 인가: sandbox preload 는 ESM 없이 일반 스크립트로 돌아 `import` 를 쓸 수 없다(쓸 수 있는 것은
 *   Electron 이 넣어 주는 require('electron') 뿐). 패키지가 "type": "module" 이라 .js 는 ESM 으로 읽히므로 .cjs 로 둔다.
 *
 * 노출 API (`window.electronAPI`) — 상태 모양은 계약 packages/types/src/update.ts UpdateInfo(+ 옛 화면용 available·installing):
 *   - update.getState()     → Promise<UpdateInfo>  지금 업데이트 상태(앱 안이면 서버 /api/version 의 update 보다 우선)
 *   - update.onState(cb)    → 해제 함수.  상태가 바뀔 때마다 cb(state)
 *   - update.apply()        → Promise<boolean>  [지금 업데이트]. onOpenDialog 를 등록한 화면은 이미 확인을 받았으므로
 *                             앱이 다시 묻지 않고 설치 → 다시 시작한다. 등록하지 않은 옛 화면이면 앱이 macOS 확인 창으로 한 번 묻는다.
 *   - update.onOpenDialog(cb) → 해제 함수.  앱의 알림·메뉴가 확인 창을 열라고 할 때 cb().
 *                             등록하면 앱은 확인 창을 이 화면에 맡긴다(등록이 없으면 macOS 확인 창).
 *   화면(packages/web)은 이 객체가 있으면 데스크톱 안에서 도는 것으로 보고 [지금 업데이트] 를 이 경로로 보낸다.
 *   - loginItem.getState()   → Promise<{ supported, enabled } | null>  로그인 시 시작(macOS 로그인 항목) 지금 값
 *   - loginItem.set(enabled) → Promise<{ supported, enabled } | null>  시작하기 안내의 "Mac 을 켤 때 spyglass 도 시작할까요?"
 *                             답을 반영한다. supported=false(개발 실행·macOS 밖)면 아무것도 바꾸지 않는다.
 *
 * 보안 원칙:
 *   - ipcRenderer 를 그대로 노출하지 않는다. 채널은 아래 것만(main.js ipcMain 과 같은 이름).
 *   - 콜백 인자로 IPC event 객체를 넘기지 않는다(state 만).
 *
 * 호출 흐름: BrowserWindow webPreferences.preload → 렌더러 로딩 직전 실행 → contextBridge.exposeInMainWorld
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', Object.freeze({
  loginItem: Object.freeze({
    getState: () => ipcRenderer.invoke('app:login-item:get'),
    set: (enabled) => ipcRenderer.invoke('app:login-item:set', enabled === true),
  }),
  update: Object.freeze({
    getState: () => ipcRenderer.invoke('update:get-state'),
    apply: () => ipcRenderer.invoke('update:apply'),
    onState: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, state) => cb(state);
      ipcRenderer.on('update:state', handler);
      return () => ipcRenderer.removeListener('update:state', handler);
    },
    onOpenDialog: (cb) => {
      if (typeof cb !== 'function') return () => {};
      // 화면이 확인 창을 열었다고 답한다 — 답이 없으면 앱이 macOS 확인 창으로 대신한다(main.js openDialogInWindow).
      const handler = (_event, id) => {
        try { cb(); } catch { return; }
        ipcRenderer.send('update:open-dialog-ack', id);
      };
      ipcRenderer.on('update:open-dialog', handler);
      ipcRenderer.send('update:dialog-ready', true);
      return () => {
        ipcRenderer.removeListener('update:open-dialog', handler);
        if (ipcRenderer.listenerCount('update:open-dialog') === 0) ipcRenderer.send('update:dialog-ready', false);
      };
    },
  }),
}));
