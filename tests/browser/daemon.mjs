import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const plugin = fileURLToPath(new URL("../../", import.meta.url));
const provider = "sidebar-test-provider";
const pluginId = "paseo-workspace-sidebar";
// Point at an npm CLI entry to run the same suite against another Paseo version.
const cliEntry = process.env.SIDEBAR_TEST_CLI;
const executable = cliEntry ? process.execPath : "paseo";
const prefix = cliEntry ? [cliEntry] : [];

async function loopbackAddress() {
  const socket = createServer();
  await new Promise((resolve, reject) => socket.once("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return "127.0.0.1:" + port;
}

export async function startHost(t, label, primary) {
  const root = await mkdtemp(join(tmpdir(), "paseo-sidebar-test-"));
  const home = join(root, "home");
  const address = await loopbackAddress();
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("PASEO_")) delete env[key];
  }
  env.PASEO_HOME = home;
  async function cli(...args) {
    const result = await run(executable, [...prefix, ...args, "--home", home], {
      cwd: root, env, windowsHide: true, timeout: 90000,
    });
    return result.stdout;
  }
  async function json(...args) {
    return JSON.parse(await cli(...args, "--json"));
  }

  await mkdir(home);
  const plugins = {
    [provider]: { enabled: true, source: "directory", path: join(plugin, "tests/browser/provider") },
  };
  if (!primary) plugins[pluginId] = { enabled: true, source: "directory", path: plugin };
  const configPath = join(home, "config.json");
  await writeFile(configPath, JSON.stringify({
    version: 1,
    daemon: {
      listen: address,
      relay: { enabled: false },
      cors: { allowedOrigins: primary ? [primary.origin] : [] },
    },
    features: { webUi: { enabled: true }, dictation: { enabled: false }, voiceMode: { enabled: false } },
    pluginsEnabled: true,
    plugins,
    agents: {
      providers: Object.fromEntries(
        ["codex", "claude", "copilot", "opencode", "pi", "omp", "antigravity", "muse"]
          .map((id) => [id, { enabled: false }]),
      ),
      metadataGeneration: { providers: [{ provider, model: "demo" }] },
    },
  }));

  t.after(async () => {
    const status = await json("daemon", "status");
    if (status.localDaemon !== "stopped") {
      assert.equal(status.listen, address);
      await cli("daemon", "stop");
    }
    assert.equal((await json("daemon", "status")).localDaemon, "stopped");
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 300 });
  });
  // Descendant processes can keep the launcher's output pipes open on Windows.
  const launcher = spawn(executable, [...prefix, "daemon", "start", "--timeout", "120", "--home", home], {
    cwd: root, env, windowsHide: true, stdio: ["ignore", "ignore", "inherit"], timeout: 150000,
  });
  const [code] = await once(launcher, "exit");
  assert.equal(code, 0, "Could not start the temporary Paseo daemon");
  const status = await json("daemon", "status");
  assert.equal(status.listen, address);
  const installed = await json("plugin", "ls");
  for (const id of Object.keys(plugins)) {
    const item = installed.find((entry) => entry.id === id);
    assert.equal(item?.status, "running", item?.error ?? id);
  }
  const config = JSON.parse(await readFile(configPath, "utf8"));
  assert.deepEqual(config.agents.metadataGeneration.providers, [{ provider, model: "demo" }]);

  async function workspace(name, branch, title) {
    const path = join(root, name);
    await mkdir(path);
    if (branch) {
      await run("git", ["init", "--initial-branch", branch], { cwd: path, windowsHide: true });
      await run("git", [
        "-c", "user.name=Demo", "-c", "user.email=demo@example.org",
        "commit", "--allow-empty", "--no-gpg-sign", "-m", "Initialize demo branch",
      ], { cwd: path, windowsHide: true });
    }
    const { workspaceId } = await json("workspace", "create", "--isolation", "local", "--path", path, "--title", title);
    return workspaceId;
  }
  async function session(workspaceId, title, prompt) {
    const { agentId } = await json("run", prompt, "--provider", provider, "--workspace", workspaceId,
      "--title", title, "--wait-timeout", "30s");
    return agentId;
  }
  async function startBusySession(workspaceId) {
    const { agentId } = await json("run", "Hold archive test", "--provider", provider, "--workspace", workspaceId,
      "--title", "Archive test", "--no-wait");
    return { agentId, finish: () => writeFile(join(home, "finish-archive-test"), "") };
  }
  const releaseRename = () => writeFile(join(home, "finish-rename-test"), "");
  const managed = (await cli("workspace", "create", "--help")).includes("local|worktree|managed");
  return { label, serverId: status.serverId, address, origin: "http://" + address, workspace, session, json, startBusySession, releaseRename, root, managed };
}
