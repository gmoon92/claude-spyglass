# Spyglass

[English](README.md) | [한국어](README_ko.md) | [日本語](README_ja.md) | **简体中文** | [繁體中文](README_zh-TW.md)

**这是一款 Mac 应用，用图画告诉你交给 Claude Code 的工作进行得怎么样。** 知道用量花在哪里、错误出在哪里，下次就能交代得更清楚。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/zh/today.webp">
  <img src="docs/images/zh/today-light.webp" alt="“今天”界面。最近 24 小时的用量画成了山，用量最多的五个对话各有一种颜色">
</picture>

*图中的名称和数字都是虚构的。*

## 它能帮你做什么

**只要你在用 Claude Code**

- **知道用量花在哪里。** 今天哪个对话在什么时候用了多少，一眼就能看到。
- **少做重复的事。** 你反复提出的请求和反复出现的错误，都会汇总在一起。
- **找到以前的请求和文件。** 可以按你说过的话、得到的回答或文件名查找。

**如果你写代码**

- **查清这行代码为什么这样写。** 粘贴一行代码，就能找到添加这一行的请求。
- **看看哪里可以少用一些。** 它会指出重复读取的文件和过长的命令输出。
- **查看 hook 和 MCP 工具花了多少时间和 token。** 哪个慢、哪个占用的 token 多，一看就知道。

## 安装

