/**
 * desktop-text.js — 앱 대화상자·알림·메뉴 문구(ko·en·ja·zh).
 *
 * 배경: 4.16.0 까지 업데이트·종료 확인 창과 알림은 한국어로만, 앱 메뉴는 영어로만 적혀 있었다.
 *   앱 메인 프로세스에는 웹 화면의 언어리소스 로더가 없어 문구 표를 여기에 둔다.
 *   서버 시작 실패 창 문구는 startup-error.js 가 따로 가진다(HTML 한 장이라 그 파일에 둔다).
 *
 * 언어: 시스템 언어(app.getLocale())의 앞부분으로 ko·ja·zh 를 고르고, 그 밖은 en(pickLang).
 * 메뉴: Electron 은 role 항목의 이름을 영어로 정한다(앱 번들에 언어 폴더가 없으면 macOS 도 번역하지 않는다).
 *   그래서 role 항목에도 label 을 직접 준다.
 * 용어: 웹 화면 용어 기준표와 같게 쓴다 — 프록시·세션, 한 번의 결과는 '실패'.
 *
 * 순수 모듈(electron 미의존) — 테스트에서 바로 부른다.
 */

/** @typedef {'ko' | 'en' | 'ja' | 'zh'} Lang */

/**
 * 시스템 언어 문자열(예: ko-KR, zh-Hans-CN)에서 화면 언어를 고른다.
 * @param {string | null | undefined} locale
 * @returns {Lang}
 */
export function pickLang(locale) {
  const l = String(locale ?? '').toLowerCase();
  if (l.startsWith('ko')) return 'ko';
  if (l.startsWith('ja')) return 'ja';
  if (l.startsWith('zh')) return 'zh';
  return 'en';
}

