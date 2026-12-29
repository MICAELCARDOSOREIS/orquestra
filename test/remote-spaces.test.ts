import assert from "node:assert/strict";
import test from "node:test";
import {
	buildRemoteSpawnSpec,
	buildTmuxKillArgs,
	isValidRemoteDir,
	isValidRemoteHost,
	killTmuxSession,
	posixSingleQuote,
	sanitizeRemoteSpaceConfig,
	testRemoteConnection,
} from "../src/main/remote-spaces.ts";

test("validações rejeitam flag injection e hosts/containers inválidos", () => {
	assert.equal(isValidRemoteHost("ssh", "dev@srv.exemplo.com"), true);
	assert.equal(isValidRemoteHost("ssh", "-oProxyCommand=evil"), false);
	assert.equal(isValidRemoteHost("ssh", "user@host;rm -rf /"), false);
	assert.equal(isValidRemoteHost("ssh", "host..local"), false);

	assert.equal(isValidRemoteHost("docker", "api-dev_1"), true);
	assert.equal(isValidRemoteHost("docker", "-exec"), false);
	assert.equal(isValidRemoteHost("podman", "app container"), false);

	assert.equal(isValidRemoteDir("/srv/app"), true);
	assert.equal(isValidRemoteDir("-w"), false);
	assert.equal(isValidRemoteDir("/srv/app\nrm"), false);

	assert.equal(posixSingleQuote("a'b"), "'a'\\''b'");
});

test("buildRemoteSpawnSpec gera argumentos seguros para ssh, docker e podman", () => {
	const sshSpec = buildRemoteSpawnSpec(
		{
			kind: "ssh",
			host: "micael@vps.local",
			port: 2222,
			identityFile: "~/.ssh/id_ed25519",
			remoteDir: "/opt/my app's",
		},
		"claude",
	);
	assert.equal(sshSpec.file, "ssh");
	assert.deepEqual(sshSpec.args.slice(0, 7), [
		"-tt",
		"-p",
		"2222",
		"-i",
		"~/.ssh/id_ed25519",
		"--",
		"micael@vps.local",
	]);
	assert.equal(sshSpec.args[7], "cd '/opt/my app'\\''s' && claude");

	const dockerSpec = buildRemoteSpawnSpec(
		{ kind: "docker", host: "orq-dev", remoteDir: "/workspace" },
		"npm test",
	);
	assert.equal(dockerSpec.file, "docker");
	assert.deepEqual(dockerSpec.args, ["exec", "-it", "-w", "/workspace", "orq-dev", "sh", "-lc", "npm test"]);

	const podmanSpec = buildRemoteSpawnSpec({ kind: "podman", host: "orq-pod" });
	assert.equal(podmanSpec.file, "podman");
	assert.deepEqual(podmanSpec.args, ["exec", "-it", "orq-pod", "sh", "-lc", 'exec "${SHELL:-/bin/sh}" -l']);

	assert.throws(() => buildRemoteSpawnSpec({ kind: "ssh", host: "-oEvil=1" }), /inválida/i);
});

test("sanitizeRemoteSpaceConfig limpa portas/campos inválidos e remove identityFile em containers", () => {
	assert.equal(sanitizeRemoteSpaceConfig({ kind: "ftp", host: "x" }), undefined);
	assert.equal(sanitizeRemoteSpaceConfig({ kind: "ssh", host: "user@ok", port: 99999 })?.port, undefined);
	assert.equal(
		sanitizeRemoteSpaceConfig({ kind: "docker", host: "devbox", identityFile: "~/.ssh/id" })?.identityFile,
		undefined,
	);
});

test("testRemoteConnection executa probe read-only sem shell no host", async () => {
	const seen: Array<{ bin: string; args: string[] }> = [];
	const okExec = async (bin: string, args: string[]) => {
		seen.push({ bin, args });
		return { stdout: "ORQUESTRA_OK\n", stderr: "" };
	};

	const sshRes = await testRemoteConnection({ kind: "ssh", host: "dev@host", port: 22 }, okExec);
	assert.equal(sshRes.ok, true);
	assert.equal(seen[0]?.bin, "ssh");
	assert.ok(seen[0]?.args.includes("BatchMode=yes"));

	const dockerRes = await testRemoteConnection({ kind: "docker", host: "app-dev" }, okExec);
	assert.equal(dockerRes.ok, true);
	assert.equal(seen[1]?.bin, "docker");

	const failRes = await testRemoteConnection(
		{ kind: "ssh", host: "bad@host" },
		async () => {
			throw new Error("Connection refused");
		},
	);
	assert.equal(failRes.ok, false);
	assert.match(failRes.error ?? "", /refused/i);
});

