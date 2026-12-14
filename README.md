# T3 Canvas

A design canvas for [T3 Code](https://github.com/pingdotgg/t3code): the agent publishes an HTML page, you see it in a pane beside the chat, pin comments on it, and send them back into the conversation.

It uses T3 Code's own extension points and changes none of its code:

- **Custom frontend** (desktop: View → Use Custom Frontend…). The build here is T3 Code's own web app, built untouched from the release tag that matches your installed app, with the canvas pane added to its `index.html`.
- **MCP server** (Settings → Tools). The agent publishes and revises canvases and reads your comments. It's also an [MCP App](https://github.com/modelcontextprotocol/ext-apps), so the web app and mobile show a canvas card in the chat even without the custom frontend.

```
packages/
  canvas-mcp/    MCP server (stdio) + local HTTP API the pane talks to
  canvas-ui/     React UI: the side pane and the in-chat MCP App viewer
  canvas-shell/  Builds the custom frontend folder
t3code-version   T3 Code release tag to build the frontend from
```

## Setup

Requirements: Node 22.18+, pnpm, git, and [Vite+](https://viteplus.dev/guide/) (`vp`, used to build T3 Code itself).

```sh
pnpm i
echo v0.1.16 > t3code-version   # match About T3 Code in your desktop app
pnpm build
```

The first build clones T3 Code at that tag into `.t3code/` and builds its web app, which takes a few minutes. Later builds reuse it.

1. **Add the MCP server.** In T3 Code, Settings → Tools → add a server, or put this in `~/.t3/userdata/settings.json`:

   ```json
   {
     "mcpServers": {
       "canvas": { "command": "node", "args": ["/absolute/path/to/this/repo/packages/canvas-mcp/dist/server.js"] }
     }
   }
   ```

   New agent sessions pick it up.

2. **Use the custom frontend.** In the desktop app, View → Use Custom Frontend… → Browse… → choose `out/frontend` → Trust and Use. View → Restore Bundled Frontend switches back.

## Using it

Ask the agent for a design, for example "Mock up a pricing page as a canvas." It calls `canvas_publish`, and the pane opens on the right.

- **Comment** turns on pin mode. Click any element on the canvas, type, and press Add comment (⌘/Ctrl+Enter).
- **Send to chat** puts your unsent comments into the thread's composer using T3 Code's thread prompt link. Read it over and press Enter.
- The agent revises with `canvas_update`. The pane follows the new version, and open comments carry over to it. Comments the agent resolves drop off the list (Show resolved brings them back).
- The version menu shows earlier versions. The canvas menu switches between canvases in this thread and others.
- Drag the pane's left edge to resize it. The Canvas tab on the right edge reopens it.

Agent tools: `canvas_publish`, `canvas_update`, `canvas_list`, `canvas_read_comments`, `canvas_resolve_comments`. The viewer also uses `canvas_get` and `canvas_comment`, which are marked app-only.

## Updating T3 Code

When the desktop app updates, put the new version in `t3code-version` and run `pnpm build`. The window reloads when the new `index.html` lands. If T3 Code's `index.html` ever changes shape so the pane can't be injected, the build stops with an error instead of producing a broken frontend.

For pane development, `pnpm dev:pane` rebuilds the pane on save and refreshes `out/frontend`.

## How it fits together

- Canvases and comments live in `~/.t3-canvas` (`CANVAS_HOME` overrides it). Each agent session starts its own MCP process. The first one also serves a small HTTP API on `127.0.0.1:4821` (`CANVAS_PORT`), and the others take over if it exits.
- The pane runs in the same page as the stock app. It shrinks `#root` while open, reads the current thread from the URL, loads canvases from the HTTP API, and gets live updates over server-sent events.
- Canvas pages load in an iframe with a small injected script that turns clicks into anchors (a CSS selector, the element's text and a point inside it) and draws the pins.
- A canvas belongs to a thread when the agent's MCP process sees `T3CODE_THREAD_ID`. When it doesn't, the canvas shows under Recent for every thread.

## Limits

- The pane is desktop only (and any browser build you make the same way). app.t3.codes and mobile get the in-chat MCP App card instead, which needs a provider that renders MCP Apps (Claude Code 2.1.301+ or Codex).
- The pane reaches the canvas server on `127.0.0.1`, so it works when the agent runs on the same machine as the desktop app. For a remote environment, point the pane at a reachable address with the ⚙ button.
- Send to chat fills the composer and doesn't send by itself, because T3 Code's prompt links never auto-send.
- A custom frontend runs with your desktop app's permissions. Only use a build you made from this repo.
