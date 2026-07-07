#!/usr/bin/env node
/**
 * MCP server for the task scheduler.
 *
 * Run as a stdio MCP server:
 *   node app/mcp_server.js
 *
 * Or test with the inspector:
 *   npx @modelcontextprotocol/inspector node app/mcp_server.js
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { db, initDb } from "./database.js";
import { parseIso, rowToJob, utcNowIso } from "./models.js";
import { getTimeBucket, startScheduler } from "./scheduler.js";

// ===================================================================
// Tool handlers — pure business logic, take the query args directly
// ===================================================================

function handleCreateTask({ description, scheduled_at }) {
  const dt = parseIso(scheduled_at);
  const bucket = getTimeBucket(dt);
  const now = utcNowIso();

  const stmt = db.prepare(`
    INSERT INTO jobs (time_bucket, description, scheduled_at, status, created_at, updated_at)
    VALUES (?, ?, ?, 'pending', ?, ?)
  `);
  const info = stmt.run(bucket, description, scheduled_at, now, now);

  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(info.lastInsertRowid);
  return { job_id: job.id, status: job.status, scheduled_at: job.scheduled_at };
}

function handleGetStatus({ job_id }) {
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(job_id);
  if (!job) return { error: `Job ${job_id} not found` };
  const j = rowToJob(job);
  return {
    job_id: j.job_id,
    description: j.description,
    status: j.status,
    scheduled_at: j.scheduled_at,
    result: j.result,
  };
}

function handleListTasks() {
  const jobs = db.prepare("SELECT * FROM jobs ORDER BY scheduled_at DESC").all();
  return {
    jobs: jobs.map((j) => ({
      job_id: j.id,
      description: j.description,
      status: j.status,
      scheduled_at: j.scheduled_at,
    })),
  };
}

function handleCancelTask({ job_id }) {
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(job_id);
  if (!job) return { error: `Job ${job_id} not found` };
  if (job.status === "completed" || job.status === "failed") {
    return { error: `Cannot cancel job in '${job.status}' state` };
  }
  db.prepare("UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE id = ?").run(
    utcNowIso(),
    job_id
  );
  return { job_id, status: "cancelled" };
}

// ===================================================================
// Tool definitions — what Claude / MCP client sees
// ===================================================================

const TOOL_DEFINITIONS = [
  {
    name: "task.create",
    description: "Schedule a new task for future execution",
    inputSchema: {
      type: "object",
      properties: {
        description: {
          type: "string",
          description: "What the task should do",
        },
        scheduled_at: {
          type: "string",
          format: "date-time",
          description: "When to run, ISO 8601 format (e.g. 2026-05-03T10:00:00)",
        },
      },
      required: ["description", "scheduled_at"],
    },
  },
  {
    name: "task.list",
    description: "List all scheduled tasks",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "task.status",
    description: "Get the status of a scheduled task by job_id",
    inputSchema: {
      type: "object",
      properties: {
        job_id: { type: "integer", description: "The job ID returned by task.create" },
      },
      required: ["job_id"],
    },
  },
  {
    name: "task.cancel",
    description: "Cancel a scheduled task that hasn't completed yet",
    inputSchema: {
      type: "object",
      properties: {
        job_id: { type: "integer", description: "The job ID to cancel" },
      },
      required: ["job_id"],
    },
  },
];

// ===================================================================
// Registry pattern — name to handler dispatch
// ===================================================================

const TOOL_REGISTRY = {
  "task.create": handleCreateTask,
  "task.list": handleListTasks,
  "task.status": handleGetStatus,
  "task.cancel": handleCancelTask,
};

function routeToolCall(toolName, args) {
  const handler = TOOL_REGISTRY[toolName];
  if (!handler) return { error: `Unknown tool: ${toolName}` };
  return handler(args ?? {});
}

// ===================================================================
// MCP server wiring
// ===================================================================

const server = new Server(
  { name: "task-scheduler", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOL_DEFINITIONS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const result = routeToolCall(name, args);
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
  };
});

// ===================================================================
// Entry point — `node app/mcp_server.js`
// ===================================================================

async function main() {
  initDb();
  startScheduler();

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
