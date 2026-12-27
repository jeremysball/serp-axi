# serp-axi

An [AXI](https://github.com/kunchenguid/axi)-compliant CLI for real Google
Search results and page-scrape text extraction, built for agents that call
tools through shell execution rather than a browser.

## Install

```
npm install -g serp-axi
```

Confirms it's on `PATH`:

```
serp-axi --version
```

The free `--ladder` scrape path also needs [uv](https://docs.astral.sh/uv/getting-started/installation/)
on `PATH`. On a clean `PATH`, the registry's `serp-axi@0.2.0` lacks `ladder-cli`'s
Python source, launcher, and `uv.lock`, so `--ladder` from that install fails
with `ladder binary not found`. Builds that include #35 carry those files; to
install one from a `main` checkout, run
`npm ci && npm run build && npm install -g "$(npm pack --silent)"`.

The first `--ladder` run has uv build an environment from that lockfile under
`$XDG_CACHE_HOME/serp-axi/` (else `~/.cache/serp-axi/`), and later runs reuse
it. Nothing comes from PyPI under the `ladder-cli` name, and no `pip install`
is needed. That environment holds rung 1 only; see
[the ladder section](#in-progress-scraping-escalation-ladder) for the browser rungs.

## Quickstart

Search for free through a SearXNG instance. No API key, no provider flag:

```
serp-axi search "site:example.com pricing"
```

The default endpoint is `http://127.0.0.1:8888`; override it with
`--searxng-url` or `SERP_AXI_SEARXNG_URL`.

Search Google directly, or read a result in full, through a paid provider:

```
export SERPER_API_KEY=<your key>
serp-axi search "climate policy" --provider serper
serp-axi scrape https://example.com/article
```

## Upgrading from 0.2.0

1.0.0 has two breaking defaults:

- Raw HTML is omitted from scrape output unless `--include-markup`,
  `SERP_AXI_INCLUDE_MARKUP=1`, or `"includeMarkup": true` in the Bright Data
  config asks for it. Omitted fields are named in `markupOmitted`.
- Ladder protocol is now 4. Reinstall any `ladder-cli` outside the npm package
  from the same revision as 1.0.0; protocol 3 children are refused at the ready
  handshake.

Character caps default to 1,200 characters per page, or 50,000 with `--full`;
provider responses are bounded to 64 MiB decoded bytes. The caps and
`--max-response-bytes` can be set by flag, environment variable, or config
file; the `maxResponseBytes` config key is read by `scrape` and
`search --provider searxng` only (other search providers ignore the config
file). The 1.0.0 npm package carries `ladder-cli`'s launcher, Python source,
and `uv.lock`; this project's `ladder-cli` is bundled, not installed from
PyPI. `--ladder` needs `uv` on `PATH` and builds a cached environment under
`$XDG_CACHE_HOME/serp-axi/` (rung 1 only; see
[the ladder section](#in-progress-scraping-escalation-ladder)). See
[CHANGELOG.md](https://github.com/jeremysball/serp-axi/blob/main/CHANGELOG.md)
for the full migration details.

## Commands

### `search`

Runs a free search query via SearXNG by default (no API key; see below),
or a Google Search query via [Serper](https://serper.dev) or
[Bright Data](https://brightdata.com). Pass `--provider serper` for Serper
or `--provider brightdata` for Bright Data (requires `BRIGHTDATA_API_KEY`
and, optionally, `--zone`/`BRIGHTDATA_ZONE`).

`--provider kagi` searches [Kagi](https://kagi.com) instead of Google, against
your own subscription. It needs `KAGI_SESSION_TOKEN`; see
[Using the Kagi provider](#using-the-kagi-provider) below.

`--provider searxng` runs a free search against a SearXNG instance you run
locally; no API key. Endpoint, engines, and timeout come from flags, then
`SERP_AXI_SEARXNG_URL` / `SERP_AXI_SEARXNG_ENGINES` /
`SERP_AXI_SEARCH_TIMEOUT_MS`, then `searxngUrl` / `searxngEngines` /
`searchTimeoutMs` in `$XDG_CONFIG_HOME/serp-axi/config.json` (default
`~/.config/serp-axi/config.json`), then built-in defaults. The default
endpoint is `http://127.0.0.1:8888`. SearXNG output adds `provider: searxng`,
a `status` field (`ok`, `partial`, `blocked`, `unavailable`), and per-engine
counts. Runs with no usable results exit 1 rather than claiming zero
results: unresponsive-engine failures carry per-engine details, while an
HTTP 403/429 at the SearXNG endpoint itself surfaces `blocked` with no
engine breakdown, and 401/5xx/network/timeout errors surface a plain
runtime error.

```
serp-axi search "<query>" [--region <cc>] [--lang <code>] [--num <n>] [--fields <a,b,c>] [--provider <name>] [--zone <name>] [--searxng-url <url>] [--engines <a,b>] [--search-timeout-ms <ms>] [--max-response-bytes <n>]
```

| Flag | Default | Notes |
|---|---|---|
| `--region <cc>` | `us` | Lowercase region code; ignored by `kagi` |
| `--lang <code>` | `en` | Language code; ignored by `kagi` |
| `--num <n>` | `10` | 1–100 results |
| `--fields <a,b,c>` | — | `date`, `sitelinks` (Serper only) |
| `--provider <name>` | `searxng` | `searxng` (free), `serper`, `brightdata`, or `kagi` |
| `--zone <name>` | account default | Bright Data zone; `--provider brightdata` only |
| `--searxng-url <url>` | `http://127.0.0.1:8888` | SearXNG base URL; `--provider searxng` only |
| `--engines <a,b>` | server's engines | SearXNG engine selection; `--provider searxng` only |
| `--search-timeout-ms <ms>` | `30000` | SearXNG request timeout; `--provider searxng` only |
| `--max-response-bytes <n>` | `67108864` | Most bytes one provider response may carry; a longer body is an error ([details](#response-size-limit)) |

### `scrape`

Fetches one or more URLs and extracts readable text via Serper or Bright Data.
Serper is the default and accepts one URL. Bright Data accepts multiple URLs
in one batched request and requires `BRIGHTDATA_API_KEY`.

```
serp-axi scrape <url> [--full [--full-max-chars <n>] | --max-chars <n>] [--include-markup] [--max-response-bytes <n>]
serp-axi scrape <url> [<url2> ...] --provider brightdata [--full [--full-max-chars <n>] | --max-chars <n>] [--include-markup] [--dataset-id <id>] [--max-response-bytes <n>]
serp-axi scrape <url> --ladder [--full [--full-max-chars <n>] | --max-chars <n>] [--include-markup] [--max-response-bytes <n>]
```

Bright Data uses dataset `gd_m6gjtfmeh43we6cqc` by default. Override it with
`--dataset-id` or `BRIGHTDATA_DATASET_ID`. `--full` returns up to 50,000
characters per page instead of the default 1,200; the next section says how to
change either number. Bright Data returns a
batched object with `provider`, `datasetId`, and dataset-specific `results`.
Truncated result fields include a `<field>TruncatedFrom` count and a `help`
hint showing how to retry with `--full`.
Loopback and private-range hosts are rejected.

Raw HTML is left out by default. A field counts as raw HTML when its name ends
in `html` (Bright Data's `page_html`) or its value is a whole HTML document.
Each field that was left out is named in `markupOmitted`, and `help` carries the
command that brings it back. The text fields that stay (`markdown`, `html2text`)
keep their content as returned, tags inside them included, apart from the
character limit. The limit is applied after the omission, so a page's HTML never
uses up the 1,200 characters.

`--include-markup` keeps the omitted fields. The character limit still applies to
them, so a kept `page_html` is cut to 1,200 characters unless you add `--full`
(up to 50,000; see [Character limits](#character-limits) to change either
number). `SERP_AXI_INCLUDE_MARKUP=1` does the same, and so does
`"includeMarkup": true` in the config file, which only the Bright Data path
reads. Precedence is flag, then env, then config, then off.
`SERP_AXI_INCLUDE_MARKUP=0` turns it back off for one run when the config file
has it on.

A record whose only text is an HTML document keeps it, cut to the limit, rather
than coming back empty. Serper and `--ladder` records have no raw-HTML field of
their own, so the flag changes their output only when the title is itself a
whole HTML document. Their `text` is whatever the provider extracted; for
`--ladder` that is plain, whitespace-normalized text, not markdown.

#### Character limits

Every scrape path cuts page text to a character cap. There are two caps, and
`--full` only picks which one applies.

| Cap | Flag | Env var | Config key | Default |
| --- | --- | --- | --- | --- |
| Normal run | `--max-chars <n>` | `SERP_AXI_MAX_CHARS` | `maxChars` | 1200 |
| `--full` run | `--full-max-chars <n>` | `SERP_AXI_FULL_MAX_CHARS` | `fullMaxChars` | 50000 |

What gets cut depends on the path. Serper and `--ladder` cut the body `text`
field; a `title`, or the ladder's `warning`, is left whole. Bright Data cuts every
top-level string field except `url`, and marks each one it cut with a
`<field>TruncatedFrom` count. Strings inside a nested object or array are not
cut, since a Bright Data record's shape is not ours to know. The cap counts
UTF-16 code units (JavaScript string length). A cut that would land between the
two halves of an emoji, or any other surrogate pair, backs up one unit, so a cut
field can come out one short of the cap.

Each cap goes flag, then env var, then the config file, then the default. The
config file is `$XDG_CONFIG_HOME/serp-axi/config.json` (default
`~/.config/serp-axi/config.json`), and `"maxChars": 3000` there raises the
normal cap for every run. A value is a whole number from 1 up; there is no
upper bound short of `Number.MAX_SAFE_INTEGER`. In the config file it must be a
JSON integer, so `"3000"` and `3000.5` are errors. An empty env var counts as
unset.

Two flag pairs are refused as usage errors, before any network call:
`--max-chars` with `--full` (the run uses the `--full` cap, so use
`--full-max-chars <n>` or drop `--full`), and `--full-max-chars` without
`--full` (nothing would read it). An env var or config key for the other mode's
cap is not a conflict; it just sits unused.

The rerun hint under a truncated field names the real `--full` cap, for example
"to see up to 8000 characters", and drops the `--full` suggestion when that cap
is no higher than the cap this run already used. It never suggests
`--max-chars`, because `--full` refuses it. The hint that brings omitted markup
back (`--include-markup`) does repeat the cap flags you typed, such as
`--max-chars 500` or `--full --full-max-chars 7000`, so the markup returns under
the same cap. A cap that came from the env or the config file is not repeated;
the rerun picks it up on its own.

A run without `--full` checks both caps, because its hint prints the `--full`
cap. A malformed `SERP_AXI_FULL_MAX_CHARS` therefore fails a run that never uses
`--full`. The reverse does not hold: a `--full` run never reads the normal cap,
so a bad `SERP_AXI_MAX_CHARS` or `maxChars` cannot fail it.

Every scrape path now opens the config file once its input has passed, so a
corrupt `config.json` fails a Serper scrape too. Before the caps were
configurable, Serper never read it, `--ladder` read it for its axes, and Bright
Data read it only when neither `--include-markup` nor
`SERP_AXI_INCLUDE_MARKUP` had already settled the markup choice.

#### Response size limit

The character caps above cut text after it has been parsed. Something has to
bound the read before that, because a Bright Data record arrives with its raw
`page_html` next to the text, and the HTML is dropped only after the whole reply
is in memory. So every provider response, search and scrape alike, is read
through one byte cap. The `--ladder` child receives the same cap in its
request and stops its own HTTP read at it, so a runaway page cannot fill the
child's memory before the parent sees the reply.

| Cap | Flag | Env var | Config key | Default |
| --- | --- | --- | --- | --- |
| Response size | `--max-response-bytes <n>` | `SERP_AXI_MAX_RESPONSE_BYTES` | `maxResponseBytes` | 67108864 (64 MiB) |

A response over the cap stops the run with a runtime error that names the cap and
how to raise it. serp-axi never works from part of a body: a cut-off JSON
document does not parse, and a cut-off page would look complete. The count is of
decoded bytes, after gzip or brotli is undone, so a small compressed reply that
expands past the cap is refused too. A `content-length` over the cap is refused
before any byte is read, unless the response says it is compressed: then the
header counts wire bytes while the cap counts decoded ones, so the read itself
enforces the cap.

The value goes flag, then env var, then the config file, then the default, and
must be a whole number of bytes from 1 up. An empty env var counts as unset; an
empty flag value is an error. The config key is read for `scrape` and for
`search --provider searxng`, the two paths that open the config file; the other
search providers take the flag, the env var or the default. With `--ladder` the
cap bounds the one JSON line the ladder CLI prints back, which is the page plus
its title and links after escaping, so it is a little larger than the text. An error
response the CLI quotes is read through the same 64 KiB bound: a longer body is cut,
not refused. That covers an unmapped Kagi or Serper status, Bright Data's 400 and
unmapped statuses, and a Bright Data dataset-scrape 401/403. Kagi's mapped
401/403, 429 and 5xx throw before reading any body; a mapped Serper status is
decided from the status alone and its body is discarded unread; Bright Data's
other mapped statuses read the body but do not quote it. SearXNG errors are
reported from the status code alone.

### `update`

Prints the command to pull the latest published version. It doesn't hit the
npm registry itself; it's a static reminder.

```
serp-axi update
```

## Output format

Every command prints [TOON](https://toonformat.dev/) to stdout, errors
included, in the same structured shape as normal output, with an
actionable `help` field. No prompts, no interactive input: every operation
is completable with flags alone.

## Environment variables

| Variable | Required for |
|---|---|
| `SERPER_API_KEY` | `search --provider serper`, default `scrape` |
| `BRIGHTDATA_API_KEY` | `search --provider brightdata`, `scrape --provider brightdata` |
| `BRIGHTDATA_ZONE` | optional override for the Bright Data zone (`--zone` wins if both are set) |
| `BRIGHTDATA_DATASET_ID` | optional default dataset for `scrape --provider brightdata` (`--dataset-id` wins) |
| `KAGI_SESSION_TOKEN` | `search --provider kagi` |
| `SERP_AXI_SEARXNG_URL` | optional endpoint override for `search --provider searxng` |
| `SERP_AXI_SEARXNG_ENGINES` | optional engine list for `search --provider searxng` |
| `SERP_AXI_SEARCH_TIMEOUT_MS` | optional timeout override for `search --provider searxng` |
| `SERP_AXI_INCLUDE_MARKUP` | optional `1`/`0` (or `true`/`false`); keeps raw-HTML fields in `scrape` output (`--include-markup` wins) |
| `SERP_AXI_MAX_CHARS` | optional whole number; the character cap for page text on a normal `scrape` run, default 1200 (`--max-chars` wins; a `--full` run never reads it) |
| `SERP_AXI_FULL_MAX_CHARS` | optional whole number; the cap for `scrape --full`, default 50000 (`--full-max-chars` wins) |
| `SERP_AXI_MAX_RESPONSE_BYTES` | optional whole number; the most bytes one provider response may carry, default 67108864 (`--max-response-bytes` wins; an empty value is unset) |

## In progress: scraping escalation ladder

The free SearXNG search path is wired in (`--provider searxng`). The escalation
ladder for fetching pages behind the links is live for rungs 1 to 4; rung 5's
audio solve is not wired yet.

`--ladder` runs the fetch through a resident `ladder-cli` child over stdio, free
and with no API key. The climb has four live rungs and escalates only as far as
it needs to:

| rung | what it does | state |
| --- | --- | --- |
| 1 | site API where one exists, else `primp` with browser impersonation | live |
| 2 | Camoufox, a patched Firefox with `humanize` | live |
| 3 | zendriver with a Turnstile click | live |
| 4 | headed Chromium under Xvfb | live |
| 5 | Whisper `base.en` on an audio reCAPTCHA | deferred; audio helpers only, not attempted |

So a page that rung 1 answers is fetched at rung 1's cost, and a page behind a
challenge is tried in a browser. Rung 5's audio solve is not wired yet, so an
audio reCAPTCHA comes back `blocked` rather than being answered.

```
serp-axi scrape https://example.com/article --ladder
```

serp-axi starts the `ladder-cli` it finds first: `SERP_AXI_LADDER_BIN`, then the
launcher in the package (`ladder-cli/ladder-cli`, present in builds that
include #35; see [Install](#install)), then a `ladder-cli` installed beside the
package, then `PATH`. The shipped launcher runs a repo
checkout's `ladder-cli/.venv` when `uv sync` has made one, and otherwise syncs
the cached environment described under [Install](#install). It installs the base
dependencies only, which is rung 1; the browser rungs need the `browsers` extra
in an environment of your own, which `SERP_AXI_LADDER_BIN` can point at.

## Ladder flags

These only work with `--ladder`, and they are rejected elsewhere so a typo is
never parsed and silently ignored. Each resolves flag, then env, then a
`--profile` bundle, then config file, then default.

The ladder response carries `links` alongside `text`: absolute, deduplicated
anchors in document order with their anchor text, capped at 200. Rung 1 reads
them from the raw HTML, resolving relative URLs against the final URL after
redirects; browser rungs read `a.href` from the live DOM. Text is whitespace-
normalized before either is returned, so source indentation and blank-line
padding do not show up as content.

| flag | values | what it sets |
| --- | --- | --- |
| `--tab-state` | `fresh` (default), `same` | reserved; not yet applied |
| `--cookie-state` | `cold` (default), `jar` | `jar` is sugar for a jar in and out on one path |
| `--cache-state` | `cold` (default), `warm` | reserved; not yet applied |
| `--fingerprint-state` | `rotate` (default), `stable` | reserved; not yet applied |
| `--rung-ceiling` | `1` to `5` (default `5`) | highest rung allowed; `5` currently stops at rung `4` |
| `--profile` | a name from `ladderProfiles` | a named bundle of the axes above |
| `--jar-in` | a path | filtered browser JSON cookie jar loaded before fetching with zendriver (rungs 3-4) |
| `--jar-out` | a path | filtered browser JSON cookie jar saved by zendriver before its browser stops |
| `--http-jar-in` | a path | full-session Netscape cookie jar loaded by HTTP rung 1 only |
| `--http-jar-out` | a path | full-session Netscape cookie jar saved after HTTP rung 1; never mirrored or converted |

`--jar-in` and `--jar-out` stay separate from `--cookie-state` on purpose.
Replay is a known-unmet goal: the measured run loaded a jar into a fresh
browser three times and every one came back a challenge page. Keeping the two
paths separate is what lets a caller find out for itself whether replay helped
that site.

Cookie jars are separate, with no automatic conversion between formats:

- `--jar-in` / `--jar-out` are reserved for filtered browser JSON jars. HTTP
  never reads or writes them. `--cookie-state jar` mirrors only these paths.
- `--http-jar-in` / `--http-jar-out` load/save full-session Netscape jars on
  HTTP rung 1 only. Neither path implies the other. Treat these files as
  credentials: they can contain authentication cookies, not just clearance.
- HTTP settings also accept `SERP_AXI_HTTP_JAR_IN` / `SERP_AXI_HTTP_JAR_OUT`,
  config keys `ladderHttpJarIn` / `ladderHttpJarOut`, and profile members
  `httpJarIn` / `httpJarOut`.

A browser jar only travels through zendriver (rungs 3-4). A climb answered by
HTTP or Camoufox (rungs 1-2) reads no browser jar in and writes no browser jar
out: rung 1 keeps its own Netscape session jars and Camoufox gets neither
format. The browser jar file is JSON, named `<name>.cookies.json` by
convention. Explicit jar paths are used as supplied; do not point them at
zendriver's `.cookies.dat` pickle files, which a JSON save would overwrite.
Each zendriver rung loads the input jar and saves its own output; when both
rungs run, the later save replaces the earlier one. Filtering uses the bundled
public/private suffix snapshot without a network refresh; unknown suffixes stay
host-scoped. Missing jars are cold starts; corrupt or unreadable jars raise
errors, including malformed cookie records. Saves replace the jar atomically
after writing a sibling temporary file; a failed write leaves the previous jar
intact. A symlink output updates its target and preserves the link. Atomic
replacement requires write access to the target's parent directory, not just to
the existing file. An export failure fails the rung even if page extraction
succeeded; the requested jar is part of that rung's result. Unicode and punycode
hostnames share one scope. The jar's base-domain filter limits which cookies may
travel; the browser still applies each cookie's own domain and path rules when
making requests.

HTTP replay checks domain, path, Secure and expiry attributes, captures cookies
on redirect hops, and preserves unrelated stored cookies when saving. Netscape
jars cannot retain SameSite. A blocked HTTP response gets one fresh-client retry;
its random fingerprint can repeat and it does not change the source IP. The
parent and child must both speak protocol 4; an older installed child fails at
the ready handshake instead of ignoring the separate HTTP fields.

Profile launches take an exclusive local lease. Cleanup removes Chromium locks
only when their recorded owner is on this host and its process no longer exists.
A live, foreign-host, or unrecognized lock is refused and left untouched.
Profiles live under `$XDG_STATE_HOME/serp-axi/profiles`, falling back to
`~/.local/state/serp-axi/profiles`. Existing working-directory `profiles/`
folders are not migrated or removed automatically.

Jar contents are filtered before they are written and again before they are
loaded, to the four defence cookies (`cf_clearance`, `_px3`, `_pxhd`,
`datadome`) scoped to the target's base domain. A warmed profile holds every
site's cookies, so only the target's own leave with the fetch.

The scored verdicts are `ok`, `dead`, `blocked`, and `error`. Exhaustion reports
`error` if the final rung malfunctioned, otherwise `blocked`. A rung that exceeds
its 90-second subprocess budget is killed and reports `error`, allowing the
next rung to run. The independent 120-second request cap can interrupt the
whole climb before every rung finishes; that cap raises a request error.

The committed datasets and harness ledger are in [`spikes/`](spikes/).
Current ladder decisions and scope live in
[the technical design](.superpowers/crispy/ladder-cli/04-tdd.md) and
[outline](.superpowers/crispy/ladder-cli/05-outline.md). Historical reports and
some excluded attachments remain in Linear; they are not the home for new findings.

## Using the Kagi provider

Kagi has no public search API on a normal subscription, so this provider signs
in the way a browser does: it sends your session token as a cookie to
`kagi.com/html/search`, the non-JavaScript endpoint that renders results
server-side, and parses that HTML.

Get the token from [kagi.com/settings?p=user_details](https://kagi.com/settings?p=user_details),
under Session Link. The link ends in `&q=%s`; the token is everything before
that.

```
export KAGI_SESSION_TOKEN=<token>
serp-axi search "postgres lateral join" --provider kagi --num 5
```

Worth knowing about it:

- The token authenticates your account. Treat it like a password, and rotate it
  from that same settings page if it leaks.
- `--region` and `--lang` are accepted but do nothing here. Kagi takes both from
  your account settings.
- `--fields` and `scrape` do not support this provider, and both say so rather
  than failing quietly.
- Parsing HTML means a Kagi redesign can break this provider where an API
  version would not. `src/kagi.test.ts` runs against a saved copy of a real
  SERP, so a breaking change shows up as a test failure.

## Tests

Run `npm run check` for typechecking, the ast-grep guards, the Node suite, the
shell-sensitive Node tests again with the shell's settings poisoned, the Python
suite, and the named mutation gate. Prepublish checks run the same gate. To run
only the mutation gate, use `npm run test:mutations`.

`npm run guard` runs the ast-grep rules in `.ast-grep/rules/`, which hold beliefs
a passing suite cannot see, such as "no response body is read without a byte
bound". It needs the `ast-grep` binary that `mise install` pins; `src/guards.test.ts`
fails if `ast-grep --version` does not match the pin. `npm run
test:hostile-env` reruns the test files that can read the shell with every
`SERP_AXI_*`, `SERPER_*`, `BRIGHTDATA_*` and `KAGI_*` variable the source mentions
set to a bad value, and with an empty `HOME` and `XDG_CONFIG_HOME`, so a test that
reads your shell or your real config file instead of setting its own fails there.
A clean CI runner has none of those variables set and cannot tell the two apart.
The script finds those files from the import graph, so a new test that reaches an
env-reading module joins the poisoned run without an edit.

The Python mutation-safety tests and the mutation gate require Linux, Bubblewrap
(`bwrap` on `PATH`), and working unprivileged user namespaces. CI probes those
capabilities before the Python suite. A missing or unusable sandbox fails the
gate; it never runs mutants without isolation or counts a startup error as a kill.
`npm run test:mutations` first syncs the locked Python test extra in `ladder-cli`.
Before invoking `scripts/mutations.py` directly, run
`uv sync --project ladder-cli --frozen --inexact --extra test`; scratch runs stay offline
and reuse that environment without syncing it.

Serper request and error handling use mocked responses by default. To run its
live API checks, set `SERPER_API_KEY` and run:

```sh
SERP_AXI_LIVE_SERPER=1 node --test src/serper.live.test.ts
```

Live Serper checks require available account credits. Mocked tests do not
verify the live service. Bright Data tests require `SERP_AXI_LIVE_BRIGHTDATA=1`
and `BRIGHTDATA_API_KEY`; Kagi tests require `SERP_AXI_LIVE_KAGI=1` and
`KAGI_SESSION_TOKEN`. Credentials alone activate no live provider tests.
Live ladder tests require `SERP_AXI_LIVE_LADDER=1`
and an available `ladder-cli` binary.

## Publishing (maintainers)

Releases are cut by [release-please](https://github.com/googleapis/release-please):
merging its release PR tags a version and triggers a `publish` job that runs
`npm publish` under [npm trusted publishing](https://docs.npmjs.com/trusted-publishers)
(OIDC), with no long-lived npm token stored in the workflow.

Trusted publishing can only be configured against a package that already
exists, so the first publish does not go through it. 0.2.0 was published from
an authenticated local session, which created the package on the registry.
The 0.2.0 release was also tagged and published by hand, because the
`RELEASE_PLEASE_TOKEN` secret in this repository was rejected with
`Bad credentials` on every run since the workflow landed.

Two maintainer steps remain before release-please can publish on its own:

- Replace the `RELEASE_PLEASE_TOKEN` secret with a credential GitHub accepts.
- Configure the trusted publisher on npmjs.com: the package's Settings,
  Publishing access, Trusted Publisher, pointing at `jeremysball/serp-axi`
  and `.github/workflows/release-please.yml`.

The trusted publisher also lets the workflow publish without a PAT: a
non-draft, non-prerelease GitHub release published from `main` by
`jeremysball` triggers the same `publish` job for its stable
`v<package-version>` tag. Before installing tooling, validation fetches the
tag and `origin/main` from origin and requires the dereferenced tag commit to
equal the event commit (`github.sha`) and checked-out HEAD, the tag to equal
`v` plus the package version, and the tag commit to be reachable from the
freshly fetched `origin/main` (`merge-base --is-ancestor`). `main` may advance
after the tag is cut; a moved, deleted, or off-`main` tag is rejected. The
registry preflight then runs before tool setup: an exact version already on
npm skips the publish, a version older than the highest published stable
semver is refused, and registry errors, malformed responses, or missing
published stable history fail closed. Publishing is serialized across
versions with `queue: max`, so pending publishes wait instead of replacing one
another. The publish job installs Bubblewrap and verifies the mutation sandbox
before `npm publish`, because `prepublishOnly` runs the same
`npm run check && npm run build` gate as CI.
When the trusted publisher is not configured, a release has to be cut by hand:
bump the version in `package.json`, `package-lock.json`, and
`.release-please-manifest.json`, run `npm run check` and `npm run build`, tag
the merge commit, create the GitHub release, and run `npm publish` from an
authenticated session.

## Status

- `search` (all four providers, including SearXNG) and `scrape` are exercised
  against their endpoints in this repo's test suite; Serper, Bright Data,
  Kagi, and a local SearXNG were run live during development.
- The fetch escalation ladder is implemented for rungs 1 to 4 (browser rungs
  need the `browsers` extra); rung 5's browser half is pending.
  See "In progress" above.
- No npm-registry version check is implemented yet (`update` is a static
  reminder, not a live lookup).

## License

[The Unlicense](LICENSE): public domain.
