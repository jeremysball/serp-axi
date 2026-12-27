import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Regression coverage for the release workflow's inline pre-setup validation
// and registry preflight logic, plus the wiring that serializes publish.

const WORKFLOW = fileURLToPath(new URL("../.github/workflows/release-please.yml", import.meta.url));
const WORKFLOW_TEXT = readFileSync(WORKFLOW, "utf8");

function extractRunBlock(stepName) {
  const lines = WORKFLOW_TEXT.split("\n");
  const start = lines.findIndex((line) => line === `      - name: ${stepName}`);
  assert.ok(start >= 0, `workflow is missing step ${stepName}`);
  let blockStart = -1;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^      - /.test(lines[i])) break;
    if (lines[i] === "        run: |") {
      blockStart = i + 1;
      break;
    }
  }
  assert.ok(blockStart > 0, `workflow step ${stepName} has no run block`);
  const block = [];
  for (let i = blockStart; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === "") {
      block.push("");
      continue;
    }
    if (!line.startsWith("          ")) break;
    block.push(line.slice(10));
  }
  while (block.length > 0 && block[block.length - 1] === "") block.pop();
  assert.ok(block.length > 0, `workflow step ${stepName} has an empty run block`);
  return `${block.join("\n")}\n`;
}

const VALIDATE = extractRunBlock("Validate release tag and commit");
const REGISTRY = extractRunBlock("Check registry for exact version");

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
    GIT_TERMINAL_PROMPT: "0",
  }, extra);
  return env;
}

function git(cwd, args, { allowFailure = false } = {}) {
  const done = spawnSync("git", args, { cwd, env: cleanEnv(), encoding: "utf8", timeout: 30_000 });
  if (!allowFailure) {
    assert.equal(done.status, 0, `git ${args.join(" ")} failed\n${done.stderr}`);
  }
  return { status: done.status, stdout: done.stdout.trim(), stderr: done.stderr };
}

function initRepo(dir, version) {
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  const pkg = version === undefined ? { name: "serp-axi" } : { name: "serp-axi", version };
  writeFileSync(path.join(dir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
}

function commitFile(dir, name, content, message = "commit") {
  writeFileSync(path.join(dir, name), content);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]).stdout;
}

function createOrigin(version = "1.0.0") {
  const root = mkdtempSync(path.join(tmpdir(), "serp-axi-release-probe-"));
  const origin = path.join(root, "origin.git");
  const seed = path.join(root, "seed");
  mkdirSync(origin);
  git(root, ["init", "-q", "--bare", origin]);
  initRepo(seed, version);
  const initial = commitFile(seed, "tracked.txt", "initial\n", "initial");
  git(seed, ["remote", "add", "origin", origin]);
  git(seed, ["push", "-q", "origin", "main"]);
  return { root, origin, seed, initial };
}

function addTag(seed, origin, tag, commit, kind = "lightweight", { force = false } = {}) {
  const args = ["tag"];
  if (force) args.push("-f");
  if (kind === "annotated") args.push("-a", "-m", `release ${tag}`);
  args.push(tag, commit);
  git(seed, args);
  git(seed, force ? ["push", "-q", "--force", "origin", `refs/tags/${tag}`] : ["push", "-q", "origin", `refs/tags/${tag}`]);
}

function cloneCheckout(origin, dirName, commit, { shallow = false } = {}) {
  const url = pathToFileURL(origin).href;
  const root = path.dirname(origin);
  const checkout = path.join(root, dirName);
  const cloneArgs = ["clone", "-q"];
  if (shallow) cloneArgs.push("--depth", "1", "--branch", "main");
  else cloneArgs.push("--branch", "main");
  cloneArgs.push(url, checkout);
  git(root, cloneArgs);
  git(checkout, ["checkout", "-q", commit]);
  return checkout;
}

function advanceMain(seed) {
  return commitFile(seed, "advanced.txt", "newer main\n", "advance main");
}

