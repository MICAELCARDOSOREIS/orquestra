/**
 * Gerenciador seguro de apps Linux embutidos em sessão Wayland/Xwayland isolada
 * (`labwc` headless + `wayvnc` em 127.0.0.1 + ponte WebSocket RFC 6455 efêmera).
 *
 * - Não abre janela externa no compositor do usuário (Niri).
 * - Preserva o áudio do host via symlinks de PipeWire / PulseAudio no runtime isolado.
 * - Nunca usa `shell: true` e restringe todas as portas a `127.0.0.1` com token efêmero.
 */

import { type ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type {
	LinuxAppConfig,
	LinuxAppDependencyStatus,
	LinuxAppPreset,
	LinuxAppSessionInfo,
	LinuxAppStartResult,
} from "../shared/types.ts";

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 720;
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const INSTALL_CMD = "sudo pacman -S labwc wayvnc";

const PRESET_DEFINITIONS: ReadonlyArray<{
	id: string;
	label: string;
	command: string;
	fallbackCommands?: readonly string[];
	args?: readonly string[];
}> = [
	{ id: "spotify", label: "Spotify", command: "spotify", fallbackCommands: ["spotify-launcher"] },
	{ id: "blender", label: "Blender", command: "blender" },
	{ id: "godot", label: "Godot", command: "godot", fallbackCommands: ["godot4"] },
	{ id: "firefox", label: "Firefox", command: "firefox" },
	{
		id: "chromium",
		label: "Chromium / Chrome",
		command: "chromium",
		fallbackCommands: ["google-chrome-stable", "brave"],
	},
	{ id: "gimp", label: "GIMP", command: "gimp" },
];

export interface ParsedCommand {
	command: string;
	args: string[];
}

export function parseLinuxAppCommand(raw: string, extraArgs?: readonly string[]): ParsedCommand {
	const trimmed = raw.trim();
	if (!trimmed) {
		throw new Error("Informe um comando ou aplicativo Linux para iniciar.");
	}
	if (/[\0\r\n]/.test(trimmed)) {
		throw new Error("O comando contém caracteres de controle inválidos.");
	}
	const tokens: string[] = [];
	let current = "";
	let quote: "'" | '"' | null = null;
	let escaped = false;
	for (const ch of trimmed) {
		if (escaped) {
			current += ch;
			escaped = false;
			continue;
		}
		if (ch === "\\" && quote !== "'") {
			escaped = true;
			continue;
		}
		if (quote) {
			if (ch === quote) quote = null;
			else current += ch;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			continue;
		}
		if (/\s/.test(ch)) {
			if (current) {
				tokens.push(current);
				current = "";
			}
			continue;
		}
		current += ch;
	}
	if (escaped || quote) {
		throw new Error("Aspas ou escape incompleto no comando.");
	}
	if (current) tokens.push(current);
	const command = tokens[0]?.trim();
	if (!command) {
		throw new Error("Comando vazio.");
	}
	const args = [...tokens.slice(1)];
	if (extraArgs) {
		for (const arg of extraArgs) {
			if (typeof arg !== "string") continue;
			if (/[\0\r\n]/.test(arg)) {
				throw new Error("Argumento contém caracteres inválidos.");
			}
			args.push(arg);
		}
	}
	return { command, args };
}

export function findExecutableInPath(
	name: string,
	envPath: string | undefined = process.env.PATH,
): string | null {
	if (!name || /[\0\r\n]/.test(name)) return null;
	if (name.includes("/")) {
		try {
			fs.accessSync(name, fs.constants.X_OK);
			return name;
		} catch {
			return null;
		}
	}
	const dirs = (envPath ?? "").split(path.delimiter).filter(Boolean);
	for (const dir of dirs) {
		const candidate = path.join(dir, name);
		try {
			fs.accessSync(candidate, fs.constants.X_OK);
			return candidate;
		} catch {
			// próximo diretório
		}
	}
	return null;
}

export function checkLinuxAppDependencies(
	options: {
		finder?: (bin: string) => string | null;
		hasGpu?: () => boolean;
	} = {},
): LinuxAppDependencyStatus {
	const finder = options.finder ?? ((bin) => findExecutableInPath(bin));
	const hasGpu = options.hasGpu ?? (() => fs.existsSync("/dev/dri/renderD128"));
	const labwc = Boolean(finder("labwc"));
	const wayvnc = Boolean(finder("wayvnc"));
	const missing: string[] = [];
	if (!labwc) missing.push("labwc");
	if (!wayvnc) missing.push("wayvnc");

	const presets: LinuxAppPreset[] = PRESET_DEFINITIONS.map((def) => {
		const candidates = [def.command, ...(def.fallbackCommands ?? [])];
		const matched = candidates.find((c) => Boolean(finder(c)));
		return {
			id: def.id,
			label: def.label,
			command: matched ?? def.command,
			...(def.args ? { args: [...def.args] } : {}),
			installed: Boolean(matched),
		};
	});

	return {
		ok: missing.length === 0,
		labwc,
		wayvnc,
		gpu: hasGpu(),
		missing,
		...(missing.length > 0 ? { installCommand: INSTALL_CMD } : {}),
		presets,
	};
}

export function buildHeadlessEnv(params: {
	baseEnv: NodeJS.ProcessEnv;
	runtimeDir: string;
	waylandDisplay?: string;
	display?: string;
	renderer: "gles2" | "pixman";
	isCompositor: boolean;
}): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...params.baseEnv };
	// Remove o display do host para impedir qualquer janela externa no Niri.
	delete env.WAYLAND_DISPLAY;
	delete env.DISPLAY;
	delete env.NIRI_SOCKET;
	delete env.SWAYSOCK;
	delete env.HYPRLAND_INSTANCE_SIGNATURE;

	env.XDG_RUNTIME_DIR = params.runtimeDir;

	if (params.isCompositor) {
		env.WLR_BACKENDS = "headless";
		env.WLR_HEADLESS_OUTPUTS = "1";
		env.WLR_LIBINPUT_NO_DEVICES = "1";
		env.WLR_RENDERER = params.renderer;
		env.WLR_NO_HARDWARE_CURSORS = "1";
	} else {
		if (params.waylandDisplay) env.WAYLAND_DISPLAY = params.waylandDisplay;
		if (params.display) env.DISPLAY = params.display;
		env.MOZ_ENABLE_WAYLAND = "1";
		env.ELECTRON_OZONE_PLATFORM_HINT = "auto";
		env.GDK_BACKEND = "wayland,x11";
		env.QT_QPA_PLATFORM = "wayland;xcb";
	}
	return env;
}

