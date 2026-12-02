import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Beliefs about how a user who installs serp-axi from npm gets a ladder-cli:
// the package ships the launcher, the Python source and uv.lock (and nothing
// that is a dev artifact); and the launcher, finding no .venv beside it, syncs
// an environment from that lockfile in the user's cache through uv, or says
// plainly that uv is what it needs.
//
// The launcher runs from a copy of ladder-cli/ in a scratch directory, with a
// stand-in `uv` first on PATH. The stand-in records how it was called and
// writes a stand-in Python into the environment it was asked to sync; that
// Python prints its own arguments. So nothing here downloads anything.

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const LADDER_DIR = path.join(ROOT, "ladder-cli");
const SHIPPED_SOURCE = ["ladder-cli", "pyproject.toml", "uv.lock", "ladder_cli"];

function onPath(name) {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  throw new Error(`${name} is not on PATH`);
}

const SH = onPath("sh");

function literal(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// A PATH holding only what the launcher calls (and mkdir and chmod, for the
// stand-in uv), so a uv installed on the machine running the tests cannot leak in.
function minimalBin(dir) {
  const bin = path.join(dir, "minimal-bin");
  mkdirSync(bin);
  for (const tool of ["dirname", "cksum", "cut", "mkdir", "chmod"]) symlinkSync(onPath(tool), path.join(bin, tool));
  return bin;
}

function scratch({ withVenv = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "serp-axi-launcher-"));
  const ladder = path.join(dir, "pkg", "ladder-cli");
  mkdirSync(ladder, { recursive: true });
  for (const entry of SHIPPED_SOURCE) cpSync(path.join(LADDER_DIR, entry), path.join(ladder, entry), { recursive: true });
  if (withVenv) {
    mkdirSync(path.join(ladder, ".venv", "bin"), { recursive: true });
    writeStandInPython(path.join(ladder, ".venv", "bin", "python"), "VENV");
  }
  return { dir, ladder, launcher: path.join(ladder, "ladder-cli"), bin: minimalBin(dir) };
}

function writeStandInPython(file, label) {
  writeFileSync(file, `#!/bin/sh\necho "${label}-PYTHON PYTHONPATH=$PYTHONPATH ARGS=$*"\n`);
  chmodSync(file, 0o755);
}

function addStandInUv(bin, log) {
  // Records argv and the environment it was told to sync, then creates that
  // environment's Python the way a real sync would.
  writeFileSync(
    path.join(bin, "uv"),
    [
      "#!/bin/sh",
      `echo "ARGS=$*" >> "${log}"`,
      `echo "ENV=$UV_PROJECT_ENVIRONMENT" >> "${log}"`,
      'mkdir -p "$UV_PROJECT_ENVIRONMENT/bin"',
      `printf '#!/bin/sh\\necho "SYNCED-PYTHON PYTHONPATH=$PYTHONPATH ARGS=$*"\\n' > "$UV_PROJECT_ENVIRONMENT/bin/python"`,
      'chmod +x "$UV_PROJECT_ENVIRONMENT/bin/python"',
      "",
    ].join("\n"),
  );
  chmodSync(path.join(bin, "uv"), 0o755);
}

function run(launcher, env, args = ["--probe"]) {
  const done = spawnSync(SH, [launcher, ...args], { env, encoding: "utf8", timeout: 30_000 });
  return { status: done.status, stdout: done.stdout, stderr: done.stderr };
}

