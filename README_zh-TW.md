# Spyglass

[English](README.md) | [한국어](README_ko.md) | [日本語](README_ja.md) | [简体中文](README_zh.md) | **繁體中文**

**這是一款 Mac App，用圖畫讓你看到交給 Claude Code 的工作進行得如何。** 知道用量花在哪裡、錯誤出在哪裡，下次就能交代得更清楚。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/zh/today.webp">
  <img src="docs/images/zh/today-light.webp" alt="「今天」畫面。最近 24 小時的用量畫成了山，用量最多的五個對話各有一種顏色">
</picture>

*圖中的名稱和數字都是虛構的。App 尚無繁體中文，圖片是簡體中文畫面。*

## 它能幫你做什麼

**只要你在用 Claude Code**

- **知道用量花在哪裡。** 今天哪個對話在什麼時候用了多少，一眼就能看到。
- **少做重複的事。** 你一再提出的請求和一再出現的錯誤，都會整理在一起。
- **找到以前的請求和檔案。** 可以用你說過的話、得到的回答或檔名來找。

**如果你寫程式**

- **查清楚這行程式碼為什麼這樣寫。** 貼上一行程式碼，就能找到加入這一行的請求。
- **看看哪裡可以少用一些。** 它會指出重複讀取的檔案和過長的指令輸出。
- **查看 hook 和 MCP 工具花了多少時間和 token。** 哪個慢、哪個占用的 token 多，一看就知道。

## 安裝