function linkHostAudio(hostRuntimeDir: string | undefined, isolatedDir: string): void {
	if (!hostRuntimeDir || hostRuntimeDir === isolatedDir) return;
	for (const entry of ["pipewire-0", "pipewire-0.lock", "pulse"]) {
		const src = path.join(hostRuntimeDir, entry);
		const dst = path.join(isolatedDir, entry);
		try {
			if (!fs.existsSync(src)) continue;
			fs.symlinkSync(src, dst);
		} catch {
			// áudio opcional
		}
	}
}

function listX11Sockets(): Set<string> {
	try {
		return new Set(fs.readdirSync("/tmp/.X11-unix").filter((n) => /^X\d+$/.test(n)));
	} catch {
		return new Set();
	}
}

async function waitForNewX11Socket(
	before: Set<string>,
	timeoutMs = 1500,
): Promise<string | undefined> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const after = listX11Sockets();
		const created = Array.from(after).find((s) => !before.has(s));
		if (created) return `:${created.slice(1)}`;
		await new Promise((r) => setTimeout(r, 80));
	}
	return undefined;
}

async function waitForWaylandSocket(runtimeDir: string, timeoutMs = 8000): Promise<string> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const entries = fs.readdirSync(runtimeDir);
			const sock = entries.find((e) => /^wayland-\d+$/.test(e));
			if (sock) return sock;
		} catch {
			// aguarda criação
		}
		await new Promise((r) => setTimeout(r, 80));
	}
	throw new Error("Tempo esgotado aguardando o compositor headless iniciar.");
}