test("the npm package ships the launcher, the Python source and uv.lock, and no dev artifacts", () => {
  const done = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(done.status, 0, `npm pack failed\n${done.stderr}`);
  const files = new Map(JSON.parse(done.stdout)[0].files.map((file) => [file.path, file]));
  const launcher = files.get("ladder-cli/ladder-cli");
  assert.ok(launcher, "the launcher is not in the package");
  assert.equal(launcher.mode & 0o111, 0o111, "the launcher must ship executable, or spawn fails with EACCES");
  for (const shipped of ["ladder-cli/pyproject.toml", "ladder-cli/uv.lock", "ladder-cli/ladder_cli/__main__.py", "ladder-cli/ladder_cli/cli.py"]) {
    assert.ok(files.has(shipped), `${shipped} is not in the package`);
  }
  for (const name of files.keys()) {
    if (!name.startsWith("ladder-cli/")) continue;
    assert.doesNotMatch(name, /\/(\.venv|tests|__pycache__|\.pytest_cache)\//, `${name} is a dev artifact`);
  }
});

test("with no .venv, the launcher syncs the locked environment in the user's cache and runs the shipped source", () => {
  const probe = scratch();
  try {
    const log = path.join(probe.dir, "uv.log");
    addStandInUv(probe.bin, log);
    const cache = path.join(probe.dir, "cache");
    const { status, stdout, stderr } = run(probe.launcher, { PATH: probe.bin, XDG_CACHE_HOME: cache });
    assert.equal(status, 0, stderr);

    const calls = readFileSync(log, "utf8");
    assert.match(
      calls,
      new RegExp(`^ARGS=sync --project ${literal(probe.ladder)} --frozen --no-install-project --quiet$`, "m"),
      `uv must sync from the shipped lockfile without re-resolving it or building the project\n${calls}`,
    );
    const env = /^ENV=(.*)$/m.exec(calls)?.[1] ?? "";
    assert.match(env, new RegExp(`^${literal(cache)}/serp-axi/ladder-cli-\\d+$`), "the environment belongs in the cache, keyed by uv.lock");
    assert.ok(!env.startsWith(probe.ladder), "the environment must not live in the (possibly read-only) package");

    assert.match(stdout, /^SYNCED-PYTHON /, "the launcher must run the synced environment's Python");
    assert.match(stdout, new RegExp(`PYTHONPATH=${literal(probe.ladder)} `), "the shipped source must be importable");
    assert.match(stdout, /ARGS=-m ladder_cli --probe$/m, "arguments must pass through to ladder_cli");
  } finally {
    rmSync(probe.dir, { recursive: true, force: true });
  }
});

test("the environment's name follows uv.lock, so two versions never share one", () => {
  const first = scratch();
  const second = scratch();
  try {
    writeFileSync(path.join(second.ladder, "uv.lock"), `${readFileSync(path.join(second.ladder, "uv.lock"), "utf8")}# changed\n`);
    const envs = [first, second].map((probe) => {
      const log = path.join(probe.dir, "uv.log");
      addStandInUv(probe.bin, log);
      const { status, stderr } = run(probe.launcher, { PATH: probe.bin, HOME: path.join(probe.dir, "home") });
      assert.equal(status, 0, stderr);
      return /^ENV=(.*)$/m.exec(readFileSync(log, "utf8"))?.[1];
    });
    assert.match(envs[0] ?? "", /\/home\/\.cache\/serp-axi\/ladder-cli-\d+$/, "HOME/.cache is the fallback cache");
    assert.notEqual(path.basename(envs[0] ?? ""), path.basename(envs[1] ?? ""));
  } finally {
    rmSync(first.dir, { recursive: true, force: true });
    rmSync(second.dir, { recursive: true, force: true });
  }
});

test("a repo checkout's .venv wins, and uv is never called", () => {
  const probe = scratch({ withVenv: true });
  try {
    const log = path.join(probe.dir, "uv.log");
    addStandInUv(probe.bin, log);
    const { status, stdout, stderr } = run(probe.launcher, { PATH: probe.bin, XDG_CACHE_HOME: path.join(probe.dir, "cache") });
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^VENV-PYTHON /);
    assert.match(stdout, /ARGS=-m ladder_cli --probe$/m);
    assert.throws(() => readFileSync(log), "uv must not run when .venv exists");
  } finally {
    rmSync(probe.dir, { recursive: true, force: true });
  }
});

test("with no .venv and no uv, the launcher fails and names uv as what is missing", () => {
  const probe = scratch();
  try {
    const { status, stderr } = run(probe.launcher, { PATH: probe.bin, XDG_CACHE_HOME: path.join(probe.dir, "cache") });
    assert.equal(status, 1);
    assert.match(stderr, /needs uv/);
    assert.match(stderr, /SERP_AXI_LADDER_BIN/);
  } finally {
    rmSync(probe.dir, { recursive: true, force: true });
  }
});

test("with neither XDG_CACHE_HOME nor HOME, the launcher fails instead of syncing into an unnamed place", () => {
  const probe = scratch();
  try {
    const log = path.join(probe.dir, "uv.log");
    addStandInUv(probe.bin, log);
    const { status, stderr } = run(probe.launcher, { PATH: probe.bin });
    assert.equal(status, 1);
    assert.match(stderr, /neither XDG_CACHE_HOME nor HOME is set/);
    assert.throws(() => readFileSync(log), "uv must not run without a cache to sync into");
  } finally {
    rmSync(probe.dir, { recursive: true, force: true });
  }
});