需要一台 Mac、[Claude Code](https://code.claude.com/docs) 和 [Homebrew](https://brew.sh)。

1. 把下面幾行貼到終端機。第二行用來允許 Homebrew 安裝這個儲存庫中的 App，只需執行一次。
   ```bash
   brew tap gmoon92/spyglass
   brew trust gmoon92/spyglass
   brew install --cask gmoon92/spyglass/spyglass-app
   ```
2. 從「應用程式」檔案夾打開 **Claude Spyglass**。
3. 按一下 **[連接]**。App 會先告訴你設定檔裡有哪些地方要改。在你按下 **[應用]** 之前，什麼都不會改動。
4. 開一個新的終端機視窗，向 Claude Code 提出請求。從第一個請求開始，就會顯示在「今天」裡。

如果你以前用過 Spyglass，或者不使用 Homebrew，請先看[版本說明](https://github.com/gmoon92/claude-spyglass/releases/latest)。

## 畫面介紹

### 今天

最近 24 小時都在一張圖裡。用得越多的時段，山就越高，每個對話有自己的顏色。開花的樹表示新增或修改過檔案的請求。點一下山，就能看到當時的請求。

按一下 **[播放一天]**，可以從頭看一遍這一天。把「現在」往左拖，就能回到之前的時刻。每週限制還可以和上一個週期的同一時間比較。

### 對話

<img src="docs/images/zh/talk.webp" alt="「對話」畫面。左邊是對話列表，右邊畫出了所選對話中每個請求的用量">

可以用請求、回答或檔名尋找以前的對話。打開一個對話，就能看到哪個請求用量最大、哪裡出了錯。想再用一次的請求可以直接複製。

對話中新增和修改的檔案也都在這裡。按空白鍵預覽，或者拖到郵件和 Finder 中。

### 文檔

<img src="docs/images/zh/docs.webp" alt="「文檔」畫面。反覆出現的問題每個占一行，出現的日期標在 30 天的線上">

反覆出現的問題一行一個，標出最近 30 天裡哪幾天出現過。按一下 **[複製規則文本]**，貼到 `CLAUDE.md` 這樣的文件裡。之後同樣的問題有沒有再出現，它會告訴你。

### 選單列

<img src="docs/images/zh/menubar.webp" alt="從選單列打開的小視窗，顯示今天的用量、使用限制和工作中的對話" width="384">

按一下選單列圖示，就能看到今天的用量、使用限制和等你回答的對話。不必打開主視窗。Claude 等你回答時，也會發送通知。

### 開發者面板

<img src="docs/images/zh/code.webp" alt="「代碼變更歷史」面板，顯示加入某一行的請求，以及修改前後的程式碼">

這些面板一開始是關閉的，請在設定中開啟「開發者面板」。把一整行程式碼貼到「代碼變更歷史」，就能看到加入這一行的請求和 Claude 的回答。

「可減少的用量」會同時列出原因和減少的方法。另外還有「各 hook 和工具的時間與 token」。

### 主題

<img src="docs/images/zh/themes.webp" alt="用三種主題畫出的同一天，從左到右是風景、石頭、時鐘">

同樣的記錄，可以選 **風景**、**石頭** 或 **時鐘** 來看。無論選哪一種，數字都一樣。

## 記錄不會離開這台 Mac

- 記錄只儲存在這台 Mac 的 `~/.spyglass/` 檔案夾裡。
- 只有在檢查和下載新版本，以及下載所需工具時才會連上網路。不會傳送你的記錄。
- 開啟用量收集後，Claude Code 收發的內容會經過這台 Mac 上的 Spyglass，再到達原來的目的地。
- Spyglass 不會自己去呼叫 Claude，所以不會增加你的用量。

## 使用前請了解

- 只能在 Mac 上使用。沒有 Windows 版和 Linux 版。
- 也可以用瀏覽器查看。Mac 開機後先打開一次 App，再前往 `http://127.0.0.1:45277`。選單列、通知、用快速鍵打開的小視窗、檔案預覽和拖放、亮度設定只能在 App 中使用。
- 介面支援簡體中文、英文、韓文和日文，還沒有繁體中文。一開始使用 Mac 的語言，Mac 設為繁體中文時會顯示簡體中文。可以在「主題和設置」中更改。
- 只能看 Claude Code 的記錄。在 claude.ai 或 Claude App 裡的對話不會顯示。
- 記錄預設保留 30 天。
- 從連接之後的對話開始記錄，在那之前的對話不會顯示。
- 開啟用量收集後，才會顯示使用限制和準確的用量。
- 有新版本時會通知你，但不會自動安裝。

## 解除安裝

1. 在設定（⌘,）的「連接」中展開「詳情」，取消連接。
2. 把下面這行貼到終端機。
   ```bash
   brew uninstall --cask spyglass-app
   ```
3. 如果還想刪除儲存的記錄，再執行下面這行。刪除後無法復原。
   ```bash
   rm -rf ~/.spyglass
   ```

## 了解更多

以下文件為韓文。

- [產品](docs/product/5.8/README.md)：為誰做、做什麼
- [設計](docs/design/README.md)：顏色、版面、動態、主題
- [開發](docs/development/5.8/README.md)：每個功能是怎麼做的
- [伺服器結構與收集方式](docs/architecture/index.md)

<details>
<summary><b>從原始碼執行</b></summary>

需要 Bun 1.4 或更新版本。

```bash
git clone https://github.com/gmoon92/claude-spyglass.git
cd claude-spyglass
bun install
bun run dev            # 伺服器（請保持這個終端機視窗開啟）
bun run desktop:dev    # Mac App（在另一個終端機視窗中執行）
```

</details>

<details>
<summary><b>記錄是怎麼收集的</b></summary>

有兩種方式，在設定的「連接」中開啟或關閉。

- **事件收集（hook）**：接收 Claude Code 工作時送出的事件。對話、工具和錯誤都來自這裡。
- **用量收集（代理，可選）**：讓 `ANTHROPIC_BASE_URL` 指向這台 Mac 上的伺服器。準確的用量和訂閱的使用限制來自這裡。

無論哪種方式，都會先顯示 `~/.claude/settings.json` 或 Shell 設定檔中要改的地方，並備份原來的檔案。連接後，請開一個新的終端機視窗，重新啟動 Claude Code。

</details>

<details>
<summary><b>設定檔</b></summary>

修改 `~/.spyglass/config/application.yml` 後，重新啟動伺服器。常用的值已經以註解的形式寫在裡面。如果設定了 `SPYGLASS_SERVER_PORT` 這樣的環境變數，則以環境變數為準。

```yaml
spyglass:
  server:
    port: 45277          # 伺服器和用量收集使用的連接埠
  storage:
    retention-days: 30   # 記錄保留的天數
```

</details>
