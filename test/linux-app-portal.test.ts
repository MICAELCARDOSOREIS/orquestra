import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
	LinuxAppPortalManager,
	buildHeadlessEnv,
	checkLinuxAppDependencies,
	createStderrCollector,
	detectWayvncKeyboardLayout,
	parseLinuxAppCommand,
	startWsTcpBridge,
} from "../src/main/linux-app-portal.ts";

test("parseLinuxAppCommand faz parse seguro com aspas e rejeita caracteres inválidos", () => {
	assert.deepEqual(parseLinuxAppCommand('blender --factory-startup "meu projeto.blend"'), {
		command: "blender",
		args: ["--factory-startup", "meu projeto.blend"],
	});
	assert.deepEqual(parseLinuxAppCommand("godot", ["--path", "/tmp/jogo"]), {
		command: "godot",
		args: ["--path", "/tmp/jogo"],
	});
	assert.throws(() => parseLinuxAppCommand("   "));
	assert.throws(() => parseLinuxAppCommand("spotify\nrm -rf /"));
	assert.throws(() => parseLinuxAppCommand('firefox "sem fechar'));
});

test("checkLinuxAppDependencies reporta binários ausentes e presets instalados", () => {
	const available = new Set(["labwc", "spotify", "godot4"]);
	const status = checkLinuxAppDependencies({
		finder: (bin) => (available.has(bin) ? `/usr/bin/${bin}` : null),
		hasGpu: () => true,
	});
	assert.equal(status.ok, false);
	assert.equal(status.labwc, true);
	assert.equal(status.wayvnc, false);
	assert.deepEqual(status.missing, ["wayvnc"]);
	assert.equal(status.installCommand, "sudo pacman -S labwc wayvnc");
	assert.equal(status.presets.find((p) => p.id === "spotify")?.installed, true);
	assert.equal(status.presets.find((p) => p.id === "godot")?.command, "godot4");
	assert.equal(status.presets.find((p) => p.id === "blender")?.installed, false);
});

test("buildHeadlessEnv remove displays do Niri/host e isola runtime", () => {
	const baseEnv = {
		WAYLAND_DISPLAY: "wayland-1",
		DISPLAY: ":0",
		NIRI_SOCKET: "/run/user/1000/niri.sock",
		PATH: "/usr/bin",
	};
	const compEnv = buildHeadlessEnv({
		baseEnv,
		runtimeDir: "/tmp/orq-test",
		renderer: "gles2",
		isCompositor: true,
	});
	assert.equal(compEnv.WAYLAND_DISPLAY, undefined);
	assert.equal(compEnv.DISPLAY, undefined);
	assert.equal(compEnv.NIRI_SOCKET, undefined);
	assert.equal(compEnv.WLR_BACKENDS, "headless");
	assert.equal(compEnv.XDG_RUNTIME_DIR, "/tmp/orq-test");

	const appEnv = buildHeadlessEnv({
		baseEnv,
		runtimeDir: "/tmp/orq-test",
		waylandDisplay: "wayland-0",
		display: ":9",
		renderer: "gles2",
		isCompositor: false,
	});
	assert.equal(appEnv.WAYLAND_DISPLAY, "wayland-0");
	assert.equal(appEnv.DISPLAY, ":9");
	assert.equal(appEnv.NIRI_SOCKET, undefined);
});

