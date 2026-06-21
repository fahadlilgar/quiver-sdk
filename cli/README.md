# @quiverdepin/cli

Quiver from your terminal — best-path GPU routing, the live price index, provider
comparison and OpenAI-compatible chat. Wraps the live `api.quivergpu.com` API.
No GPU or wallet required.

## Install / build

```bash
npm install
npm run build
# optional: make `quiver` available everywhere
npm link
```

Or run without installing:

```bash
npx @quiverdepin/cli stats
```

## Commands

```bash
quiver stats                              # market overview (offers, providers, cheapest)
quiver index --gpu H100 -n 10             # list live offers (filterable)
quiver route --gpu H100 --hours 1         # best-path provider for a spec
quiver compare --gpu H100 --hours 1       # best path savings vs most expensive
quiver chat "Explain DePIN in one line"   # chat on a Quiver GPU (OpenAI-compatible)
```

Example:

```text
$ quiver compare --gpu H100 --hours 1
Candidates (cheapest first):
  1. nosana   H100      $0.1153
  2. akash    H100      $0.4000
  3. akash    H100      $0.4000

Best path saves $0.2847 (71.2%) vs the most expensive.
```

## Config

- `QUIVER_API_URL` — override the API base (default `https://api.quivergpu.com`).

MIT