需要一台 Mac、[Claude Code](https://code.claude.com/docs) 和 [Homebrew](https://brew.sh)。

1. 把下面几行粘贴到终端。第二行用来允许 Homebrew 安装这个仓库中的应用，只需执行一次。
   ```bash
   brew tap gmoon92/spyglass
   brew trust gmoon92/spyglass
   brew install --cask gmoon92/spyglass/spyglass-app
   ```
2. 从“应用程序”文件夹打开 **Claude Spyglass**。
3. 点击 **[连接]**。应用会先告诉你设置文件里有哪些地方要改。在你点击 **[应用]** 之前，什么都不会改动。
4. 新开一个终端，向 Claude Code 提出请求。从第一个请求开始，就会显示在“今天”里。

如果你以前用过 Spyglass，或者不使用 Homebrew，请先看[发布说明](https://github.com/gmoon92/claude-spyglass/releases/latest)。

## 界面一览

### 今天

最近 24 小时都在一张图里。用得越多的时段，山就越高，每个对话有自己的颜色。开花的树表示新建或修改过文件的请求。点击一座山，就能看到当时的请求。

点击 **[播放一天]**，可以从头看一遍这一天。把“现在”向左拖，就能回到之前的时刻。每周限制还可以和上一周期的同一时间比较。

### 对话

<img src="docs/images/zh/talk.webp" alt="“对话”界面。左边是对话列表，右边画出了所选对话中每个请求的用量">

可以按请求、回答或文件名查找以前的对话。打开一个对话，就能看到哪个请求用量最大、哪里出了错。想再用一次的请求可以直接复制。

对话中新建和修改的文件也都在这里。按空格键预览，或者拖到邮件和 Finder 中。

### 文档

<img src="docs/images/zh/docs.webp" alt="“文档”界面。反复出现的问题每个占一行，出现的日期标在 30 天的线上">

反复出现的问题按行排列，标出最近 30 天里哪几天出现过。点击 **[复制规则文本]**，粘贴到 `CLAUDE.md` 这样的文档里。之后同样的问题有没有再出现，它会告诉你。

### 菜单栏

<img src="docs/images/zh/menubar.webp" alt="从菜单栏打开的小窗口，显示今天的用量、使用限制和工作中的对话" width="384">

点一下菜单栏图标，就能看到今天的用量、使用限制和等你回答的对话。不必打开主窗口。Claude 等你回答时，还会发送通知。

### 开发者面板

<img src="docs/images/zh/code.webp" alt="“代码变更历史”面板，显示添加某一行的请求，以及修改前后的代码">

这些面板一开始是关闭的，请在设置中开启“开发者面板”。把一整行代码粘贴到“代码变更历史”，就能看到添加这一行的请求和 Claude 的回答。

“可减少的用量”会同时列出原因和减少的方法。另外还有“各 hook 和工具的时间与 token”。

### 主题

<img src="docs/images/zh/themes.webp" alt="用三种主题画出的同一天，从左到右是风景、石头、时钟">

同样的记录，可以选 **风景**、**石头** 或 **时钟** 来看。无论选哪一种，数字都一样。

## 记录不会离开这台 Mac

- 记录只保存在这台 Mac 的 `~/.spyglass/` 文件夹里。
- 只有在检查和下载新版本，以及下载所需工具时才会联网。不会发送你的记录。
- 开启用量收集后，Claude Code 收发的内容会经过这台 Mac 上的 Spyglass，再到达原来的目的地。
- Spyglass 不会自己去调用 Claude，所以不会增加你的用量。

## 使用前请了解

- 只能在 Mac 上使用。没有 Windows 版和 Linux 版。
- 也可以用浏览器查看。Mac 开机后先打开一次应用，再访问 `http://127.0.0.1:45277`。菜单栏、通知、用快捷键打开的小窗口、文件预览和拖放、亮度设置只能在应用中使用。
- 界面支持简体中文、英语、韩语和日语。一开始使用 Mac 的语言，可以在“主题和设置”中更改。
- 只能看 Claude Code 的记录。在 claude.ai 或 Claude 应用里的对话不会显示。
- 记录默认保留 30 天。
- 从连接之后的对话开始记录，在那之前的对话不会显示。
- 开启用量收集后，才会显示使用限制和准确的用量。
- 有新版本时会通知你，但不会自动安装。

## 卸载

1. 在设置（⌘,）的“连接”中展开“详情”，撤销连接。
2. 把下面这行粘贴到终端。
   ```bash
   brew uninstall --cask spyglass-app
   ```
3. 如果还想删除保存的记录，再执行下面这行。删除后无法恢复。
   ```bash
   rm -rf ~/.spyglass
   ```

## 了解更多

以下文档为韩语。

- [产品](docs/product/5.8/README.md)：为谁做、做什么
- [设计](docs/design/README.md)：颜色、布局、动效、主题
- [开发](docs/development/5.8/README.md)：每个功能是怎样实现的
- [服务器结构与收集方式](docs/architecture/index.md)

<details>
<summary><b>从源代码运行</b></summary>

需要 Bun 1.4 或更高版本。

```bash
git clone https://github.com/gmoon92/claude-spyglass.git
cd claude-spyglass
bun install
bun run dev            # 服务器（请保持这个终端打开）
bun run desktop:dev    # Mac 应用（在另一个终端中运行）
```

</details>

<details>
<summary><b>记录是怎样收集的</b></summary>

有两种方式，在设置的“连接”中开启或关闭。

- **事件收集（hook）**：接收 Claude Code 工作时发出的事件。对话、工具和错误都来自这里。
- **用量收集（代理，可选）**：让 `ANTHROPIC_BASE_URL` 指向这台 Mac 上的服务器。准确的用量和订阅的使用限制来自这里。

无论哪种方式，都会先显示 `~/.claude/settings.json` 或 Shell 设置文件中要改的地方，并备份原来的文件。连接后，请新开一个终端，重新启动 Claude Code。

</details>

<details>
<summary><b>设置文件</b></summary>

修改 `~/.spyglass/config/application.yml` 后，重新启动服务器。常用的值已经以注释的形式写在里面。如果设置了 `SPYGLASS_SERVER_PORT` 这样的环境变量，则以环境变量为准。

```yaml
spyglass:
  server:
    port: 45277          # 服务器和用量收集使用的端口
  storage:
    retention-days: 30   # 记录保留的天数
```

</details>
