/**
 * again/wall-lines.ts — 까닭을 아는 막힘의 「넣을 줄」, 네 말. 사용자의 문서에 들어갔는지를 이 글자로 찾는다.
 *
 * 화면에 보이는 글은 웹의 언어 파일(ui:again.wall.<열쇠>-line)이고 여기 것과 같아야 한다(again-door.test.ts 가 본다).
 * 문장을 고치면 새 것을 더하고 옛 것도 남긴다 — 옛 문장을 이미 붙여 넣은 사람이 있다.
 */
export const WALL_LINES: Readonly<Record<string, readonly string[]>> = {
  'alias-clash': [
    '셸 명령 안에서 `g`, `gg` 처럼 한두 글자 이름의 함수를 만들지 않는다. 대신 `run_check` 처럼 뜻이 드러나는 긴 이름을 쓴다.',
    'Do not define shell functions with one- or two-letter names such as `g` or `gg`. Use a longer, descriptive name such as `run_check` instead.',
    'シェルコマンドの中で `g` や `gg` のような一、二文字の名前の関数を作らない。代わりに `run_check` のような意味のわかる長い名前を使う。',
    '不要在 shell 命令中定义 `g`、`gg` 这类只有一两个字母的函数名。请改用 `run_check` 这样含义清楚的较长名称。',
  ],
  'command-as-name': [
    '실행할 명령을 변수 하나에 담아 `$CMD` 처럼 부르지 않는다. 대신 명령을 그 자리에 그대로 적는다.',
    'Do not store a whole command in one variable and run it as `$CMD`. Write the command out in place instead.',
    '実行するコマンド全体を一つの変数に入れて `$CMD` のように呼び出さない。代わりにコマンドをその場にそのまま書く。',
    '不要把整条命令存入一个变量再用 `$CMD` 调用。请改为在原处直接写出命令。',
  ],
  'no-glob-match': [
    '`*`, `?`, `[` 가 든 말을 따옴표 없이 명령에 넘기지 않는다. 대신 `--include=\'*.java\'` 처럼 작은따옴표로 감싸고, 파일을 찾을 때는 `find . -name \'*.java\'` 를 쓴다.',
    'Do not pass arguments containing `*`, `?` or `[` to a command without quotes. Wrap them in single quotes as in `--include=\'*.java\'`, and use `find . -name \'*.java\'` to look for files instead.',
    '`*`、`?`、`[` を含む引数を引用符なしでコマンドに渡さない。代わりに `--include=\'*.java\'` のように単一引用符で囲み、ファイルを探すときは `find . -name \'*.java\'` を使う。',
    '不要把含有 `*`、`?`、`[` 的参数不加引号就传给命令。请改为像 `--include=\'*.java\'` 这样用单引号括起来，查找文件时使用 `find . -name \'*.java\'`。',
  ],
  'reply-cut': [
    '연결한 서비스의 표나 문서를 통째로 읽지 않는다. 대신 필요한 범위만 정해서 읽는다.',
    'Do not read a whole spreadsheet or document from a connected service at once. Request only the range you need instead.',
    '連携したサービスの表や文書を丸ごと読み込まない。代わりに必要な範囲だけを指定して読む。',
    '不要一次读取已连接服务中的整个表格或文档。请改为只读取需要的范围。',
  ],
  'too-large-to-read': [
    '큰 파일을 한 번에 다 읽지 않는다. 대신 `offset` 과 `limit` 으로 필요한 줄만 나누어 읽는다.',
    'Do not read a large file all at once. Use `offset` and `limit` to read only the lines you need instead.',
    '大きなファイルを一度に全部読まない。代わりに `offset` と `limit` で必要な行だけを分けて読む。',
    '不要一次读完大文件。请改用 `offset` 和 `limit` 分段读取需要的行。',
  ],
  'edit-before-read': [
    '명령으로 보거나 만든 파일을 바로 고치지 않는다. 대신 먼저 `Read` 로 연 다음 고친다.',
    'Do not edit a file right after viewing or creating it with a shell command. Open it with `Read` first, then edit it.',
    'コマンドで見たり作ったりしたファイルをすぐに編集しない。代わりに先に `Read` で開いてから編集する。',
    '不要直接修改用命令查看或创建的文件。请先用 `Read` 打开，再进行修改。',
  ],
};
