import test from "node:test";
import assert from "node:assert/strict";
import { execFile as execFileCb } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { IpcSocketServer } from "../src/main/ipc-socket.ts";
import {
	LinuxAppPortalManager,
	buildHeadlessEnv,
	buildWtypeKeyArgs,
	checkLinuxAppDependencies,
	createStderrCollector,
	detectWayvncKeyboardLayout,
	parseLinuxAppCommand,
	startWsTcpBridge,
} from "../src/main/linux-app-portal.ts";
import { createDefaultState, WorkspaceStore } from "../src/main/store.ts";

const execFile = promisify(execFileCb);
const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "orquestra-cli.mjs");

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

test("buildWtypeKeyArgs converte teclas simples, atalhos e rejeita entradas inválidas", () => {
	assert.deepEqual(buildWtypeKeyArgs("enter"), ["-k", "Return"]);
	assert.deepEqual(buildWtypeKeyArgs("esc"), ["-k", "Escape"]);
	assert.deepEqual(buildWtypeKeyArgs("f11"), ["-k", "F11"]);
	assert.deepEqual(buildWtypeKeyArgs("ctrl+l"), ["-M", "ctrl", "-k", "l", "-m", "ctrl"]);
	assert.deepEqual(buildWtypeKeyArgs("alt+f4"), ["-M", "alt", "-k", "F4", "-m", "alt"]);
	assert.deepEqual(buildWtypeKeyArgs("ctrl+shift+t"), [
		"-M",
		"ctrl",
		"-M",
		"shift",
		"-k",
		"t",
		"-m",
		"shift",
		"-m",
		"ctrl",
	]);

	assert.throws(() => buildWtypeKeyArgs(""));
	assert.throws(() => buildWtypeKeyArgs("   "));
	assert.throws(() => buildWtypeKeyArgs("enter\n"));
	assert.throws(() => buildWtypeKeyArgs("ctrl+l\0"));
});

test("screenshot, typeText e sendKey retornam erro amigável quando não há sessão ativa", async () => {
	const manager = new LinuxAppPortalManager();

	const shot = await manager.screenshot("inexistente");
	assert.equal(shot.ok, false);
	assert.match(shot.error ?? "", /sessão Linux ativa/i);

	const typed = await manager.typeText("inexistente", "olá");
	assert.equal(typed.ok, false);
	assert.match(typed.error ?? "", /sessão Linux ativa/i);

	const keyed = await manager.sendKey("inexistente", "enter");
	assert.equal(keyed.ok, false);
	assert.match(keyed.error ?? "", /sessão Linux ativa/i);
});

test("CLI orquestra app ... aciona IpcSocketServer com -- e --out", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orq-app-cli-test-"));
	const store = new WorkspaceStore(path.join(dir, "state.json"), dir);
	let state = createDefaultState(dir);
	const socketPath = path.join(dir, "orq.sock");
	const calls: Array<{ op: string; args: unknown[] }> = [];
	const sessions = new Map<
		string,
		{
			nodeId: string;
			state: "running" | "stopped";
			command: string;
			width: number;
			height: number;
			wsPort: number;
			wsToken: string;
			waylandDisplay: string;
			x11Display: string | null;
			renderer: "gles2";
			pid: number;
		}
	>();

	const server = new IpcSocketServer({
		socketPath,
		getState: () => state,
		saveState: async (next) => {
			state = await store.save(next);
		},
		linuxAppManager: {
			check: () => {
				calls.push({ op: "check", args: [] });
				return {
					ok: true,
					labwc: true,
					wayvnc: true,
					gpu: true,
					missing: [],
					installCommand: "",
					presets: [],
				};
			},
			start: async (nodeId, cfg) => {
				calls.push({ op: "start", args: [nodeId, cfg] });
				const session = {
					nodeId,
					state: "running" as const,
					command: cfg.command,
					width: cfg.width ?? 1280,
					height: cfg.height ?? 720,
					wsPort: 59001,
					wsToken: "tok",
					waylandDisplay: "wayland-test",
					x11Display: ":99",
					renderer: "gles2" as const,
					pid: 12345,
				};
				sessions.set(nodeId, session);
				return { ok: true, session };
			},
			stop: async (nodeId) => {
				calls.push({ op: "stop", args: [nodeId] });
				return sessions.delete(nodeId);
			},
			maximize: (nodeId) => {
				calls.push({ op: "maximize", args: [nodeId] });
				return sessions.has(nodeId);
			},
			getStatus: (nodeId) => {
				calls.push({ op: "status", args: [nodeId] });
				return sessions.get(nodeId) ?? null;
			},
			list: () => {
				calls.push({ op: "list", args: [] });
				return [...sessions.values()];
			},
			screenshot: async (nodeId, outPath) => {
				calls.push({ op: "screenshot", args: [nodeId, outPath] });
				return { ok: true, path: outPath ?? "/tmp/fake.png", width: 800, height: 600, bytes: 1234 };
			},
			typeText: async (nodeId, text) => {
				calls.push({ op: "type", args: [nodeId, text] });
				return { ok: true };
			},
			sendKey: async (nodeId, key) => {
				calls.push({ op: "key", args: [nodeId, key] });
				return { ok: true };
			},
		},
	});

	const runCli = async (args: string[]) => {
		const { stdout } = await execFile(process.execPath, [CLI_PATH, ...args], {
			env: { ...process.env, ORQUESTRA_SOCKET: socketPath },
		});
		return JSON.parse(stdout);
	};

	await server.start();
	try {
		const help = await execFile(process.execPath, [CLI_PATH, "app", "--help"]);
		assert.match(help.stdout, /orquestra app start/);
		assert.match(help.stdout, /--out/);

		const checkRes = await runCli(["app", "check", "--json"]);
		assert.equal(checkRes.ok, true);
		assert.equal(checkRes.data.labwc, true);

		const startRes = await runCli([
			"app",
			"start",
			"--name",
			"Meu Zenity",
			"--width",
			"800",
			"--height",
			"600",
			"--",
			"zenity",
			"--info",
			"--text=CLI OK",
		]);
		const nodeId = startRes.nodeId as string;
		assert.match(nodeId, /^portal-/);
		assert.equal(startRes.name, "Meu Zenity");
		assert.equal(startRes.session.command, "zenity --info --text=CLI OK");
		assert.equal(startRes.session.width, 800);
		assert.equal(startRes.session.height, 600);

		const listRes = await runCli(["app", "list"]);
		assert.equal(listRes.apps.length, 1);
		assert.equal(listRes.apps[0].nodeId, nodeId);

		const statusRes = await runCli(["app", "status", "Meu Zenity"]);
		assert.equal(statusRes.state, "running");

		const maxRes = await runCli(["app", "maximize", "Meu Zenity"]);
		assert.equal(maxRes.maximized, true);

		const shotOut = path.join(dir, "shot.png");
		const shotRes = await runCli(["app", "screenshot", "Meu Zenity", "--out", shotOut]);
		assert.equal(shotRes.path, shotOut);

		const typeRes = await runCli(["app", "type", "Meu Zenity", "--", "Olá -mundo"]);
		assert.equal(typeRes.typed, true);
		assert.deepEqual(calls.find((c) => c.op === "type")?.args, [nodeId, "Olá -mundo"]);

		const keyRes = await runCli(["app", "key", "Meu Zenity", "ctrl+l"]);
		assert.equal(keyRes.key, "ctrl+l");

		const stopRes = await runCli(["app", "stop", "Meu Zenity"]);
		assert.equal(stopRes.stopped, true);
	} finally {
		await server.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});
