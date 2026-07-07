# ChatGPT Task Scheduler Prototype (Node.js port)

A Node.js port of the [Python reference implementation](../answers/), built with the
official [`@modelcontextprotocol/sdk`](https://www.npmjs.com/package/@modelcontextprotocol/sdk)
and Node's built-in [`node:sqlite`](https://nodejs.org/api/sqlite.html) module (no native
dependencies to compile).

## Key Design Decisions

1. **Watcher + Queue + Worker** — decoupled architecture: an interval-based watcher scans
   the DB for due jobs and pushes their IDs onto an in-memory async queue; a worker loop
   pulls from the queue and executes independently (simulates SQS for the prototype)
2. **Time Bucket Partitioning** — jobs are partitioned by hour (`YYYYMMDDHH`); the watcher
   scans `time_bucket <= current_bucket` (a bounded index range) rather than an unbounded
   `scheduled_at <= now` full-table scan
3. **MCP Tool Registry Pattern** — `TOOL_REGISTRY` dict routes tool calls to handlers
   instead of an if-else chain
4. **Namespace + Action Verb Naming** — `task.create`, `task.status`, etc. for better LLM
   tool selection accuracy

## MCP Tools

| Tool | Description |
|------|-------------|
| `task.create` | Schedule a new task for future execution |
| `task.list` | List all scheduled tasks |
| `task.status` | Get the status of a scheduled task |
| `task.cancel` | Cancel a scheduled task |

## Setup

```bash
npm install
```

## Verify with mcp-inspector (recommended first)

`mcp-inspector` is the official MCP testing GUI — no Claude needed. Requires Node.js.

```bash
npx @modelcontextprotocol/inspector node app/mcp_server.js
```

This opens a browser UI (usually `http://localhost:5173`). Steps:

1. Click **Connect** — should show 4 tools listed
2. Click **task.create** -> fill in `description` and `scheduled_at` (ISO 8601, e.g.
   `2026-05-03T10:00:00`, or a past time like `2025-01-01T00:00:00` to see it complete
   immediately) -> **Run Tool** -> see `{"job_id": 1, ...}`
3. Wait ~10 seconds, then **task.status** -> `job_id: 1` -> status should now be
   `"completed"`
4. **task.create** with a future time (`2099-12-31T00:00:00`) -> get `job_id: 2`
5. **task.cancel** -> `job_id: 2` -> status `"cancelled"`
6. **task.list** -> see all jobs

You can also drive it headlessly with the inspector's CLI mode, e.g.:

```bash
npx @modelcontextprotocol/inspector --cli node app/mcp_server.js --method tools/list
npx @modelcontextprotocol/inspector --cli node app/mcp_server.js --method tools/call \
  --tool-name task.create \
  --tool-arg description="Summarize tech news" \
  --tool-arg scheduled_at="2025-01-01T00:00:00"
```

## Connect to Claude Desktop

Edit Claude Desktop's config file:

| OS | Path |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |
| Linux | `~/.config/Claude/claude_desktop_config.json` |

Add this entry (use **absolute paths**):

```json
{
  "mcpServers": {
    "task-scheduler-node": {
      "command": "node",
      "args": ["/absolute/path/to/node/app/mcp_server.js"],
      "cwd": "/absolute/path/to/node"
    }
  }
}
```

Then **fully quit and restart** Claude Desktop. You should see a 🔨 icon in the chat
input — click to verify the 4 tools appear.

## Connect to Claude Code

```bash
claude mcp add task-scheduler-node node app/mcp_server.js
```

(Run from inside `node/` so `cwd` resolves correctly, or pass `--cwd`.)

## Project Structure

```
app/
├── mcp_server.js   # Tool handlers + tool definitions + registry + MCP entry point
├── scheduler.js    # Watcher (time bucket scan) + worker + in-memory async queue
├── models.js       # Row <-> object mapping, naive-UTC ISO datetime helpers
└── database.js     # node:sqlite connection + schema init
```

## Troubleshooting

- **`mcp-inspector` shows "failed to connect"** — run `node app/mcp_server.js` directly
  first (it should hang waiting on stdin — that's correct for a stdio server, Ctrl+C to
  stop). Fix any import/DB errors before retrying the inspector.
- **`stdio` log noise** — MCP uses stdout for protocol messages. Never `console.log()` in
  this codebase; use `console.error()` (stderr) for diagnostics. `node:sqlite`'s
  experimental warning already goes to stderr, so it won't break the protocol.