test("startWsTcpBridge exige token válido e faz relay binário bidirecional em loopback", async () => {
	const echoServer = net.createServer((sock) => {
		sock.on("data", (chunk) => sock.write(Buffer.concat([Buffer.from("OK:"), chunk])));
	});
	await new Promise<void>((resolve) => echoServer.listen(0, "127.0.0.1", () => resolve()));
	const echoAddr = echoServer.address() as net.AddressInfo;
	const bridge = await startWsTcpBridge(echoAddr.port, "segredo-123");

	try {
		// Token inválido deve ser rejeitado com 401
		const rejected = await new Promise<string>((resolve) => {
			const c = net.connect({ host: "127.0.0.1", port: bridge.port });
			let out = "";
			c.on("connect", () => {
				c.write(
					"GET /vnc?token=errado HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
				);
			});
			c.on("data", (d) => (out += d.toString()));
			c.on("end", () => resolve(out));
			c.on("close", () => resolve(out));
		});
		assert.match(rejected, /401 Unauthorized/);

		// Token válido faz handshake 101 e retransmite frame mascarado
		const echoed = await new Promise<string>((resolve, reject) => {
			const c = net.connect({ host: "127.0.0.1", port: bridge.port });
			let raw = Buffer.alloc(0);
			let upgraded = false;
			c.on("connect", () => {
				c.write(
					`GET /vnc?token=segredo-123 HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Protocol: binary\r\nSec-WebSocket-Version: 13\r\n\r\n`,
				);
			});
			c.on("data", (chunk) => {
				raw = Buffer.concat([raw, chunk]);
				if (!upgraded) {
					const idx = raw.indexOf("\r\n\r\n");
					if (idx < 0) return;
					const hdr = raw.subarray(0, idx).toString();
					assert.match(hdr, /101 Switching Protocols/);
					raw = raw.subarray(idx + 4);
					upgraded = true;
					const payload = Buffer.from("ping-vnc");
					const mask = crypto.randomBytes(4);
					const masked = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]!));
					c.write(Buffer.concat([Buffer.from([0x82, 0x80 | payload.length]), mask, masked]));
				}
				if (upgraded && raw.length >= 2) {
					const len = raw[1]! & 0x7f;
					if (raw.length >= 2 + len) {
						const body = raw.subarray(2, 2 + len).toString();
						c.destroy();
						resolve(body);
					}
				}
			});
			c.on("error", reject);
		});
		assert.equal(echoed, "OK:ping-vnc");
	} finally {
		await bridge.close();
		await new Promise<void>((resolve) => echoServer.close(() => resolve()));
	}
});

test("parseLinuxAppCommand expande ~ e ~/ com segurança usando os.homedir()", () => {
	const home = os.homedir();
	assert.deepEqual(parseLinuxAppCommand("~/bin/meu-app --arquivo ~/projetos/cena.blend ~"), {
		command: path.join(home, "bin/meu-app"),
		args: ["--arquivo", path.join(home, "projetos/cena.blend"), home],
	});
	assert.deepEqual(parseLinuxAppCommand("godot", ["--path", "~/jogos/meu jogo"]), {
		command: "godot",
		args: ["--path", path.join(home, "jogos/meu jogo")],
	});
	assert.deepEqual(parseLinuxAppCommand("echo ~outro/caminho --dir=~/nao-expandir"), {
		command: "echo",
		args: ["~outro/caminho", "--dir=~/nao-expandir"],
	});
});

test("detectWayvncKeyboardLayout identifica layout br apenas para locale pt_BR / pt-BR", () => {
	assert.equal(detectWayvncKeyboardLayout({ LANG: "pt_BR.UTF-8" }), "br");
	assert.equal(detectWayvncKeyboardLayout({ LC_MESSAGES: "pt-BR" }), "br");
	assert.equal(detectWayvncKeyboardLayout({ LC_ALL: "pt_BR.UTF-8", LANG: "en_US.UTF-8" }), "br");
	assert.equal(detectWayvncKeyboardLayout({ LANG: "en_US.UTF-8" }), undefined);
	assert.equal(detectWayvncKeyboardLayout({ LC_ALL: "en_US.UTF-8", LANG: "pt_BR.UTF-8" }), undefined);
	assert.equal(detectWayvncKeyboardLayout({}), undefined);
});

test("createStderrCollector limita a captura à cauda máxima configurada", () => {
	const collector = createStderrCollector(10);
	collector.push("12345");
	collector.push(Buffer.from("67890abcdef"));
	assert.equal(collector.tail(), "7890abcdef");
});

test("LinuxAppPortalManager stopMany e stopAllSync funcionam sem erro quando vazios", async () => {
	const eventos: string[] = [];
	const manager = new LinuxAppPortalManager({
		onStatusChange: (info) => eventos.push(`${info.nodeId}:${info.state}`),
	});
	assert.equal(await manager.stopMany([]), 0);
	assert.equal(await manager.stopMany(["inexistente-1", "inexistente-2"]), 0);
	assert.doesNotThrow(() => manager.stopAllSync());
	assert.deepEqual(manager.list(), []);
	assert.deepEqual(eventos, []);
});
