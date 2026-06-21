# @quiverdepin/mcp

Model Context Protocol (MCP) server for **Quiver**. Gives any MCP-capable agent
(Hermes, Claude Desktop, Cursor, Windsurf, …) live access to Quiver's GPU
routing layer — the price index, best-path routing, provider comparison and cost
estimates — as native tools. No GPU or wallet required; it wraps the live
`api.quivergpu.com` REST API.

## Tools

| Tool | What it does |
|---|---|
| `quiver_stats` | Aggregated price-index stats (counts by provider/class/region, cheapest offers) |
| `quiver_index` | List live GPU offers across providers (filter by source/gpuClass/region) |
| `quiver_route` | Best-path (cheapest matching) provider for a job spec |
| `quiver_compare_providers` | Best path vs most expensive — savings in USD and % |
| `quiver_estimate_cost` | Price preview for a spec (no escrow) |

## Build

```bash
npm install
npm run build
```

## Proof of work (no agent needed)

Use the official MCP Inspector to connect, list the tools and call them with live data:

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

Open the inspector, pick `quiver_stats` → run → you get real index data
(`totalOffers`, `bySource`, cheapest offers). Try `quiver_route` with
`gpuClass: "H100", durationHours: 1`.

## Use it in an agent

### Claude Desktop / Cursor (JSON config)

```json
{
  "mcpServers": {
    "quiver": {
      "command": "node",
      "args": ["/absolute/path/to/quiver-sdk/mcp/dist/index.js"]
    }
  }
}
```

### Hermes Agent

Hermes supports MCP servers — add Quiver as an MCP server pointing at
`node /absolute/path/to/quiver-sdk/mcp/dist/index.js` (see Hermes → MCP
Integration). Then ask in natural language, e.g. *"find the cheapest H100 and
estimate 1 hour"* — the agent calls Quiver's tools and returns live data.

## Config

- `QUIVER_API_URL` — override the API base (default `https://api.quivergpu.com`).

MIT
