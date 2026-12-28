import assert from "node:assert/strict";
import test from "node:test";
import {
	buildRemoteSpawnSpec,
	isValidRemoteDir,
	isValidRemoteHost,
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