export const DESKTOP_TEXT = {
  ko: {
    ok: '확인',
    cancel: '취소',
    close: '닫기',
    later: '나중에',
    notify: {
      updateTitle: 'Claude Spyglass 업데이트 있음',
      updateBody: (v) => `새 버전 v${v} — 눌러서 업데이트를 확인하세요`,
    },
    notReady: {
      title: '아직 설치할 수 없습니다',
      message: (v) => `새 버전(v${v})이 아직 Homebrew 에 올라오지 않았습니다. 잠시 후 자동으로 다시 확인합니다.`,
    },
    updateFailed: {
      title: '업데이트하지 못했습니다',
      message: 'Homebrew 로 업데이트하지 못했습니다.',
      runYourself: '터미널에서 직접 실행할 수 있습니다:',
      keepUsing: (cur) => `지금 버전(v${cur})은 그대로 쓸 수 있습니다.`,
    },
    checkFailed: {
      title: '업데이트 확인 실패',
      message: '최신 버전을 확인하지 못했습니다. 잠시 후 자동으로 다시 확인합니다.',
    },
    upToDate: {
      title: '최신 버전입니다',
      message: (v) => `지금 쓰는 Claude Spyglass(v${v})가 최신 버전입니다.`,
    },
    quitConfirm: {
      title: 'Claude Spyglass 종료',
      message: (n) => `지금 프록시를 쓰는 Claude 세션 ${n}개가 끊깁니다.`,
      detail: '종료하면 이 세션들의 다음 요청부터 실패합니다.\n세션을 끝내고 다시 시작하면 spyglass 없이 바로 연결됩니다.',
      ok: '그래도 종료',
    },
    updateDialog: {
      title: (v) => `새 버전 v${v} 로 업데이트할 수 있습니다`,
      versions: (cur, v) => `지금 v${cur} → v${v}`,
      restartApp: '업데이트하면 앱이 다시 열립니다.',
      restartServer: '업데이트하면 spyglass 가 몇 초 동안 다시 시작합니다. 화면은 저절로 다시 연결됩니다.',
      downloadNote: '직접 설치한 앱이라 다운로드 페이지에서 새 버전을 받아 설치합니다.',
      activeSessions: (n) => `spyglass 를 거쳐 요청 중인 Claude 세션이 ${n}개 있습니다. 다시 시작하는 몇 초 동안 그 세션의 요청이 실패할 수 있습니다.`,
      updateNow: '지금 업데이트',
      downloadPage: '다운로드 페이지 열기',
    },
    menu: {
      update: (v) => `v${v} 로 업데이트…`,
      checkForUpdates: '업데이트 확인…',
      github: 'spyglass GitHub',
      edit: '편집',
      view: '보기',
      window: '윈도우',
      help: '도움말',
      about: (name) => `${name}에 관하여`,
      services: '서비스',
      hide: (name) => `${name} 가리기`,
      hideOthers: '기타 가리기',
      unhide: '모두 보기',
      quit: (name) => `${name} 종료`,
      undo: '실행 취소',
      redo: '실행 복귀',
      cut: '오려두기',
      copy: '복사하기',
      paste: '붙여넣기',
      selectAll: '전체 선택',
      reload: '새로 고침',
      forceReload: '강제 새로 고침',
      toggleDevTools: '개발자 도구',
      resetZoom: '실제 크기',
      zoomIn: '확대',
      zoomOut: '축소',
      togglefullscreen: '전체 화면',
      minimize: '최소화',
      zoom: '확대/축소',
      front: '모두 앞으로 가져오기',
    },
  },
  en: {
    ok: 'OK',
    cancel: 'Cancel',
    close: 'Close',
    later: 'Later',
    notify: {
      updateTitle: 'Claude Spyglass update available',
      updateBody: (v) => `New version v${v} — click to review the update`,
    },
    notReady: {
      title: "Can't install yet",
      message: (v) => `New version v${v} is not on Homebrew yet. It will be checked again automatically in a while.`,
    },
    updateFailed: {
      title: "Update didn't finish",
      message: 'Could not update with Homebrew.',
      runYourself: 'You can run this in Terminal yourself:',
      keepUsing: (cur) => `You can keep using v${cur}.`,
    },
    checkFailed: {
      title: 'Update check failed',
      message: "Couldn't check for the latest version. It will be checked again automatically in a while.",
    },
    upToDate: {
      title: "You're up to date",
      message: (v) => `Claude Spyglass v${v} is the latest version.`,
    },
    quitConfirm: {
      title: 'Quit Claude Spyglass',
      message: (n) => `${n} Claude session(s) using the proxy will be cut off.`,
      detail: 'If you quit, their next requests will fail.\nEnd those sessions and start them again to connect directly without spyglass.',
      ok: 'Quit anyway',
    },
    updateDialog: {
      title: (v) => `Spyglass v${v} is ready to install`,
      versions: (cur, v) => `Now v${cur} → v${v}`,
      restartApp: 'The app reopens after the update.',
      restartServer: 'Spyglass restarts for a few seconds. This page reconnects on its own.',
      downloadNote: 'This app was installed by hand, so get the new version from the download page.',
      activeSessions: (n) => `${n} Claude sessions are sending requests through spyglass. Their requests may fail during the few seconds of restart.`,
      updateNow: 'Update now',
      downloadPage: 'Open download page',
    },
    menu: {
      update: (v) => `Update to v${v}…`,
      checkForUpdates: 'Check for Updates…',
      github: 'spyglass GitHub',
      edit: 'Edit',
      view: 'View',
      window: 'Window',
      help: 'Help',
      about: (name) => `About ${name}`,
      services: 'Services',
      hide: (name) => `Hide ${name}`,
      hideOthers: 'Hide Others',
      unhide: 'Show All',
      quit: (name) => `Quit ${name}`,
      undo: 'Undo',
      redo: 'Redo',
      cut: 'Cut',
      copy: 'Copy',
      paste: 'Paste',
      selectAll: 'Select All',
      reload: 'Reload',
      forceReload: 'Force Reload',
      toggleDevTools: 'Developer Tools',
      resetZoom: 'Actual Size',
      zoomIn: 'Zoom In',
      zoomOut: 'Zoom Out',
      togglefullscreen: 'Full Screen',
      minimize: 'Minimize',
      zoom: 'Zoom',
      front: 'Bring All to Front',
    },
  },
  ja: {
    ok: 'OK',
    cancel: 'キャンセル',
    close: '閉じる',
    later: '後で',
    notify: {
      updateTitle: 'Claude Spyglass アップデートあり',
      updateBody: (v) => `新しいバージョン v${v} — クリックしてアップデートを確認してください`,
    },
    notReady: {
      title: 'まだインストールできません',
      message: (v) => `新しいバージョン v${v} はまだ Homebrew に公開されていません。しばらくすると自動でもう一度確認します。`,
    },
    updateFailed: {
      title: 'アップデートできませんでした',
      message: 'Homebrew でアップデートできませんでした。',
      runYourself: 'ターミナルで直接実行できます:',
      keepUsing: (cur) => `現在のバージョン（v${cur}）はそのまま使えます。`,
    },
    checkFailed: {
      title: 'アップデートの確認に失敗',
      message: '最新バージョンを確認できませんでした。しばらくすると自動でもう一度確認します。',
    },
    upToDate: {
      title: '最新バージョンです',
      message: (v) => `Claude Spyglass v${v} は最新バージョンです。`,
    },
    quitConfirm: {
      title: 'Claude Spyglass を終了',
      message: (n) => `プロキシを使っている Claude セッション ${n} 件が切断されます。`,
      detail: '終了すると、これらのセッションの次のリクエストから失敗します。\nセッションを終えて起動し直すと、spyglass を通さずにそのまま接続されます。',
      ok: 'それでも終了',
    },
    updateDialog: {
      title: (v) => `新しいバージョン v${v} にアップデートできます`,
      versions: (cur, v) => `現在 v${cur} → v${v}`,
      restartApp: 'アップデート後、アプリが再度開きます。',
      restartServer: 'アップデート中、spyglass は数秒間再起動します。この画面は自動で再接続されます。',
      downloadNote: '手動でインストールしたアプリのため、ダウンロードページから新しいバージョンを入手してください。',
      activeSessions: (n) => `spyglass を経由してリクエスト中の Claude セッションが ${n} 件あります。再起動中の数秒間、それらのリクエストが失敗する場合があります。`,
      updateNow: '今すぐアップデート',
      downloadPage: 'ダウンロードページを開く',
    },
    menu: {
      update: (v) => `v${v} にアップデート…`,
      checkForUpdates: 'アップデートを確認…',
      github: 'spyglass GitHub',
      edit: '編集',
      view: '表示',
      window: 'ウインドウ',
      help: 'ヘルプ',
      about: (name) => `${name} について`,
      services: 'サービス',
      hide: (name) => `${name} を非表示`,
      hideOthers: 'ほかを非表示',
      unhide: 'すべてを表示',
      quit: (name) => `${name} を終了`,
      undo: '取り消す',
      redo: 'やり直す',
      cut: 'カット',
      copy: 'コピー',
      paste: 'ペースト',
      selectAll: 'すべてを選択',
      reload: '再読み込み',
      forceReload: '強制的に再読み込み',
      toggleDevTools: 'デベロッパーツール',
      resetZoom: '実際のサイズ',
      zoomIn: '拡大',
      zoomOut: '縮小',
      togglefullscreen: 'フルスクリーン',
      minimize: 'しまう',
      zoom: '拡大/縮小',
      front: 'すべてを手前に移動',
    },
  },
  zh: {
    ok: '好',
    cancel: '取消',
    close: '关闭',
    later: '稍后',
    notify: {
      updateTitle: 'Claude Spyglass 有可用更新',
      updateBody: (v) => `新版本 v${v} — 点击查看更新`,
    },
    notReady: {
      title: '暂时无法安装',
      message: (v) => `新版本 v${v} 尚未在 Homebrew 上发布。稍后会自动再次检查。`,
    },
    updateFailed: {
      title: '更新未完成',
      message: '无法通过 Homebrew 更新。',
      runYourself: '可以在终端中直接运行：',
      keepUsing: (cur) => `当前版本（v${cur}）可继续使用。`,
    },
    checkFailed: {
      title: '检查更新失败',
      message: '无法确认最新版本。稍后会自动再次检查。',
    },
    upToDate: {
      title: '已是最新版本',
      message: (v) => `Claude Spyglass v${v} 已是最新版本。`,
    },
    quitConfirm: {
      title: '退出 Claude Spyglass',
      message: (n) => `${n} 个正在使用代理的 Claude 会话将被中断。`,
      detail: '退出后，这些会话从下一个请求起将会失败。\n结束这些会话并重新启动后，会不经过 spyglass 直接连接。',
      ok: '仍然退出',
    },
    updateDialog: {
      title: (v) => `可以更新到新版本 v${v}`,
      versions: (cur, v) => `当前 v${cur} → v${v}`,
      restartApp: '更新后应用会重新打开。',
      restartServer: '更新时 spyglass 会重启几秒钟，此页面会自动重新连接。',
      downloadNote: '此应用为手动安装，请从下载页面获取新版本。',
      activeSessions: (n) => `有 ${n} 个 Claude 会话正在通过 spyglass 发送请求。重启的几秒内，这些请求可能会失败。`,
      updateNow: '立即更新',
      downloadPage: '打开下载页面',
    },
    menu: {
      update: (v) => `更新到 v${v}…`,
      checkForUpdates: '检查更新…',
      github: 'spyglass GitHub',
      edit: '编辑',
      view: '显示',
      window: '窗口',
      help: '帮助',
      about: (name) => `关于 ${name}`,
      services: '服务',
      hide: (name) => `隐藏 ${name}`,
      hideOthers: '隐藏其他',
      unhide: '全部显示',
      quit: (name) => `退出 ${name}`,
      undo: '撤销',
      redo: '重做',
      cut: '剪切',
      copy: '拷贝',
      paste: '粘贴',
      selectAll: '全选',
      reload: '重新载入',
      forceReload: '强制重新载入',
      toggleDevTools: '开发者工具',
      resetZoom: '实际大小',
      zoomIn: '放大',
      zoomOut: '缩小',
      togglefullscreen: '全屏幕',
      minimize: '最小化',
      zoom: '缩放',
      front: '前置全部窗口',
    },
  },
};

/**
 * 시스템 언어에 맞는 문구 표.
 * @param {string | null | undefined} locale app.getLocale() 값 또는 'ko' 같은 언어 코드
 */
export function desktopText(locale) {
  return DESKTOP_TEXT[pickLang(locale)];
}
