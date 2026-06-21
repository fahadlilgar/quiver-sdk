#!/usr/bin/env node
/**
 * Quiver CLI — best-path GPU routing, live price index, provider comparison and
 * OpenAI-compatible chat, straight from your terminal. Wraps the live Quiver API.
 *
 * Configure QUIVER_API_URL to point elsewhere (default: production).
 */
import { Command } from "commander";

const BASE_URL = (process.env.QUIVER_API_URL || "https://api.quivergpu.com").replace(/\/$/, "");

// Minimal ANSI helpers (no extra deps).
const c = {
  green: (s: string | number) => `\x1b[32m${s}\x1b[0m`,
  dim: (s: string | number) => `\x1b[2m${s}\x1b[0m`,
  bold: (s: string | number) => `\x1b[1m${s}\x1b[0m`,
  red: (s: string | number) => `\x1b[31m${s}\x1b[0m`,
};

async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE_URL + path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`API ${res.status}: ${data?.error ?? res.statusText}`);
  return data as T;
}

function fail(e: unknown): never {
  console.error(c.red("✗ " + (e instanceof Error ? e.message : String(e))));
  process.exit(1);
}

const program = new Command();
program
  .name("quiver")
  .description("Quiver CLI — best-path routing for decentralized GPU compute")
  .version("0.1.0");

program
  .command("stats")
  .description("Aggregated GPU price-index stats")
  .action(async () => {
    try {
      const s = await api("/stats");
      console.log(c.bold(`Quiver index — ${c.green(s.totalOffers)} live GPU offers`));
      console.log(c.dim("by source:  ") + Object.entries(s.bySource).map(([k, v]) => `${k}:${v}`).join("   "));
      const ch = s.cheapestOffers?.[0];
      if (ch) console.log(c.dim("cheapest:   ") + `${ch.gpuClass} ${c.green("$" + ch.pricePerHourUsd.toFixed(4))}/hr (${ch.source})`);
    } catch (e) { fail(e); }
  });

program
  .command("index")
  .description("List live GPU offers")
  .option("--gpu <class>", "filter by GPU class (e.g. H100)")
  .option("--source <source>", "akash | ionet | nosana")
  .option("--region <region>", "US | EU | ASIA | OTHER")
  .option("-n, --limit <n>", "max rows", "20")
  .action(async (opts) => {
    try {
      const qs = new URLSearchParams();
      if (opts.gpu) qs.set("gpuClass", opts.gpu);
      if (opts.source) qs.set("source", opts.source);
      if (opts.region) qs.set("region", opts.region);
      const r = await api(`/index${qs.toString() ? `?${qs}` : ""}`);
      const rows = [...r.offers].sort((a: any, b: any) => a.pricePerHourUsd - b.pricePerHourUsd).slice(0, Number(opts.limit));
      console.log(c.bold(`${r.count} offers`) + c.dim(`  (showing ${rows.length})`));
      console.log(c.dim("GPU".padEnd(11) + "PROVIDER".padEnd(9) + "REGION".padEnd(7) + "PRICE/HR".padEnd(11) + "AVAIL"));
      for (const o of rows) {
        console.log(
          o.gpuClass.padEnd(11) + o.source.padEnd(9) + o.region.padEnd(7) +
          c.green(("$" + o.pricePerHourUsd.toFixed(4)).padEnd(11)) + String(o.availableCount)
        );
      }
    } catch (e) { fail(e); }
  });

program
  .command("route")
  .description("Best-path provider for a job spec")
  .requiredOption("--gpu <class>", "GPU class, e.g. H100")
  .option("--hours <n>", "duration in hours", "1")
  .option("--region <region>", "US | EU | ASIA | OTHER")
  .option("--reliability <0-1>", "minimum reliability floor")
  .action(async (opts) => {
    try {
      const body: any = { gpuClass: opts.gpu, durationHours: Number(opts.hours) };
      if (opts.region) body.region = opts.region;
      if (opts.reliability) body.reliabilityFloor = Number(opts.reliability);
      const r = await api("/route", { method: "POST", body: JSON.stringify(body) });
      console.log(c.bold("Best path:  ") + c.green(`${r.offer.source} · ${r.offer.gpuClass}`));
      console.log(`  price     ${c.green("$" + r.offer.pricePerHourUsd.toFixed(4))}/hr`);
      console.log(`  total     ${c.green("$" + r.estimatedTotalUsd.toFixed(4))}  for ${opts.hours}h`);
      console.log(c.dim(`  region ${r.offer.region} · reputation ${r.offer.reputationScore}/100`));
    } catch (e) { fail(e); }
  });

program
  .command("compare")
  .description("Compare routes — best-path savings vs the most expensive option")
  .requiredOption("--gpu <class>", "GPU class, e.g. H100")
  .option("--hours <n>", "duration in hours", "1")
  .option("-n, --limit <n>", "candidate routes", "5")
  .action(async (opts) => {
    try {
      const r = await api("/route/top", {
        method: "POST",
        body: JSON.stringify({ gpuClass: opts.gpu, durationHours: Number(opts.hours), limit: Number(opts.limit) }),
      });
      const results: any[] = r.results ?? [];
      if (!results.length) throw new Error("No routes for the given spec");
      const sorted = [...results].sort((a, b) => a.estimatedTotalUsd - b.estimatedTotalUsd);
      const cheap = sorted[0].estimatedTotalUsd;
      const dear = sorted[sorted.length - 1].estimatedTotalUsd;
      const pct = dear > 0 ? (((dear - cheap) / dear) * 100).toFixed(1) : "0";
      console.log(c.bold("Candidates (cheapest first):"));
      sorted.forEach((x, i) =>
        console.log(`  ${i + 1}. ${x.offer.source.padEnd(8)} ${x.offer.gpuClass.padEnd(9)} ${c.green("$" + x.estimatedTotalUsd.toFixed(4))}`)
      );
      console.log(c.green(`\nBest path saves $${(dear - cheap).toFixed(4)} (${pct}%) vs the most expensive.`));
    } catch (e) { fail(e); }
  });

program
  .command("chat")
  .description("Chat with a model running on a Quiver GPU (OpenAI-compatible)")
  .argument("<prompt...>", "your message")
  .option("--model <model>", "model name", "llama3.1:8b")
  .action(async (promptParts: string[], opts) => {
    try {
      const prompt = promptParts.join(" ");
      const r = await api("/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: opts.model, messages: [{ role: "user", content: prompt }], stream: false }),
      });
      const msg = r.choices?.[0]?.message?.content ?? JSON.stringify(r);
      console.log(c.green(`${opts.model}: `) + msg);
    } catch (e) { fail(e); }
  });

program.parseAsync().catch(fail);
