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
 * 노출 API (`window.electronAPI`):
 *   - update.getState() → Promise<{ available, version, installing }>  지금 업데이트 제안 상태
 *   - update.apply()    → Promise<boolean>  사용자가 [업데이트] 를 눌렀을 때만 부른다(확인 → 설치 → 다시 시작)
 *   - update.onState(cb) → 해제 함수.  제안·설치 중 상태가 바뀔 때마다 cb(state)
 *   화면(packages/web)은 이 객체가 있으면 데스크톱 안에서 도는 것으로 보고 [업데이트] 를 이 경로로 보낸다.
 *
 * 보안 원칙:
 *   - ipcRenderer 를 그대로 노출하지 않는다. 채널은 아래 셋만(main.js ipcMain 과 같은 이름).
 *   - 콜백 인자로 IPC event 객체를 넘기지 않는다(state 만).
 *
 * 호출 흐름: BrowserWindow webPreferences.preload → 렌더러 로딩 직전 실행 → contextBridge.exposeInMainWorld
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', Object.freeze({
  update: Object.freeze({
    getState: () => ipcRenderer.invoke('update:get-state'),
    apply: () => ipcRenderer.invoke('update:apply'),
    onState: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, state) => cb(state);
      ipcRenderer.on('update:state', handler);
      return () => ipcRenderer.removeListener('update:state', handler);
    },
  }),
}));
