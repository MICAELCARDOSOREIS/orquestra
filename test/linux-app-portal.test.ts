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
import {
	matchSinkInputsForPids,
	parsePactlSinkInputs,
} from "../src/main/linux-app-audio.ts";
import {
	cleanDesktopExec,
	parseDesktopEntry,
} from "../src/main/linux-app-desktop.ts";
import { parsePssBytes, parseStatmRssBytes, readProcessMemoryBytes } from "../src/main/linux-app-metrics.ts";
import { matchNiriWindow, parseNiriWindowsJson } from "../src/main/niri-ipc.ts";
import {
	compactMacroEvents,
	formatMacroScript,
	normalizeMacroKey,
} from "../src/renderer/src/components/linux-app-macro.ts";
import { applyIsolatedProfileArgs, resolveSafeProfileDir } from "../src/main/linux-app-profiles.ts";
import {
	applyHeadlessResolution,
	clampHeadlessSize,
	parseWlrRandrOutputName,
} from "../src/main/linux-app-resize.ts";
import {
	buildRfbClickSequence,
	buildRfbDragSequence,
	buildRfbScrollSequence,
	encodeRfbPointerEvent,
	sendRfbPointerEvents,
} from "../src/main/linux-app-rfb.ts";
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
			click: async (nodeId, x, y, opts) => {
				calls.push({ op: "click", args: [nodeId, x, y, opts] });
				return { ok: true };
			},
			movePointer: async (nodeId, x, y) => {
				calls.push({ op: "move", args: [nodeId, x, y] });
				return { ok: true };
			},
			drag: async (nodeId, x1, y1, x2, y2, opts) => {
				calls.push({ op: "drag", args: [nodeId, x1, y1, x2, y2, opts] });
				return { ok: true };
			},
			resize: async (nodeId, width, height) => {
				calls.push({ op: "resize", args: [nodeId, width, height] });
				return { ok: true, width, height, output: "HEADLESS-1" };
			},
			scroll: async (nodeId, dy, opts) => {
				calls.push({ op: "scroll", args: [nodeId, dy, opts] });
				return { ok: true };
			},
			waitForState: async (nodeId, opts) => {
				calls.push({ op: "wait", args: [nodeId, opts] });
				return { ok: true, session: sessions.get(nodeId) ?? null };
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
			"--isolated",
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
		assert.equal((calls.find((c) => c.op === "start")?.args[1] as { isolatedProfile?: boolean }).isolatedProfile, true);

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

		const clickRes = await runCli(["app", "click", "Meu Zenity", "120", "240", "--right", "--double"]);
		assert.equal(clickRes.button, "right");
		assert.equal(clickRes.double, true);
		assert.deepEqual(calls.find((c) => c.op === "click")?.args, [
			nodeId,
			120,
			240,
			{ button: "right", double: true },
		]);

		const moveRes = await runCli(["app", "move", "Meu Zenity", "300", "150"]);
		assert.equal(moveRes.x, 300);
		assert.equal(moveRes.y, 150);

		const dragRes = await runCli(["app", "drag", "Meu Zenity", "10", "20", "110", "220", "--steps", "4"]);
		assert.equal(dragRes.x2, 110);
		assert.equal(dragRes.y2, 220);
		assert.deepEqual(calls.find((c) => c.op === "drag")?.args, [
			nodeId,
			10,
			20,
			110,
			220,
			{ button: "left", steps: 4 },
		]);

		const resizeRes = await runCli(["app", "resize", "Meu Zenity", "1280", "800"]);
		assert.equal(resizeRes.width, 1280);
		assert.equal(resizeRes.height, 800);
		assert.equal(resizeRes.output, "HEADLESS-1");

		const scrollRes = await runCli(["app", "scroll", "Meu Zenity", "-4", "--x", "200", "--y", "300"]);
		assert.equal(scrollRes.dy, -4);
		assert.deepEqual(calls.find((c) => c.op === "scroll")?.args, [
			nodeId,
			-4,
			{ x: 200, y: 300 },
		]);

		const waitRes = await runCli(["app", "wait", "Meu Zenity", "--state", "running", "--timeout", "1000"]);
		assert.equal(waitRes.state, "running");

		const stopRes = await runCli(["app", "stop", "Meu Zenity"]);
		assert.equal(stopRes.stopped, true);
	} finally {
		await server.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test("RFB PointerEvent codifica cliques/scroll e completa handshake Unix privado", async () => {
	const ev = encodeRfbPointerEvent(1, 320, 240);
	assert.deepEqual([...ev], [5, 1, 0x01, 0x40, 0x00, 0xf0]);
	assert.equal(buildRfbClickSequence({ x: 10, y: 20, button: "left" }).length, 3);
	assert.equal(buildRfbClickSequence({ x: 10, y: 20, button: "right", double: true }).length, 5);
	assert.equal(buildRfbDragSequence({ x1: 0, y1: 0, x2: 100, y2: 50, steps: 5 }).length, 8);
	assert.equal(buildRfbScrollSequence({ x: 10, y: 20, dy: 3 }).length, 7);
	assert.equal(buildRfbScrollSequence({ x: 10, y: 20, dy: 0 }).length, 0);

	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orq-rfb-test-"));
	const sockPath = path.join(dir, "wayvnc.sock");
	const received: Buffer[] = [];
	const srv = net.createServer((c) => {
		c.write("RFB 003.008\n");
		let step = 0;
		c.on("data", (chunk) => {
			if (step === 0) {
				step = 1;
				c.write(Buffer.from([1, 1])); // 1 tipo: None
			} else if (step === 1) {
				step = 2;
				c.write(Buffer.from([0, 0, 0, 0])); // SecurityResult OK
			} else if (step === 2) {
				step = 3;
				const init = Buffer.alloc(24);
				init.writeUInt32BE(3, 20);
				c.write(Buffer.concat([init, Buffer.from("orq")]));
			} else {
				received.push(Buffer.from(chunk));
			}
		});
	});
	await new Promise<void>((resolve) => srv.listen(sockPath, resolve));
	try {
		const res = await sendRfbPointerEvents(
			sockPath,
			buildRfbClickSequence({ x: 100, y: 50, button: "left" }),
			{ stepDelayMs: 1 },
		);
		assert.equal(res.ok, true);
		const joined = Buffer.concat(received);
		assert.equal(joined.length, 18); // 3 eventos * 6 bytes
		assert.equal(joined[0], 5);
		assert.equal(joined[6 + 1], 1); // mouse down left
		assert.equal(joined[12 + 1], 0); // mouse up
	} finally {
		await new Promise<void>((resolve) => srv.close(() => resolve()));
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test("applyIsolatedProfileArgs e resolveSafeProfileDir isolam apps singleton sem sobrescrever flags", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orq-prof-test-"));
	try {
		const profileDir = resolveSafeProfileDir("portal-abc123", dir);
		assert.ok(profileDir.startsWith(dir));
		assert.throws(() => resolveSafeProfileDir("../escape", dir));
		assert.deepEqual(applyIsolatedProfileArgs("spotify", [], profileDir), [
			`--user-data-dir=${profileDir}`,
		]);
		assert.deepEqual(
			applyIsolatedProfileArgs("google-chrome-stable", ["--user-data-dir=/custom"], profileDir),
			["--user-data-dir=/custom"],
		);
		assert.deepEqual(applyIsolatedProfileArgs("firefox", [], profileDir), [
			"-no-remote",
			"-profile",
			profileDir,
		]);
		assert.deepEqual(applyIsolatedProfileArgs("godot", ["--path", "/jogo"], profileDir), [
			"--path",
			"/jogo",
		]);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test("linux-app-resize valida dimensões pares, parse do output e ausência de wlr-randr", async () => {
	assert.deepEqual(clampHeadlessSize(1535, 743), { width: 1534, height: 742 });
	assert.deepEqual(clampHeadlessSize(100, 9000), { width: 320, height: 2160 });
	assert.equal(parseWlrRandrOutputName("HEADLESS-1 \"Headless output\"\n  Modes:\n    1280x720 px"), "HEADLESS-1");
	assert.equal(parseWlrRandrOutputName(""), "HEADLESS-1");

	const calls: Array<{ bin: string; args: string[] }> = [];
	const okRes = await applyHeadlessResolution({}, 1535, 743, async (bin, args) => {
		calls.push({ bin, args });
		return {
			stdout: args.length === 0 ? "HEADLESS-2 \"Virtual\"\n" : "",
			stderr: "",
		};
	});
	assert.equal(okRes.ok, true);
	assert.equal(okRes.width, 1534);
	assert.equal(okRes.height, 742);
	assert.equal(okRes.output, "HEADLESS-2");
	assert.deepEqual(calls[1]?.args, ["--output", "HEADLESS-2", "--custom-mode", "1534x742"]);

	const missing = await applyHeadlessResolution({}, 1280, 720, async () => {
		const err = new Error("spawn wlr-randr ENOENT") as NodeJS.ErrnoException;
		err.code = "ENOENT";
		throw err;
	});
	assert.equal(missing.ok, false);
	assert.equal(missing.missingWlrRandr, true);
	assert.equal(missing.installCommand, "sudo pacman -S wlr-randr");
});

test("linux-app-audio parseia pactl list sink-inputs e filtra pela árvore de PIDs", () => {
	const sample = `Sink Input #42
	Mute: no
	Volume: front-left: 49152 /  75% / -7.50 dB,   front-right: 49152 /  75% / -7.50 dB
	Properties:
		application.name = "Spotify"
		application.process.id = "9001"
Sink Input #77
	Mute: yes
	Volume: front-left: 65536 / 100% / 0.00 dB
	Properties:
		application.name = "Firefox"
		application.process.id = "4242"
`;
	const parsed = parsePactlSinkInputs(sample);
	assert.equal(parsed.length, 2);
	assert.deepEqual(parsed[0], { id: 42, pid: 9001, muted: false, volumePercent: 75 });
	assert.deepEqual(parsed[1], { id: 77, pid: 4242, muted: true, volumePercent: 100 });
	const matched = matchSinkInputsForPids(parsed, new Set([9000, 9001]));
	assert.deepEqual(matched.map((m) => m.id), [42]);
});

test("parseStatmRssBytes calcula RSS em bytes corretamente a partir de /proc/<pid>/statm", () => {
	assert.equal(parseStatmRssBytes("1024 256 64 0 0 0 0", 4096), 256 * 4096);
	assert.equal(parseStatmRssBytes(""), 0);
	assert.equal(parseStatmRssBytes("10 -5 0", 4096), 0);
});

test("niri-ipc parseia janelas JSON e localiza por id, app_id ou título", () => {
	const json = JSON.stringify([
		{ id: 7, title: "Orquestra", app_id: "orquestra", pid: 100, workspace_id: 2, is_focused: false, is_floating: false },
		{ id: 12, title: "Spotify", app_id: "Spotify", pid: 200, workspace_id: 3, is_focused: true, is_floating: false },
	]);
	const wins = parseNiriWindowsJson(json);
	assert.equal(wins.length, 2);
	assert.equal(matchNiriWindow(wins, "12")?.title, "Spotify");
	assert.equal(matchNiriWindow(wins, "orquestra")?.id, 7);
	assert.equal(matchNiriWindow(wins, "spot")?.id, 12);
	assert.equal(matchNiriWindow(wins, "inexistente"), null);
});

test("linux-app-macro agrupa digitação, normaliza teclas e gera script shell seguro", () => {
	assert.deepEqual(normalizeMacroKey({ key: "Enter" }), { kind: "key", key: "enter" });
	assert.deepEqual(normalizeMacroKey({ key: "l", ctrlKey: true }), { kind: "key", key: "ctrl+l" });
	assert.deepEqual(normalizeMacroKey({ key: "a" }), { kind: "type", text: "a" });
	const compacted = compactMacroEvents([
		{ kind: "click", x: 100.4, y: 50.6, button: "left" },
		{ kind: "type", text: "o" },
		{ kind: "type", text: "i" },
		{ kind: "key", key: "enter" },
	]);
	assert.equal(compacted.length, 3);
	const script = formatMacroScript("Meu App", compacted);
	assert.match(script, /orquestra app click 'Meu App' 100 51/);
	assert.match(script, /orquestra app type 'Meu App' -- 'oi'/);
	assert.match(script, /orquestra app key 'Meu App' 'enter'/);
});

test("linux-app-desktop limpa códigos %u/%F e filtra apps ocultos ou de terminal", () => {
	assert.equal(cleanDesktopExec("/usr/lib/firefox/firefox %u"), "/usr/lib/firefox/firefox");
	assert.equal(cleanDesktopExec("spotify --uri=%u"), "spotify");
	assert.equal(cleanDesktopExec("flatpak run --file-forwarding com.spotify.Client @@u %U @@"), "flatpak run --file-forwarding com.spotify.Client");
	const visible = parseDesktopEntry(
		"[Desktop Entry]\nType=Application\nName=Firefox\nName[pt_BR]=Navegador Firefox\nExec=/usr/lib/firefox/firefox %u\nCategories=Network;WebBrowser;\nTerminal=false\n",
		"firefox",
	);
	assert.deepEqual(visible, {
		id: "firefox",
		name: "Navegador Firefox",
		command: "/usr/lib/firefox/firefox",
		category: "Network",
	});
	assert.equal(
		parseDesktopEntry("[Desktop Entry]\nType=Application\nName=Hidden\nExec=foo\nNoDisplay=true\n", "h"),
		null,
	);
	assert.equal(
		parseDesktopEntry("[Desktop Entry]\nType=Application\nName=CLI\nExec=htop\nTerminal=true\n", "t"),
		null,
	);
});

test("a memória usa PSS e trata processo encerrado", () => {
	assert.equal(parsePssBytes("Rss:  2048 kB\nPss:  1024 kB\nPss_Anon: 1 kB\n"), 1024 * 1024);
	assert.equal(parsePssBytes("Rss: 1 kB"), null);
	assert.ok((readProcessMemoryBytes(process.pid) ?? 0) > 1024 * 1024);
	assert.equal(readProcessMemoryBytes(2 ** 30), null);
});
