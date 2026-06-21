#!/usr/bin/env node
/**
 * Quiver MCP server — exposes the live Quiver GPU routing API as Model Context
 * Protocol tools, so any MCP-capable agent (Hermes, Claude Desktop, Cursor, …)
 * can query the GPU price index, compute best-path routes and estimate costs.
 *
 * Transport: stdio. Configure QUIVER_API_URL to point elsewhere (default prod).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE_URL = (process.env.QUIVER_API_URL || "https://api.quivergpu.com").replace(/\/$/, "");

async function api(path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(BASE_URL + path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data as { error?: string })?.error ?? res.statusText;
    throw new Error(`Quiver API ${res.status}: ${msg}`);
  }
  return data;
}

function asText(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

const REGION = z.enum(["US", "EU", "ASIA", "OTHER"]);

const server = new McpServer({ name: "quiver", version: "0.1.0" });

server.tool(
  "quiver_stats",
  "Aggregated stats of the live Quiver GPU price index: total offers, counts by provider/class/region, and the cheapest offers.",
  {},
  async () => asText(await api("/stats"))
);

server.tool(
  "quiver_index",
  "List live GPU offers across all providers (akash, ionet, nosana). Optional filters by source, GPU class and region.",
  {
    source: z.enum(["akash", "ionet", "nosana"]).optional(),
    gpuClass: z.string().optional().describe('e.g. "H100", "A100", "RTX4090"'),
    region: REGION.optional(),
  },
  async (args) => {
    const entries = Object.entries(args).filter(([, v]) => v != null) as [string, string][];
    const qs = entries.length ? `?${new URLSearchParams(entries).toString()}` : "";
    return asText(await api(`/index${qs}`));
  }
);

server.tool(
  "quiver_route",
  "Find the best-path (cheapest matching) GPU provider for a job spec.",
  {
    gpuClass: z.string().describe('e.g. "H100", "A100", "RTX4090"'),
    durationHours: z.number().positive(),
    region: REGION.optional(),
    reliabilityFloor: z.number().min(0).max(1).optional(),
  },
  async (args) => asText(await api("/route", { method: "POST", body: JSON.stringify(args) }))
);

server.tool(
  "quiver_compare_providers",
  "Compare the top candidate routes for a spec and quantify how much the best path saves vs the most expensive option (USD and %).",
  {
    gpuClass: z.string(),
    durationHours: z.number().positive(),
    limit: z.number().int().positive().optional(),
  },
  async ({ gpuClass, durationHours, limit }) => {
    const body = { gpuClass, durationHours, limit: limit ?? 5 };
    const r = (await api("/route/top", { method: "POST", body: JSON.stringify(body) })) as {
      results?: Array<{ estimatedTotalUsd: number }>;
    };
    const results = r.results ?? [];
    if (!results.length) throw new Error("No routes found for the given spec");
    const sorted = [...results].sort((a, b) => a.estimatedTotalUsd - b.estimatedTotalUsd);
    const cheapestUsd = sorted[0].estimatedTotalUsd;
    const mostExpensiveUsd = sorted[sorted.length - 1].estimatedTotalUsd;
    const savingsUsd = Number((mostExpensiveUsd - cheapestUsd).toFixed(6));
    const savingsPct =
      mostExpensiveUsd > 0
        ? Number((((mostExpensiveUsd - cheapestUsd) / mostExpensiveUsd) * 100).toFixed(2))
        : 0;
    return asText({
      best: sorted[0],
      alternatives: sorted.slice(1),
      cheapestUsd,
      mostExpensiveUsd,
      savingsUsd,
      savingsPct,
    });
  }
);

server.tool(
  "quiver_estimate_cost",
  "Estimate a job's cost (best provider + price breakdown) without escrowing anything on-chain.",
  {
    gpuClass: z.string(),
    durationHours: z.number().positive(),
    region: REGION.optional(),
  },
  async (args) => {
    const r = (await api("/route", { method: "POST", body: JSON.stringify(args) })) as {
      offer: { source: string; gpuClass: string; region: string; pricePerHourUsd: number };
      estimatedTotalUsd: number;
    };
    return asText({
      provider: r.offer.source,
      gpuClass: r.offer.gpuClass,
      region: r.offer.region,
      pricePerHourUsd: r.offer.pricePerHourUsd,
      durationHours: args.durationHours,
      estimatedTotalUsd: r.estimatedTotalUsd,
    });
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`Quiver MCP server running (stdio) → ${BASE_URL}`);