async function waitForUnixSocket(socketPath: string, timeoutMs = 6000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const ok = await new Promise<boolean>((resolve) => {
			const socket = net.connect({ path: socketPath });
			socket.once("connect", () => {
				socket.destroy();
				resolve(true);
			});
			socket.once("error", () => {
				socket.destroy();
				resolve(false);
			});
		});
		if (ok) return;
		await new Promise((r) => setTimeout(r, 80));
	}
	throw new Error("Tempo esgotado aguardando o servidor VNC (wayvnc) responder.");
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
	const len = payload.length;
	let header: Buffer;
	if (len < 126) {
		header = Buffer.allocUnsafe(2);
		header[0] = 0x80 | (opcode & 0x0f);
		header[1] = len;
	} else if (len < 65536) {
		header = Buffer.allocUnsafe(4);
		header[0] = 0x80 | (opcode & 0x0f);
		header[1] = 126;
		header.writeUInt16BE(len, 2);
	} else {
		header = Buffer.allocUnsafe(10);
		header[0] = 0x80 | (opcode & 0x0f);
		header[1] = 127;
		header.writeBigUInt64BE(BigInt(len), 2);
	}
	return Buffer.concat([header, payload]);
}

function tokensEqual(a: string, b: string): boolean {
	const ba = Buffer.from(a);
	const bb = Buffer.from(b);
	if (ba.length !== bb.length) return false;
	return crypto.timingSafeEqual(ba, bb);
}

export interface WsTcpBridge {
	url: string;
	port: number;
	close(): Promise<void>;
}

/**
 * Ponte mínima RFC 6455 (WebSocket binário ↔ TCP loopback) sem dependências externas.
 * Protegida por token efêmero na query string (`?token=...`) comparado em tempo constante.
 */