function runValidate(cwd, env) {
  const done = spawnSync("bash", ["-c", VALIDATE], { cwd, env: cleanEnv(env), encoding: "utf8", timeout: 30_000 });
  return { status: done.status, output: `${done.stdout}${done.stderr}` };
}

function cleanup(root) {
  rmSync(root, { recursive: true, force: true });
}

function packument(versions, latest = versions.at(-1)) {
  return JSON.stringify({
    name: "serp-axi",
    "dist-tags": { latest },
    versions: Object.fromEntries(versions.map((version) => [version, { version }])),
  });
}

function runRegistry(version, { body, status = "200", curlExit = 0 } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "serp-axi-registry-probe-"));
  try {
    writeFileSync(path.join(root, "package.json"), `${JSON.stringify({ name: "serp-axi", version }, null, 2)}\n`);
    const bin = path.join(root, "bin");
    mkdirSync(bin);
    const fakeCurl = path.join(bin, "curl");
    writeFileSync(fakeCurl, [
      "#!/usr/bin/env bash",
      "printf '%s\\n' \"$*\" >> \"$FAKE_CURL_LOG\"",
      "if [ \"${FAKE_CURL_EXIT:-0}\" -ne 0 ]; then echo 'curl: (28) simulated timeout' >&2; exit \"$FAKE_CURL_EXIT\"; fi",
      "/usr/bin/cat \"$FAKE_CURL_BODY\"",
      "printf '\\n%s' \"$FAKE_CURL_STATUS\"",
      "",
    ].join("\n"));
    chmodSync(fakeCurl, 0o755);
    const bodyPath = path.join(root, "body.json");
    writeFileSync(bodyPath, body ?? "");
    const curlLog = path.join(root, "curl.log");
    writeFileSync(curlLog, "");
    const githubOutput = path.join(root, "github-output");
    writeFileSync(githubOutput, "");
    const env = cleanEnv({
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      GITHUB_OUTPUT: githubOutput,
      FAKE_CURL_BODY: bodyPath,
      FAKE_CURL_STATUS: status,
      FAKE_CURL_EXIT: String(curlExit),
      FAKE_CURL_LOG: curlLog,
    });
    const done = spawnSync("bash", ["-c", REGISTRY], { cwd: root, env, encoding: "utf8", timeout: 30_000 });
    const output = readFileSync(githubOutput, "utf8");
    const log = readFileSync(curlLog, "utf8");
    return { status: done.status, output: `${done.stdout}${done.stderr}`, githubOutput: output, curlLog: log };
  } finally {
    cleanup(root);
  }
}

test("release validation accepts push and release tags at the event commit on main", () => {
  const repo = createOrigin();
  try {
    addTag(repo.seed, repo.origin, "v1.0.0", repo.initial);
    const checkout = cloneCheckout(repo.origin, "checkout", repo.initial);

    for (const [eventName, tagEnv] of [
      ["push", { RELEASE_TAG: "v1.0.0" }],
      ["release", { EVENT_TAG: "v1.0.0" }],
    ]) {
      const result = runValidate(checkout, { EVENT_NAME: eventName, EVENT_SHA: repo.initial, ...tagEnv });
      assert.equal(result.status, 0, `${eventName} validation should pass\n${result.output}`);
      assert.match(result.output, /Validated release tag v1\.0\.0/);
    }

  } finally {
    cleanup(repo.root);
  }
});

test("release validation dereferences annotated tags and accepts advanced main history", () => {
  const repo = createOrigin("1.2.3");
  try {
    addTag(repo.seed, repo.origin, "v1.2.3", repo.initial, "annotated");
    const checkout = cloneCheckout(repo.origin, "checkout", repo.initial);
    advanceMain(repo.seed);

    for (const [eventName, tagEnv] of [
      ["push", { RELEASE_TAG: "v1.2.3" }],
      ["release", { EVENT_TAG: "v1.2.3" }],
    ]) {
      const result = runValidate(checkout, { EVENT_NAME: eventName, EVENT_SHA: repo.initial, ...tagEnv });
      assert.equal(result.status, 0, `advanced main should pass on ${eventName}\n${result.output}`);
      assert.match(result.output, /reachable from origin\/main/);
    }
  } finally {
    cleanup(repo.root);
  }
});

