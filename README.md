# Spyglass

**English** | [한국어](README_ko.md) | [日本語](README_ja.md) | [简体中文](README_zh.md) | [繁體中文](README_zh-TW.md)

**Spyglass is a Mac app that shows you, in pictures, how the work you gave Claude Code went.** Once you know where the usage went and where errors came up, you can ask better next time.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/en/today.webp">
  <img src="docs/images/en/today-light.webp" alt="The Today screen. Usage over the last 24 hours is drawn as mountains, and the five conversations that used the most each have their own color">
</picture>

*All names and numbers in these pictures are made up.*

## Why you might like it

**If you use Claude Code for anything**

- **Know where your usage goes.** See at a glance which conversation used how much today, and when.
- **Stop repeating yourself.** See the requests you keep making and the errors that keep coming back.
- **Find past requests and files.** Search by what you said, what Claude answered, or a file name.

**If you write code**

- **Find out why a line was written.** Paste one line of code to find the request that added it.
- **See where you could use less.** Spyglass points out files that were read again and command output that ran too long.
- **See what your hooks and MCP tools cost.** Check the time they take and the tokens they use.

## Install

You need a Mac, [Claude Code](https://code.claude.com/docs) and [Homebrew](https://brew.sh).

1. Paste this into Terminal. The second line lets Homebrew install the app from this repository. You only need it once.
   ```bash
   brew tap gmoon92/spyglass
   brew trust gmoon92/spyglass
   brew install --cask gmoon92/spyglass/spyglass-app
   ```
2. Open **Claude Spyglass** from your Applications folder.
3. Click **[Connect]**. You see what will change in your settings file first. Nothing changes until you click **[Apply]**.
4. Open a new terminal and send Claude Code a request. It shows up in Today right away.

If you have used Spyglass before, or you don't use Homebrew, read the [release notes](https://github.com/gmoon92/claude-spyglass/releases/latest) first.

## Take a look around

### Today

See the last 24 hours in one picture. The taller the mountain, the more you used that hour, and each conversation has its own color. A tree in bloom marks a request that created or edited a file. Click a mountain to see what you asked for at that time.

Click **[Play the day]** to watch the day unfold from the start, or drag “Now” to the left to go back to an earlier time. You can also compare your weekly limit with the same point in the previous period.

### Conversations

<img src="docs/images/en/talk.webp" alt="The Conversations screen. A list of conversations is on the left, and the usage of each request in the selected one is drawn on the right">

Search past conversations by request, answer or file name. Open one to see which request used the most and where errors happened. Copy any request you want to use again.

The files it created or edited are there too. Press Space to preview one, or drag it into an email or Finder.

### Docs

<img src="docs/images/en/docs.webp" alt="The Docs screen. Each recurring issue has its own line, with the days it happened marked across 30 days">

Each recurring issue gets one line across the last 30 days. Click **[Copy rule text]** and paste it into a document such as `CLAUDE.md`. Spyglass then tells you whether the issue came back.

### Menu bar

<img src="docs/images/en/menubar.webp" alt="The small window that opens from the menu bar, with today&#x27;s usage, limits and working conversations" width="384">

Click the menu bar icon to see today's usage, your limits and the conversations waiting for your answer. You don't have to open the main window. When Claude needs your answer, you get a notification too.

### Developer panels

<img src="docs/images/en/code.webp" alt="The Code change history panel, showing the request that added a line and the code before and after">

These are off at first. Turn on Developer panels in Settings. Paste one whole line of code into Code change history to see the request that added it and what Claude answered.

Usage you can reduce shows each cause and how to cut it. There is also Time and tokens by hook and tool.

### Themes

<img src="docs/images/en/themes.webp" alt="The same day in three themes. From left to right: Landscape, Stone and Clock">

See the same records as a **Landscape**, as **Stone** or as a **Clock**. The numbers are the same in all three.

## Your records stay on this Mac

- Records are kept only in `~/.spyglass/` on this Mac.
- Spyglass goes online only to check for and download new versions, and to download tools it needs. It never sends your records.
- If you turn on usage collection, what Claude Code sends and receives passes through Spyglass on this Mac on its way to where it was already going.
- Spyglass never calls Claude on its own, so it doesn't add to your usage.

## Good to know

- It runs on Mac only. There is no Windows or Linux app.
- You can also see the same screens in a browser. After you start your Mac, open the app once, then go to `http://127.0.0.1:45277`. The menu bar, notifications, and the small window you open with a keyboard shortcut are only in the app. You also need the app to preview files, drag and drop them, or adjust the brightness.
- It comes in English, Korean, Japanese and Chinese. It starts in your Mac's language, and you can change that in Settings.
- It reads Claude Code records only. Conversations on claude.ai or in the Claude app don't appear.
- Records are kept for 30 days by default.
- Recording starts when you connect. Conversations from before that don't appear.
- Limits and exact usage appear only when usage collection is on.
- It tells you when a new version is out, but never installs it on its own.

## Uninstall

1. In Settings (⌘,), go to Connection, open Details and undo the connection.
2. Paste this into Terminal.
   ```bash
   brew uninstall --cask spyglass-app
   ```
3. To delete your records as well, run this line too. Deleted records can't be recovered.
   ```bash
   rm -rf ~/.spyglass
   ```

## Learn more

These documents are in Korean.

- [Product](docs/product/5.8/README.md): who it is for and what we are building
- [Design](docs/design/README.md): color, layout, motion and themes
- [Development](docs/development/5.8/README.md): how each feature is built
- [Server structure and how records are collected](docs/architecture/index.md)

<details>
<summary><b>Run from source</b></summary>

You need Bun 1.4 or later.

```bash
git clone https://github.com/gmoon92/claude-spyglass.git
cd claude-spyglass
bun install
bun run dev            # the server (keep this terminal open)
bun run desktop:dev    # the Mac app, in another terminal
```

</details>

<details>
<summary><b>How records are collected</b></summary>

There are two ways. Turn them on and off under Connection in Settings.

- **Event collection (hooks)** receives the events Claude Code sends as it works. Conversations, tools and errors come from here.
- **Usage collection (proxy, optional)** points `ANTHROPIC_BASE_URL` at the server on this Mac. Exact usage and subscription limits come from here.

Either way, you first see what will change in `~/.claude/settings.json` or your shell profile, and the original file is backed up. After connecting, open a new terminal and restart Claude Code.

</details>

<details>
<summary><b>Settings file</b></summary>

Edit `~/.spyglass/config/application.yml`, then restart the server. The values worth changing are already there as comments. Environment variables such as `SPYGLASS_SERVER_PORT` take priority over the file.

```yaml
spyglass:
  server:
    port: 45277          # used by the server and usage collection
  storage:
    retention-days: 30   # how many days to keep records
```

</details>
