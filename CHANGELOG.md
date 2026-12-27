# Changelog

## 1.0.0 (2026-12-27)

First stable release. Includes the breaking changes from #30 and #34.

### Upgrade from 0.2.0

- Raw HTML is omitted from scrape output by default (#30). Bright Data
  `scrape` records no longer include `page_html`, or any other raw-HTML field,
  unless `--include-markup`, `SERP_AXI_INCLUDE_MARKUP=1`, or
  `"includeMarkup": true` in the config file (read on the Bright Data path
  only) asks for it. Omitted fields are named in `markupOmitted`; a record whose
  only text is HTML keeps that field, cut to the cap. The character caps default
  to 1,200 characters per page and 50,000 with `--full`.
- Ladder protocol is now 4 (#34): the parent and child must both speak protocol
  4, and protocol 3 children are refused at the ready handshake. Reinstall any
  `ladder-cli` outside the npm package from the same revision as serp-axi.
- Every provider response is bounded by a decoded-byte cap (#34), default
  67,108,864 bytes (64 MiB): `--max-response-bytes`,
  `SERP_AXI_MAX_RESPONSE_BYTES`, or the `maxResponseBytes` config key (the
  config key is read for `scrape` and `search --provider searxng`; other search
  providers ignore the config file). A body over the cap fails the run instead
  of returning partial content. An error response quoted in a CLI message
  stays bounded to 64 KiB.
- The npm package carries `ladder-cli`'s launcher, Python source, and
  `uv.lock` (#35). `--ladder` needs `uv` on `PATH` and builds a cached
  environment from the lockfile under `$XDG_CACHE_HOME/serp-axi/` (else
  `~/.cache/serp-axi/`), holding rung 1's base dependencies only. Browser
  rungs need the `browsers` extra in an environment pointed to by
  `SERP_AXI_LADDER_BIN`. This project's `ladder-cli` is bundled in the npm
  package and is not installed from PyPI; no `pip install` is needed.

### Scrape and character limits

- `--max-chars`, `SERP_AXI_MAX_CHARS`, and `maxChars` configure the normal
  scrape cap (default 1,200); `--full-max-chars`, `SERP_AXI_FULL_MAX_CHARS`,
  and `fullMaxChars` configure the `--full` cap (default 50,000). Precedence is
  flag, env, config, default; only the winning source is validated.
- `--max-chars` with `--full` and `--full-max-chars` without `--full` are usage
  errors. A `--full` run never reads the normal cap, so a bad
  `SERP_AXI_MAX_CHARS` cannot fail it.
- Every scrape path reads the config file once its input checks pass.
- `--include-markup` keeps raw-HTML fields; omitted fields appear in
  `markupOmitted`, and `help` gives a rerun command. Character caps apply after
  the omission, and truncation avoids splitting a surrogate pair.

### Ladder

- The npm package's launcher runs a repo checkout's `ladder-cli/.venv` when
  present, otherwise syncs a cache keyed by the `uv.lock` checksum; it says
  plainly when `uv` is missing.
- Protocol 4 adds a required `maxResponseBytes` request field; the ladder HTTP
  rung stops its body read at that cap, the parent bounds the response line,
  and multibyte stdout chunks are decoded intact.
- `scrapeBrightData` no longer sends the character cap as `limit_per_input`,
  which Bright Data defines as a record count.

### Search, build, and tests

- SearXNG, character-cap, response-cap, and ladder axis settings share one
  option resolver, with help examples naming the source of a bad value.
- ast-grep rules fail on response reads that skip the byte bound;
  `npm run test:hostile-env` reruns shell-sensitive tests with poisoned
  environment settings.
- `npm run check` covers typecheck, guards, Node tests, hostile-env Node
  tests, Python tests, and the named mutation gate; `prepublishOnly` runs
  `check` then `build`.
- Release notes: 0.2.0 was published manually because the release-please
  credential was invalid. See the README's Publishing section.

## 0.2.0 (2026-11-01)

First public release. The package name `serp-axi` and this version are the
first artifacts published to npm.

### Search

- SearXNG provider, now the default: free search against a local instance,
  with per-engine counts, a `status` field, and a documented precedence chain
  for endpoint, engines, and timeout (`--searxng-url`, then
  `SERP_AXI_SEARXNG_URL`, then the config file, then the default).
- Serper provider for Google Search results.
- Bright Data provider for search, and for batch scraping with NDJSON
  response parsing checked against a golden fixture.
- Kagi provider: session-token authentication against the server-rendered
  HTML endpoint, with a saved-SERP test fixture.

### Scrape and the fetch escalation ladder

- `scrape` with `--ladder` sends the full ladder request schema and escalates
  only as far as a page requires.
- Ladder rungs 1 to 4 are live: HTTP, Camoufox, zendriver with Cloudflare
  handling, and headed zendriver. Rung 5's audio solve is not wired.
- Rung 1 keeps its own Netscape session jars, separate from the filtered
  browser cookie jars used by the zendriver rungs. Jar filtering refuses a
  cookie scope it cannot determine and stops a public suffix from being
  treated as a base domain.
- Extracted text is whitespace-normalized, and page links come back in
  document order with their anchor text, capped at 200.
- `LADDER_ZENDRIVER_SANDBOX=0` opts the CDP rungs out of Chrome's sandbox.

### Output and CLI

- TOON 4.1.1 output, with `--fields` projection and a decode one-liner in
  help text.
- Structured errors with stable exit codes, and a config file read from
  `$XDG_CONFIG_HOME/serp-axi/config.json`.

### Build and CI

- mise pins Node, Python, and uv; npm scripts cover typecheck, Node tests,
  Python tests, and a named mutation gate.
- The mutation gate runs behind Bubblewrap, and CI installs Bubblewrap and
  relaxes the AppArmor setting that blocks unprivileged user namespaces.

### Release

- release-please workflow with an npm publish job using trusted publishing
  (OIDC). 0.2.0 was published manually from an authenticated local session
  because the release-please credential was invalid. See the README's
  Publishing section.