export async function startWsTcpBridge(
	target: number | string,
	token: string,
): Promise<WsTcpBridge> {
	const sockets = new Set<net.Socket>();
	const server = http.createServer((_req, res) => {
		res.writeHead(404);
		res.end();
	});

	server.on("upgrade", (req, rawClient, head) => {
		const client = rawClient as net.Socket;
		const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
		const provided = reqUrl.searchParams.get("token") ?? "";
		const key = req.headers["sec-websocket-key"];
		if (!tokensEqual(provided, token) || typeof key !== "string" || !key) {
			client.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
			client.destroy();
			return;
		}

		const accept = crypto.createHash("sha1").update(key + WS_GUID).digest("base64");
		const headers = [
			"HTTP/1.1 101 Switching Protocols",
			"Upgrade: websocket",
			"Connection: Upgrade",
			`Sec-WebSocket-Accept: ${accept}`,
		];
		const proto = req.headers["sec-websocket-protocol"];
		if (typeof proto === "string" && proto.includes("binary")) {
			headers.push("Sec-WebSocket-Protocol: binary");
		}
		client.write(`${headers.join("\r\n")}\r\n\r\n`);

		const upstream =
			typeof target === "string"
				? net.connect({ path: target })
				: net.connect({ host: "127.0.0.1", port: target });
		sockets.add(client);
		sockets.add(upstream);

		let buffer: Buffer = head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
		let closed = false;
		const teardown = () => {
			if (closed) return;
			closed = true;
			sockets.delete(client);
			sockets.delete(upstream);
			if (!client.destroyed) client.destroy();
			if (!upstream.destroyed) upstream.destroy();
		};

		const parseFrames = () => {
			while (buffer.length >= 2) {
				const b0 = buffer[0]!;
				const b1 = buffer[1]!;
				const opcode = b0 & 0x0f;
				const masked = (b1 & 0x80) !== 0;
				let payloadLen = b1 & 0x7f;
				let offset = 2;

				if (payloadLen === 126) {
					if (buffer.length < 4) return;
					payloadLen = buffer.readUInt16BE(2);
					offset = 4;
				} else if (payloadLen === 127) {
					if (buffer.length < 10) return;
					const big = buffer.readBigUInt64BE(2);
					if (big > BigInt(16 * 1024 * 1024)) {
						teardown();
						return;
					}
					payloadLen = Number(big);
					offset = 10;
				}

				const maskLen = masked ? 4 : 0;
				const frameLen = offset + maskLen + payloadLen;
				if (buffer.length < frameLen) return;

				const maskKey = masked ? buffer.subarray(offset, offset + 4) : null;
				const payload = Buffer.from(buffer.subarray(offset + maskLen, frameLen));
				buffer = buffer.subarray(frameLen);

				if (maskKey) {
					for (let i = 0; i < payload.length; i++) {
						payload[i] = payload[i]! ^ maskKey[i & 3]!;
					}
				}

				if (opcode === 0x08) {
					if (!client.destroyed) client.write(encodeWsFrame(0x08, Buffer.alloc(0)));
					teardown();
					return;
				}
				if (opcode === 0x09) {
					if (!client.destroyed) client.write(encodeWsFrame(0x0a, payload));
					continue;
				}
				if (opcode === 0x02 || opcode === 0x00 || opcode === 0x01) {
					if (!upstream.destroyed && payload.length > 0) upstream.write(payload);
				}
			}
		};

		client.on("data", (chunk: Buffer) => {
			buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
			parseFrames();
		});
		upstream.on("data", (chunk: Buffer) => {
			if (!client.destroyed) client.write(encodeWsFrame(0x02, chunk));
		});
		client.on("error", teardown);
		client.on("close", teardown);
		upstream.on("error", teardown);
		upstream.on("close", teardown);
		if (buffer.length > 0) parseFrames();
	});

	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve());
	});
	const addr = server.address();
	const port = typeof addr === "object" && addr ? addr.port : 0;
	if (!port) throw new Error("Falha ao iniciar ponte WebSocket local.");

	return {
		port,
		url: `ws://127.0.0.1:${port}/vnc?token=${encodeURIComponent(token)}`,
		close: () =>
			new Promise<void>((resolve) => {
				for (const s of sockets) s.destroy();
				sockets.clear();
				server.close(() => resolve());
			}),
	};
}

function killProcessGroup(proc: ChildProcess | undefined): void {
	if (!proc || proc.exitCode !== null || !proc.pid) return;
	const pid = proc.pid;
	try {
		process.kill(-pid, "SIGTERM");
	} catch {
		try {
			proc.kill("SIGTERM");
		} catch {
			return;
		}
	}
	const timer = setTimeout(() => {
		try {
			process.kill(-pid, "SIGKILL");
		} catch {
			try {
				proc.kill("SIGKILL");
			} catch {
				// já encerrado
			}
		}
	}, 1500);
	timer.unref();
}

interface ManagedLinuxSession {
	info: LinuxAppSessionInfo;
	runtimeDir: string;
	compositor?: ChildProcess;
	vnc?: ChildProcess;
	app?: ChildProcess;
	bridge?: WsTcpBridge;
	maximizeTimers: NodeJS.Timeout[];
}

export class LinuxAppPortalManager {
	readonly #sessions = new Map<string, ManagedLinuxSession>();

	check(): LinuxAppDependencyStatus {
		return checkLinuxAppDependencies();
	}