test("release validation handles a shallow checkout whose origin/main advanced", () => {
  const repo = createOrigin("1.4.0");
  try {
    addTag(repo.seed, repo.origin, "v1.4.0", repo.initial);
    const checkout = cloneCheckout(repo.origin, "checkout", repo.initial, { shallow: true });
    advanceMain(repo.seed);

    for (const [eventName, tagEnv] of [
      ["push", { RELEASE_TAG: "v1.4.0" }],
      ["release", { EVENT_TAG: "v1.4.0" }],
    ]) {
      const result = runValidate(checkout, { EVENT_NAME: eventName, EVENT_SHA: repo.initial, ...tagEnv });
      assert.equal(result.status, 0, `shallow advanced main should pass on ${eventName}\n${result.output}`);
    }
  } finally {
    cleanup(repo.root);
  }
});

test("release validation rejects a moved, deleted, side, unrelated, or mismatched tag", () => {
  const cases = [
    {
      name: "moved",
      setup(repo) {
        addTag(repo.seed, repo.origin, "v1.0.0", repo.initial);
        const checkout = cloneCheckout(repo.origin, "checkout", repo.initial);
        const advanced = advanceMain(repo.seed);
        addTag(repo.seed, repo.origin, "v1.0.0", advanced, "lightweight", { force: true });
        return { checkout, eventSha: repo.initial, env: { EVENT_NAME: "release", EVENT_TAG: "v1.0.0" } };
      },
    },
    {
      name: "deleted",
      setup(repo) {
        addTag(repo.seed, repo.origin, "v1.0.0", repo.initial);
        const checkout = cloneCheckout(repo.origin, "checkout", repo.initial);
        git(repo.seed, ["push", "-q", "origin", ":refs/tags/v1.0.0"]);
        return { checkout, eventSha: repo.initial, env: { EVENT_NAME: "release", EVENT_TAG: "v1.0.0" } };
      },
    },
    {
      name: "off-main side tag",
      setup(repo) {
        git(repo.seed, ["checkout", "-q", "-b", "side", repo.initial]);
        const side = commitFile(repo.seed, "side.txt", "side\n", "side commit");
        git(repo.seed, ["push", "-q", "origin", "side"]);
        addTag(repo.seed, repo.origin, "v1.0.0", side);
        const checkout = cloneCheckout(repo.origin, "checkout", side);
        return { checkout, eventSha: side, env: { EVENT_NAME: "release", EVENT_TAG: "v1.0.0" } };
      },
    },
    {
      name: "unrelated tag for main event",
      setup(repo) {
        git(repo.seed, ["checkout", "-q", "-b", "side", repo.initial]);
        const side = commitFile(repo.seed, "side.txt", "side\n", "side commit");
        git(repo.seed, ["push", "-q", "origin", "side"]);
        addTag(repo.seed, repo.origin, "v1.0.0", side);
        const checkout = cloneCheckout(repo.origin, "checkout", repo.initial);
        return { checkout, eventSha: repo.initial, env: { EVENT_NAME: "release", EVENT_TAG: "v1.0.0" } };
      },
    },
    {
      name: "event SHA mismatch",
      setup(repo) {
        addTag(repo.seed, repo.origin, "v1.0.0", repo.initial);
        const checkout = cloneCheckout(repo.origin, "checkout", repo.initial);
        const advanced = advanceMain(repo.seed);
        git(checkout, ["fetch", "-q", "origin", "main"]);
        return { checkout, eventSha: advanced, env: { EVENT_NAME: "release", EVENT_TAG: "v1.0.0" } };
      },
    },
  ];

  for (const item of cases) {
    const repo = createOrigin("1.0.0");
    try {
      const { checkout, eventSha, env } = item.setup(repo);
      const result = runValidate(checkout, { EVENT_SHA: eventSha, ...env });
      assert.notEqual(result.status, 0, `${item.name} should fail validation\n${result.output}`);
    } finally {
      cleanup(repo.root);
    }
  }
});

