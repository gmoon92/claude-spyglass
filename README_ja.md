# 🔭 Spyglass

[English](README.md) | [한국어](README_ko.md) | **日本語** | [简体中文](README_zh.md) | [繁體中文](README_zh-TW.md)

`claude-spyglass` は、Claude Code セッションの内部で実際に何が起きているかを観察できるようにします:

* 隠れたシステムプロンプトの肥大化
* rule・skill・agent の注入伝播
* コンテキストの膨張
* ランタイム異常（spike・loop・slow）
* セッション構造とツールの活動
* コンテキストフローグラフ（turn → tool → メタドキュメントの関係）
* API トークン使用量・コスト・レイテンシ

ほとんどの Claude ツールが生産性に焦点を当てるのに対し、`claude-spyglass` は **可視性（visibility）** に焦点を当てます。

---

## インストール

Spyglass は 2 つのデプロイモードに対応しています — どちらも完全にサポートされ、`~/.spyglass/` の状態を共有します。

### 1. Headless モード — Homebrew Formula（推奨）

Bun standalone サーバー + CLI + ブラウザダッシュボード。

```bash
brew tap gmoon92/spyglass
# 公式以外の tap は一度だけ信頼の指定が必要です(trust コマンドがない brew では省略します)
brew trust gmoon92/spyglass
brew install spyglass

# 常駐（ログイン時に自動起動）:
brew services start spyglass
spyglass open

# または手動モード（現在のセッションのみ）:
spyglass start
spyglass open

# 更新(brew services で動かしている場合はサービスも再起動されます):
brew upgrade spyglass
```

新しいバージョンが出ると、ダッシュボードに更新バッジが表示され、クリックするとこのコマンドをコピーします。

バンドルされたバイナリには Bun ランタイムが組み込まれており、**システムに Bun をインストールする必要はありません。**

### 2. Local agent モード — Electron アプリ

同じバックエンドを dock 対応のシェルでラップしたものです。dock の可視性や OS 統合が重要な場合（日常的にローカルで使う場合）に使用します。GitHub Releases から DMG をダウンロードしてください。

新しいバージョンが出ると、アプリの通知とアプリメニューでお知らせします。自動ではインストールされず、クリックするとインストールして再起動します。そのときプロキシを使っている Claude セッションがあれば、再起動で切れるため先に確認します。

### アンインストール

```bash
brew uninstall spyglass
rm -rf ~/.spyglass    # 任意 — ローカルデータを完全削除
```

### ソースから（コントリビューター向け）

```bash
git clone https://github.com/gmoon92/claude-spyglass.git
cd claude-spyglass
bun install
bun run dev
```

### 収集の接続(フック · プロキシ)

サーバーが起動したら、ダッシュボード左の列の **設定**(歯車)を開きます。すべて1ページにあります。**イベント収集**(フック)と **API 使用量の収集**(プロキシ)の行が接続済みかを表示し、対応が必要な行には **修正** ボタンがあります。

- **修正** は `~/.claude/settings.json` やシェル設定ファイルで変わる箇所を先に表示します。**適用** を押すまで書き込みません。
- 変更前のファイルをバックアップするので、**フックのインストールを元に戻す** / **プロキシのインストールを元に戻す** で戻せます。
- 接続したら Claude Code を再起動してください(プロキシは新しいターミナルで)。

### 設定

設定は `~/.spyglass/config/application.yml` の 1 ファイルで変更します。初回起動時は変更する価値のある値(ポート・保存日数・Archive 日数・暗号化)だけがコメントのデフォルト値として作成されます。その他の設定は `spyglass config` で確認し、同じ形式で書けば反映されます。変更したい行の `#` を外して値を編集し、サーバーを再起動してください。環境変数(`SPYGLASS_SERVER_PORT` など)がファイルより優先されます。

```yaml
spyglass:
  server:
    port: 45277      # サーバー・proxy ポート
  storage:
    retention-days: 30
```

`spyglass config` で全設定の現在値と出所を確認できます。フック・`claude()` シェル関数・デスクトップアプリは起動中サーバーのポートを `~/.spyglass/run/server.json` から取得するため、ポートを変えても他の箇所を直す必要はありません。

---

## なぜ作ったのか

ある日、チームの非エンジニアが、たった 1 つのプロンプトで突然コンテキスト使用量 80% に達し始めました。

プロンプト自体は小さなものでした。
大きな添付ファイルもありませんでした。
セッションはほぼ空でした。

ランタイムの内部で何かが変わっていたのです。

`claude-spyglass` を使って原因を追跡した結果:

* 約 30 個の rule ドキュメント
* 適切なスコープメタデータなしで誤ってコミットされていた
* Claude Code のシステムプロンプトにグローバルに注入されていた

システムプロンプトが静かに膨れ上がっていたのです。

ランタイムの可視性がなければ、根本原因を見つけるのは極めて困難だったでしょう。

---

## spyglass で見えるもの

![ホーム — ふだんと比べた今日の使用量と、今見るべきもの](docs/images/dashboard.png)

### 隠れたシステムプロンプトの肥大化

rule、CLAUDE.md ファイル、hook、ランタイム注入が実際のプロンプトサイズにどう影響するかを確認します。

### コンテキスト膨張の原因

どのファイルやランタイムコンポーネントがコンテキスト予算を消費しているかを特定します。

### ランタイムトレーシング

Hook パス — 以下を観察します:

