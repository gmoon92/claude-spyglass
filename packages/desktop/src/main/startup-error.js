/**
 * startup-error.js — 서버를 띄우지 못했을 때 보이는 창의 내용(ux-clarity ops #34).
 *
 * 배경: 예전 창은 영문 한 줄("spyglass server failed to start")과 스택만 보여, 개발자가 아닌 사용자는
 *   무엇을 해야 할지 알 수 없었다. 무엇이 안 됐는지, 해 볼 일, 문제를 알릴 때 쓸 오류 원문을 나눠 보인다.
 *
 * 언어: 앱의 언어(language.js)의 앞부분으로 ko·ja·zh 를 고르고, 그 밖은 en(desktop-text.js pickLang).
 *   이 창은 HTML 한 장이라 문구를 이 파일에 둔다. 다른 대화상자·알림·메뉴 문구는 desktop-text.js.
 *
 * 순수 함수만 둔다(electron 미의존) — 테스트에서 바로 부른다.
 */

import { pickLang } from './desktop-text.js';

/** @typedef {import('./desktop-text.js').Lang} Lang */

const MESSAGES = {
  ko: {
    title: 'spyglass 를 시작하지 못했습니다',
    lead: '기록을 받는 spyglass 서버가 켜지지 않아 화면을 열 수 없습니다.',
    steps: [
      '앱을 완전히 끄고(⌘Q) 다시 열어 보세요.',
      '다른 프로그램이 {port} 포트를 쓰고 있으면 그 프로그램을 끈 뒤 다시 열어 보세요.',
      '그래도 안 되면 아래 오류 내용을 펼쳐 복사해 알려 주세요. 서버가 마지막으로 남긴 출력도 함께 들어 있습니다.',
    ],
    details: '오류 내용 (문제를 알릴 때 붙여 주세요)',
  },
  en: {
    title: 'spyglass could not start',
    lead: 'The spyglass server that receives your activity did not start, so the window cannot open.',
    steps: [
      'Quit the app completely (⌘Q) and open it again.',
      'If another program is using port {port}, quit that program and open the app again.',
      'If it still fails, open the error details below, copy them and report it. They include the last output from the server.',
    ],
    details: 'Error details (include these when you report the problem)',
  },
  ja: {
    title: 'spyglass を起動できませんでした',
    lead: '記録を受け取る spyglass サーバーが起動しなかったため、画面を開けません。',
    steps: [
      'アプリを完全に終了(⌘Q)してから、もう一度開いてください。',
      '別のプログラムが {port} 番ポートを使っている場合は、そのプログラムを終了してから開き直してください。',
      'それでも解決しない場合は、下のエラー内容を開いてコピーし、お知らせください。サーバーが最後に出力した内容も含まれています。',
    ],
    details: 'エラー内容(問題を報告するときに添えてください)',
  },
  zh: {
    title: '无法启动 spyglass',
    lead: '接收记录的 spyglass 服务器没有启动，因此无法打开界面。',
    steps: [
      '请完全退出应用(⌘Q)后重新打开。',
      '如果有其他程序占用了 {port} 端口，请退出该程序后重新打开。',
      '如果仍然不行，请展开并复制下方的错误内容后反馈。其中也包含服务器最后的输出。',
    ],
    details: '错误内容(反馈问题时请附上)',
  },
};

export { pickLang };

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
  :root{color-scheme:light dark;--bg:#f2f3ef;--ink:#1c1e1d;--sub:#4b504d;--dim:#666b67;--mark:#a8482a;--box:#e1e3df}
  @media (prefers-color-scheme:dark){:root{--bg:#0c0d0d;--ink:#f0ede8;--sub:#d6d3ce;--dim:#a0a0a0;--mark:#d97757;--box:#191b1b}}
  body{background:var(--bg);color:var(--ink);font-family:-apple-system,"Segoe UI",sans-serif;padding:28px 32px;margin:0;font-size:13px;line-height:1.55;cursor:default;}
  h1{color:var(--mark);font-size:18px;margin:0 0 8px;}
  p{margin:0 0 12px;color:var(--sub);}
  ol{margin:0 0 14px;padding-left:20px;}
  li{margin:0 0 4px;}
  summary{cursor:pointer;color:var(--dim);}
  pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;color:var(--dim);background:var(--box);padding:12px;border-radius:6px;user-select:text;cursor:text;}
</style></head>
<body>
  <h1>${esc(m.title)}</h1>
  <p>${esc(m.lead)}</p>
  <ol>${steps}</ol>
  <details><summary>${esc(m.details)}</summary><pre>${esc(message)}</pre></details>
</body></html>`;
}