test("release validation rejects package-version mismatch, invalid manual tags, and missing metadata", () => {
  const repo = createOrigin("1.2.3");
  try {
    addTag(repo.seed, repo.origin, "v1.2.4", repo.initial);
    const checkout = cloneCheckout(repo.origin, "checkout", repo.initial);
    let result = runValidate(checkout, { EVENT_NAME: "push", RELEASE_TAG: "v1.2.4", EVENT_SHA: repo.initial });
    assert.notEqual(result.status, 0, `version mismatch should fail\n${result.output}`);

    addTag(repo.seed, repo.origin, "v1.2.3", repo.initial);
    result = runValidate(checkout, { EVENT_NAME: "release", EVENT_TAG: "v1.2.3-rc.1", EVENT_SHA: repo.initial });
    assert.notEqual(result.status, 0, `manual prerelease tag should fail\n${result.output}`);

    writeFileSync(path.join(checkout, "package.json"), JSON.stringify({ name: "serp-axi" }));
    result = runValidate(checkout, { EVENT_NAME: "release", EVENT_TAG: "v1.2.3", EVENT_SHA: repo.initial });
    assert.notEqual(result.status, 0, `missing package version should fail\n${result.output}`);
  } finally {
    cleanup(repo.root);
  }
});

test("registry preflight skips an exact published version idempotently", () => {
  for (const versions of [
    ["0.2.0", "1.0.0"],
    ["0.2.0", "1.0.0", "2.0.0"],
  ]) {
    const result = runRegistry("1.0.0", { body: packument(versions) });
    assert.equal(result.status, 0, result.output);
    assert.equal(result.githubOutput, "publish=false\n", result.output);
    assert.match(result.curlLog, /https:\/\/registry\.npmjs\.org\/serp-axi/);
  }
});

test("registry preflight publishes a newer version", () => {
  for (const [version, versions] of [
    ["1.0.0", ["0.2.0"]],
    ["1.10.0", ["0.2.0", "1.9.0"]],
  ]) {
    const result = runRegistry(version, { body: packument(versions) });
    assert.equal(result.status, 0, `${version}: ${result.output}`);
    assert.equal(result.githubOutput, "publish=true\n", `${version}: ${result.output}`);
  }
});

test("registry preflight rejects an unpublished older version and compares 1.10 numerically above 1.9", () => {
  for (const [version, versions] of [
    ["1.5.0", ["2.0.0"]],
    ["1.9.0", ["1.10.0"]],
    ["1.9.5", ["1.9.0", "1.10.0"]],
  ]) {
    const result = runRegistry(version, { body: packument(versions, "1.9.0") });
    assert.notEqual(result.status, 0, `target ${version} vs ${versions} should be refused\n${result.output}`);
    assert.equal(result.githubOutput, "", `refused publish must not emit publish=true\n${result.output}`);
    assert.match(result.output, /older than highest published stable version/);
  }
});

test("registry preflight ignores prereleases and non-semver keys when finding highest stable", () => {
  const result = runRegistry("1.5.0", {
    body: packument(["1.0.0", "2.0.0-rc.1", "latest", "01.2.3"]),
  });
  assert.equal(result.status, 0, result.output);
  assert.equal(result.githubOutput, "publish=true\n", result.output);
});

