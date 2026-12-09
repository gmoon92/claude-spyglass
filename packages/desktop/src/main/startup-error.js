/**
 * startup-error.js — 서버를 띄우지 못했을 때 보이는 창의 내용(ux-clarity ops #34).
 *
 * 배경: 예전 창은 영문 한 줄("spyglass server failed to start")과 스택만 보여, 개발자가 아닌 사용자는
 *   무엇을 해야 할지 알 수 없었다. 무엇이 안 됐는지, 해 볼 일, 문제를 알릴 때 쓸 오류 원문을 나눠 보인다.
 *
 * 언어: 시스템 언어(app.getLocale())의 앞부분으로 ko·ja·zh 를 고르고, 그 밖은 en.
 *   앱 메인 프로세스에는 언어리소스 로더가 없어 이 창의 문구만 여기에 둔다.
 *
 * 순수 함수만 둔다(electron 미의존) — 테스트에서 바로 부른다.
 */

/** @typedef {'ko' | 'en' | 'ja' | 'zh'} Lang */

const MESSAGES = {
  ko: {
    title: 'spyglass 를 시작하지 못했습니다',
    lead: '기록을 받는 spyglass 서버가 켜지지 않아 화면을 열 수 없습니다.',
    steps: [
      '앱을 완전히 끄고(⌘Q) 다시 열어 보세요.',
      '다른 프로그램이 {port} 포트를 쓰고 있으면 그 프로그램을 끈 뒤 다시 열어 보세요.',
      '그래도 안 되면 아래 오류 내용을 복사해 알려 주세요. 서버 기록은 ~/.spyglass/logs/server.log 에 있습니다.',
    ],
    details: '오류 내용 (문제를 알릴 때 붙여 주세요)',
  },
  en: {
    title: 'spyglass could not start',
    lead: 'The spyglass server that receives your activity did not start, so the window cannot open.',
    steps: [
      'Quit the app completely (⌘Q) and open it again.',
      'If another program is using port {port}, quit that program and open the app again.',
      'If it still fails, copy the error below and report it. The server log is at ~/.spyglass/logs/server.log.',
    ],
    details: 'Error details (include these when you report the problem)',
  },
  ja: {
    title: 'spyglass を起動できませんでした',
    lead: '記録を受け取る spyglass サーバーが起動しなかったため、画面を開けません。',
    steps: [
      'アプリを完全に終了(⌘Q)してから、もう一度開いてください。',
      '別のプログラムが {port} 番ポートを使っている場合は、そのプログラムを終了してから開き直してください。',
      'それでも解決しない場合は、下のエラー内容をコピーしてお知らせください。サーバーの記録は ~/.spyglass/logs/server.log にあります。',
    ],
    details: 'エラー内容(問題を報告するときに添えてください)',
  },
  zh: {
    title: '无法启动 spyglass',
    lead: '接收记录的 spyglass 服务器没有启动，因此无法打开界面。',
    steps: [
      '请完全退出应用(⌘Q)后重新打开。',
      '如果有其他程序占用了 {port} 端口，请退出该程序后重新打开。',
      '如果仍然不行，请复制下方的错误内容并反馈。服务器日志位于 ~/.spyglass/logs/server.log。',
    ],
    details: '错误内容(反馈问题时请附上)',
  },
};

/**
 * 시스템 언어 → 창 문구 언어. 'ko-KR'·'ja'·'zh-CN'·'zh-TW' 처럼 앞부분만 본다.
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

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

/**
 * 시작 실패 창 HTML. 오류 원문은 접어 둔다(펼치면 선택·복사 가능).
 * @param {string} message 오류 원문(스택 포함 가능)
 * @param {{ locale?: string | null, port?: number }} [opts]
 */
export function startupErrorHtml(message, opts = {}) {
  const lang = pickLang(opts.locale);
  const m = MESSAGES[lang];
  const port = String(opts.port ?? 45277);
  const steps = m.steps.map((s) => `<li>${esc(s.replace('{port}', port))}</li>`).join('');
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><title>spyglass</title>
<style>
  body{background:#1a1a1a;color:#f0ede8;font-family:-apple-system,"Segoe UI",sans-serif;padding:28px 32px;margin:0;font-size:13px;line-height:1.55;}
  h1{color:#d97757;font-size:18px;margin:0 0 8px;}
  p{margin:0 0 12px;color:#d6d3ce;}
  ol{margin:0 0 14px;padding-left:20px;}
  li{margin:0 0 4px;}
  summary{cursor:pointer;color:#a0a0a0;}
  pre{white-space:pre-wrap;font-size:12px;color:#a0a0a0;background:#0d0d0d;padding:12px;border-radius:6px;user-select:text;}
</style></head>
<body>
  <h1>${esc(m.title)}</h1>
  <p>${esc(m.lead)}</p>
  <ol>${steps}</ol>
  <details><summary>${esc(m.details)}</summary><pre>${esc(message)}</pre></details>
</body></html>`;
}