	getStatus(nodeId: string): LinuxAppSessionInfo | null {
		const session = this.#sessions.get(nodeId);
		return session ? { ...session.info } : null;
	}

	list(): LinuxAppSessionInfo[] {
		return Array.from(this.#sessions.values(), (s) => ({ ...s.info }));
	}

	/**
	 * Dispara o atalho `Super+m` dentro do `labwc` isolado para maximizar a janela ativa.
	 * `Maximize` é idempotente — seguro repetir após apps lentos (ex.: Spotify/Godot/Blender) terminarem de mapear.
	 */
	maximize(nodeId: string): boolean {
		const session = this.#sessions.get(nodeId);
		if (!session || session.info.state !== "running" || !session.info.waylandDisplay) return false;
		try {
			const proc = spawn("wtype", ["-M", "logo", "-k", "m", "-m", "logo"], {
				stdio: "ignore",
				env: buildHeadlessEnv({
					baseEnv: process.env,
					runtimeDir: session.runtimeDir,
					waylandDisplay: session.info.waylandDisplay,
					display: session.info.display,
					renderer: session.info.renderer ?? "gles2",
					isCompositor: false,
				}),
			});
			proc.on("error", () => {
				// wtype opcional
			});
			proc.unref();
			return true;
		} catch {
			return false;
		}
	}

	async start(nodeId: string, config: LinuxAppConfig): Promise<LinuxAppStartResult> {
		const deps = this.check();
		if (!deps.ok) {
			return {
				ok: false,
				missingDeps: deps.missing,
				installCommand: deps.installCommand,
				error: `Instale ${deps.missing.join(" e ")} para abrir apps Linux dentro do Orquestra.`,
			};
		}

		let parsed: ParsedCommand;
		try {
			parsed = parseLinuxAppCommand(config.command, config.args);
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}

		const width = Math.max(320, Math.min(3840, Math.round(config.width ?? DEFAULT_WIDTH)));
		const height = Math.max(240, Math.min(2160, Math.round(config.height ?? DEFAULT_HEIGHT)));

		await this.stop(nodeId);

		const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-linux-"));
		fs.chmodSync(runtimeDir, 0o700);
		linkHostAudio(process.env.XDG_RUNTIME_DIR, runtimeDir);

		const renderer: "gles2" | "pixman" = deps.gpu ? "gles2" : "pixman";
		const session: ManagedLinuxSession = {
			runtimeDir,
			maximizeTimers: [],
			info: {
				nodeId,
				state: "running",
				renderer,
				width,
				height,
				command: [parsed.command, ...parsed.args].join(" "),
			},
		};
		this.#sessions.set(nodeId, session);

		try {
			const beforeX11 = listX11Sockets();
			const configDir = path.join(runtimeDir, "labwc");
			fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
			fs.writeFileSync(
				path.join(configDir, "rc.xml"),
				`<?xml version="1.0"?>
<labwc_config>
  <core><decoration>client</decoration><gap>0</gap></core>
  <placement><policy>center</policy></placement>
  <keyboard>
    <default />
    <keybind key="W-m">
      <action name="UnMaximize" />
      <action name="Maximize" />
    </keybind>
    <keybind key="W-f"><action name="ToggleFullscreen" /></keybind>
  </keyboard>
  <windowRules>
    <windowRule identifier="*" type="normal" serverDecoration="no" />
  </windowRules>
</labwc_config>\n`,
				{ mode: 0o600 },
			);

			const compositor = spawn("labwc", ["-C", configDir], {
				detached: true,
				stdio: "ignore",
				env: buildHeadlessEnv({
					baseEnv: process.env,
					runtimeDir,
					renderer,
					isCompositor: true,
				}),
			});
			compositor.unref();
			session.compositor = compositor;

			const waylandDisplay = await waitForWaylandSocket(runtimeDir);
			session.info.waylandDisplay = waylandDisplay;

			// Aguarda socket Xwayland criado pelo labwc (essencial para Spotify / apps X11)
			const display = await waitForNewX11Socket(beforeX11, 1500);
			if (display) session.info.display = display;

			// Socket Unix privado em runtimeDir (0700): compatível com @novnc/novnc (RFB type None),
			// sem abrir porta TCP do VNC; autenticação fica na ponte WebSocket (token efêmero).
			const vncSocketPath = path.join(runtimeDir, "wayvnc.sock");
			const token = crypto.randomBytes(24).toString("base64url");
			const vncConfigPath = path.join(runtimeDir, "wayvnc.cfg");
			fs.writeFileSync(
				vncConfigPath,
				`use_relative_paths=false\nenable_auth=false\nenable_pam=false\n`,
				{ mode: 0o600 },
			);

			const vnc = spawn("wayvnc", ["-C", vncConfigPath, "-r", "-u", vncSocketPath], {
				detached: true,
				stdio: "ignore",
				env: buildHeadlessEnv({
					baseEnv: process.env,
					runtimeDir,
					waylandDisplay,
					display,
					renderer,
					isCompositor: false,
				}),
			});
			vnc.unref();
			session.vnc = vnc;
			await waitForUnixSocket(vncSocketPath);

			const bridge = await startWsTcpBridge(vncSocketPath, token);
			session.bridge = bridge;

			const appProc = spawn(parsed.command, parsed.args, {
				detached: true,
				stdio: "ignore",
				env: buildHeadlessEnv({
					baseEnv: process.env,
					runtimeDir,
					waylandDisplay,
					display,
					renderer,
					isCompositor: false,
				}),
			});
			appProc.unref();
			session.app = appProc;
			session.info.pid = appProc.pid;
			session.info.wsUrl = bridge.url;

			// Apps CEF/Wayland lentos (ex.: Spotify, Blender, Godot) ignoram Maximize no mapa inicial.
			// Reenvia Super+m (idempotente) após estabilizarem na tela.
			for (const delay of [1500, 3800, 6500]) {
				const timer = setTimeout(() => {
					if (this.#sessions.get(nodeId) === session && session.info.state === "running") {
						this.maximize(nodeId);
					}
				}, delay);
				timer.unref();
				session.maximizeTimers.push(timer);
			}

			appProc.once("error", (err) => {
				if (this.#sessions.get(nodeId) !== session) return;
				session.info.state = "error";
				session.info.error = `Não foi possível executar “${parsed.command}”: ${err.message}`;
			});
			appProc.once("exit", (code) => {
				if (this.#sessions.get(nodeId) !== session) return;
				session.info.state = code === 0 || code === null ? "stopped" : "error";
				if (code && code !== 0) {
					session.info.error = `Aplicativo encerrado com código ${code}.`;
				}
			});
			compositor.once("exit", () => {
				if (this.#sessions.get(nodeId) !== session) return;
				void this.stop(nodeId);
			});

			return { ok: true, session: { ...session.info } };
		} catch (err) {
			await this.stop(nodeId);
			return {
				ok: false,
				error: err instanceof Error ? err.message : String(err),
			};
		}
	}

	async stop(nodeId: string): Promise<boolean> {
		const session = this.#sessions.get(nodeId);
		if (!session) return false;
		this.#sessions.delete(nodeId);
		for (const timer of session.maximizeTimers) clearTimeout(timer);
		session.maximizeTimers.length = 0;
		killProcessGroup(session.app);
		killProcessGroup(session.vnc);
		killProcessGroup(session.compositor);
		if (session.bridge) {
			await session.bridge.close().catch(() => {});
		}
		try {
			fs.rmSync(session.runtimeDir, { recursive: true, force: true });
		} catch {
			// diretório já limpo
		}
		return true;
	}

	async stopAll(): Promise<void> {
		const ids = Array.from(this.#sessions.keys());
		await Promise.all(ids.map((id) => this.stop(id)));
	}
}