test("registry preflight fails closed when published stable history is missing", () => {
  for (const [label, versions] of [
    ["empty versions", []],
    ["only prerelease and garbage keys", ["2.0.0-rc.1", "latest", "01.2.3"]],
  ]) {
    const result = runRegistry("1.5.0", { body: packument(versions) });
    assert.notEqual(result.status, 0, `${label} should fail closed\n${result.output}`);
    assert.equal(result.githubOutput, "", `${label} must not emit publish output\n${result.output}`);
    assert.match(result.output, /no published stable semver version history/);
  }
});

test("registry preflight fails closed on HTTP, network, malformed, or non-stable inputs", () => {
  const failures = [
    ["HTTP 500", { body: "", status: "500" }],
    ["HTTP 403", { body: "", status: "403" }],
    ["HTTP 404", { body: "", status: "404" }],
    ["empty status", { body: packument(["0.2.0"]), status: "" }],
    ["network timeout", { body: "", status: "000", curlExit: 28 }],
    ["malformed JSON", { body: "{not json" }],
    ["non-object response", { body: "[]" }],
    ["wrong package name", { body: JSON.stringify({ name: "other", versions: {} }) }],
    ["missing versions object", { body: JSON.stringify({ name: "serp-axi", "dist-tags": {} }) }],
    ["versions array", { body: JSON.stringify({ name: "serp-axi", versions: [] }) }],
    ["empty body", { body: "" }],
  ];
  for (const [name, options] of failures) {
    const result = runRegistry("1.0.0", options);
    assert.notEqual(result.status, 0, `${name} should fail closed\n${result.output}`);
    assert.equal(result.githubOutput, "", `${name} must not emit publish output\n${result.output}`);
  }

  const nonStable = runRegistry("1.0.0-rc.1", { body: packument(["0.2.0"]) });
  assert.notEqual(nonStable.status, 0, "prerelease target must fail closed");
  assert.equal(nonStable.githubOutput, "");
});

test("release workflow keeps inline preflights before tooling and serializes publish across versions", () => {
  assert.match(WORKFLOW_TEXT, /EVENT_SHA: \$\{\{ github\.sha \}\}/);
  assert.ok(VALIDATE.includes("merge-base --is-ancestor"), "validation must check main ancestry");
  assert.ok(VALIDATE.includes("--unshallow"), "validation must handle shallow history");
  assert.ok(VALIDATE.includes("EVENT_SHA"), "validation must use immutable event SHA");
  assert.ok(REGISTRY.includes("https://registry.npmjs.org/serp-axi"), "registry must use fixed packument URL");
  assert.ok(REGISTRY.includes("older than highest published stable"), "registry must reject older versions");
  assert.ok(!VALIDATE.includes("${{") && !REGISTRY.includes("${{"), "inline preflight scripts must not interpolate workflow expressions");

  const validateStepAt = WORKFLOW_TEXT.indexOf("      - name: Validate release tag and commit");
  const registryStepAt = WORKFLOW_TEXT.indexOf("      - name: Check registry for exact version");
  const miseStepAt = WORKFLOW_TEXT.indexOf("      - name: Set up mise");
  assert.ok(validateStepAt > 0 && validateStepAt < registryStepAt && registryStepAt < miseStepAt, "preflights must run before mise");

  assert.match(
    WORKFLOW_TEXT,
    /group: \$\{\{ github\.workflow \}\}-publish\s*\n\s*cancel-in-progress: false/,
    "publish concurrency must be static across SHAs/versions",
  );
  assert.ok(!WORKFLOW_TEXT.includes("publish-${{ github.sha }}"), "publish concurrency must not key on github.sha");

  const downstreamSteps = WORKFLOW_TEXT.slice(registryStepAt).split(/\n      - /).slice(1);
  assert.ok(downstreamSteps.length >= 5, "expected downstream publish steps");
  for (const step of downstreamSteps) {
    assert.match(step, /if: steps\.registry_check\.outputs\.publish == 'true'/, `ungated downstream step:\n${step}`);
  }
});