* ツール呼び出しのフローとタイミング（PreToolUse / PostToolUse）
* セッション構造とイベントの順序
* turn 単位のトークン累積

Proxy パス（opt-in）— 以下を観察します:

* API リクエスト/レスポンスの全メタデータ
* input / output / cache トークンと推定コスト
* 1 秒あたりのトークン数（TPS）と最初のトークンまでの時間（TTFT）
* システムプロンプトの内容とハッシュ

![セッション画面 — ターンごとのエージェント・スキル・ツール呼び出しの流れ](docs/images/session-turn-view.png)

### コンテキストフローグラフ

セッションが単なるフラットなログではなく、関係のグラフとして実際にどう展開するかを確認します。
turn → ツール呼び出し → メタドキュメントのエッジが、バックグラウンドの sync worker によって
SQLite からローカルの組み込み Ladybug グラフへストリーミングされるため、ダッシュボードは
祖先/子孫のフロー、hot path、そして特定のツール呼び出しがどの rule や agent を
引き込んだかを表示できます。

### Behavior definition カタログ

セッションでどの agent、skill、command が有効になっているかを把握します。
Spyglass はプロジェクトチェーンとグローバルな `~/.claude` 全体にわたって `.claude/agents`、
`.claude/skills`、`.claude/commands` をスキャンし、優先順位を解決して、ワークスペースごとの
有効なカタログを表示します。

![ドキュメントの健全性 — エージェント・スキル・コマンドが実際に呼ばれているか](docs/images/meta-docs-catalog.png)

### Rule の伝播

CLAUDE.md ファイルと rule がセッション全体にどう注入され伝播するかを把握します。
各プロジェクトでどの rule が有効で、どこに由来するかを確認します。

### ランタイム異常検知

3 つのカテゴリのランタイム異常を検知します:

* **spike** — プロンプト入力トークンがセッション平均の 200% を超過
* **loop** — 同じツールが 1 つの turn 内で連続 3 回以上呼び出される
* **slow** — ツール呼び出し時間が全呼び出しの P95 閾値を超過

---

## 設計思想: Local-first

`claude-spyglass` は完全にあなたのマシン上で動作します。

ホスティングされたバックエンドなし。
リモートテレメトリなし。
プロンプトのアップロードなし。

あなたの:

* プロンプト
* ソースコード
* 内部 rule
* セッション成果物
* ランタイムメタデータ

は決してローカル環境から出ることはありません。

---

## 仕組み

`claude-spyglass` は、2 つの独立したパスを通じて Claude Code からランタイムデータを収集します。

**Hook パス**（常時アクティブ）: Claude Code は登録された hook を通じて各 turn ごとにイベントを発火します。
hook スクリプトが raw ペイロードをローカルサーバーへ送信し、サーバーがそれを正規化して保存します。

**Proxy パス**（opt-in）: `ANTHROPIC_BASE_URL` をローカルサーバーに向けると、
すべての API トラフィックが傍受されます。これにより、リクエスト/レスポンスの完全なキャプチャ、TPS、TTFT が有効になります。

両方のパスは同じローカル SQLite データベースに書き込みます。更新は SSE（`GET /events`）を通じて
クライアントへストリーミングされ、バックグラウンドの sync worker がデータを Ladybug グラフへ投影します。

```mermaid
flowchart TD
    CC["Claude Code CLI"]
    API["Anthropic API"]
    FILES[".claude/ agents · skills · commands · rules<br/>CLAUDE.md"]

    subgraph S["spyglass サーバー · 127.0.0.1:45277"]
        INGEST["POST /collect · POST /events"]
        PROXY["Proxy /v1/*"]
        DB[("SQLite<br/>~/.spyglass/spyglass.db")]
        WORKERS["バックグラウンド処理<br/>使用量の集計 · 整理 · グラフ同期"]
        GRAPH[("Ladybug graph")]
        OUT["REST /api/* · SSE GET /events"]
    end

    CC -->|"フックイベント"| HOOK["spyglass-collect.sh"]
    HOOK --> INGEST --> DB
    CC -.->|"任意: ANTHROPIC_BASE_URL"| PROXY
    PROXY <--> API
    PROXY --> DB
    FILES -->|"定義とルール"| DB
    DB <--> WORKERS
    WORKERS --> GRAPH
    DB --> OUT
    GRAPH --> OUT
    OUT --> WEB["Web ダッシュボード (React)"]
    OUT --> APP["デスクトップアプリ (Electron)"]
    OUT --> TUI["ターミナル UI (Ink)"]
```

これにより、以下が可能になります:

* ランタイムトレーシング
* プロンプト検査
* コンテキスト分析
* トークンとレイテンシのテレメトリ
* メタドキュメントカタログ（rule、skill、CLAUDE.md）
* ランタイム diffing

---

## ユースケース

* 突然のコンテキスト膨張の調査
* 隠れたプロンプトおよび rule 注入の理解
* Claude Code ランタイム動作のデバッグ
* ワークスペースごとの有効な agent、skill、command の監査
* セッション構造とツール呼び出しパターンの分析
* 実際の API コストとトークン消費率の測定
* プロンプト spike、ツール loop、slow 呼び出しの検知
* チーム単位の Claude Code ガバナンス

---

## 哲学

AI コーディングアシスタントは、ますます複雑なランタイムシステムになりつつあります。

しかし、その動作の大部分は依然として見えないままです。

`claude-spyglass` は、Claude Code を観測可能（observable）にするために存在します。