test("validações, spawn e probe para tmux local e sandbox Docker efêmero", async () => {
	assert.equal(isValidRemoteHost("tmux", "orq_dev-1"), true);
	assert.equal(isValidRemoteHost("tmux", "sessao:janela"), false);
	assert.equal(isValidRemoteHost("tmux", "-s"), false);
	assert.equal(isValidRemoteHost("tmux", "com.ponto"), false);

	assert.equal(isValidRemoteHost("sandbox", "node:22-alpine"), true);
	assert.equal(isValidRemoteHost("sandbox", "ghcr.io/org/dev-sandbox:1.0"), true);
	assert.equal(isValidRemoteHost("sandbox", "localhost:5000/org/app:2.1"), true);
	assert.equal(
		isValidRemoteHost(
			"sandbox",
			"ghcr.io/org/dev@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		),
		true,
	);
	assert.equal(isValidRemoteHost("sandbox", "-v=/:/host"), false);
	assert.equal(isValidRemoteHost("sandbox", "org/../evil:latest"), false);
	assert.equal(isValidRemoteHost("sandbox", "img//dup:1"), false);

	const tmuxSpec = buildRemoteSpawnSpec(
		{ kind: "tmux", host: "orq", remoteDir: "/proj" },
		"npm test",
		{ sessionSuffix: "term-1/extra", cwd: "/ignorado" },
	);
	assert.equal(tmuxSpec.file, "tmux");
	assert.deepEqual(tmuxSpec.args, [
		"new-session",
		"-A",
		"-s",
		"orq-term-1extra",
		"-c",
		"/proj",
		"sh",
		"-lc",
		"npm test",
	]);

	const tmuxCwdSpec = buildRemoteSpawnSpec(
		{ kind: "tmux", host: "orq" },
		undefined,
		{ sessionSuffix: "card-2", cwd: "/home/dev/app" },
	);
	assert.deepEqual(tmuxCwdSpec.args, [
		"new-session",
		"-A",
		"-s",
		"orq-card-2",
		"-c",
		"/home/dev/app",
	]);

	const sandboxSpec = buildRemoteSpawnSpec(
		{ kind: "sandbox", host: "node:22-alpine", remoteDir: "/work" },
		"node -v",
	);
	assert.equal(sandboxSpec.file, "docker");
	assert.deepEqual(sandboxSpec.args, [
		"run",
		"--rm",
		"-it",
		"--pull=never",
		"--security-opt=no-new-privileges:true",
		"--cap-drop=ALL",
		"--memory=2g",
		"--cpus=2",
		"--pids-limit=256",
		"-w",
		"/work",
		"node:22-alpine",
		"sh",
		"-lc",
		"node -v",
	]);
	assert.equal(sandboxSpec.args.includes("-v"), false);
	assert.equal(sandboxSpec.args.includes("--volume"), false);
	assert.equal(sandboxSpec.args.includes("--privileged"), false);
	assert.equal(sandboxSpec.args.includes("--network=host"), false);

	const seen: Array<{ bin: string; args: string[] }> = [];
	const tmuxRes = await testRemoteConnection(
		{ kind: "tmux", host: "orq" },
		async (bin, args) => {
			seen.push({ bin, args });
			return { stdout: "tmux 3.4\n", stderr: "" };
		},
	);
	assert.equal(tmuxRes.ok, true);
	assert.deepEqual(seen[0], { bin: "tmux", args: ["-V"] });

	const sbxOk = await testRemoteConnection(
		{ kind: "sandbox", host: "ubuntu:24.04" },
		async (bin, args) => {
			seen.push({ bin, args });
			return { stdout: "sha256:abc123\n", stderr: "" };
		},
	);
	assert.equal(sbxOk.ok, true);
	assert.deepEqual(seen[1], {
		bin: "docker",
		args: ["image", "inspect", "--format", "{{.Id}}", "ubuntu:24.04"],
	});

	const sbxMiss = await testRemoteConnection(
		{ kind: "sandbox", host: "inexistente:latest" },
		async () => {
			return { stdout: "", stderr: "No such image" };
		},
	);
	assert.equal(sbxMiss.ok, false);
	assert.match(sbxMiss.error ?? "", /No such image/i);

	// Limpeza de sessão tmux
	assert.deepEqual(buildTmuxKillArgs({ kind: "tmux", host: "orq" }, "node-1"), [
		"kill-session",
		"-t",
		"orq-node-1",
	]);
	assert.equal(buildTmuxKillArgs({ kind: "docker", host: "box" }, "node-1"), null);

	const killedCalls: Array<{ bin: string; args: string[] }> = [];
	const killed = await killTmuxSession(
		{ kind: "tmux", host: "orq" },
		"node-1",
		async (bin, args) => {
			killedCalls.push({ bin, args });
			return { stdout: "", stderr: "" };
		},
	);
	assert.equal(killed, true);
	assert.deepEqual(killedCalls, [{ bin: "tmux", args: ["kill-session", "-t", "orq-node-1"] }]);
});
