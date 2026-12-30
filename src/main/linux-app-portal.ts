/**
 * Gerenciador seguro de apps Linux embutidos em sessão Wayland/Xwayland isolada
 * (`labwc` headless + `wayvnc` em 127.0.0.1 + ponte WebSocket RFC 6455 efêmera).
 *
 * - Não abre janela externa no compositor do usuário (Niri).
 * - Preserva o áudio do host via symlinks de PipeWire / PulseAudio no runtime isolado.
 * - Nunca usa `shell: true` e restringe todas as portas a `127.0.0.1` com token efêmero.
 */

import { type ChildProcess, execFile as execFileCb, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
	LinuxAppConfig,
	LinuxAppDependencyStatus,
	LinuxAppPreset,
	LinuxAppSessionInfo,
	LinuxAppStartResult,
} from "../shared/types.ts";
import { applyIsolatedProfileArgs, resolveSafeProfileDir } from "./linux-app-profiles.ts";
import { applyHeadlessResolution, type HeadlessResizeResult } from "./linux-app-resize.ts";
import {
	buildRfbClickSequence,
	buildRfbScrollSequence,
	encodeRfbPointerEvent,
	type RfbMouseButton,
	sendRfbPointerEvents,
} from "./linux-app-rfb.ts";

const execFile = promisify(execFileCb);
const CLI_TOOL_TIMEOUT_MS = 10_000;

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 720;
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const INSTALL_CMD = "sudo pacman -S labwc wayvnc";
const PROFILE_LOCK_APP_RE =
	/\b(?:spotify|spotify-launcher|firefox|chromium|google-chrome(?:-stable)?|chrome|brave)\b/i;
const ALREADY_OPEN_STDERR_RE =
	/already\s+running|another\s+instance|existing\s+(?:browser\s+)?session|singleton|profile\s+in\s+use|lock\s*file|já\s+está\s+(?:aberto|em\s+execução)/i;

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

function expandHomeToken(token: string): string {
	if (token === "~") return os.homedir();
	if (token.startsWith("~/")) return path.join(os.homedir(), token.slice(2));
	return token;
}

export function detectWayvncKeyboardLayout(
	env: NodeJS.ProcessEnv = process.env,
): string | undefined {
	const locale = (env.LC_ALL || env.LC_MESSAGES || env.LANG || "").trim();
	if (/^pt[-_]BR/i.test(locale)) {
		return "br";
	}
	return undefined;
}

const WTYPE_MODIFIER_MAP: Record<string, string> = {
	ctrl: "ctrl",
	control: "ctrl",
	alt: "alt",
	shift: "shift",
	super: "logo",
	meta: "logo",
	logo: "logo",
};

const WTYPE_KEY_MAP: Record<string, string> = {
	enter: "Return",
	return: "Return",
	esc: "Escape",
	escape: "Escape",
	tab: "Tab",
	space: "space",
	backspace: "BackSpace",
	delete: "Delete",
	del: "Delete",
	up: "Up",
	down: "Down",
	left: "Left",
	right: "Right",
	home: "Home",
	end: "End",
	pageup: "Prior",
	pagedown: "Next",
	f1: "F1",
	f2: "F2",
	f3: "F3",
	f4: "F4",
	f5: "F5",
	f6: "F6",
	f7: "F7",
	f8: "F8",
	f9: "F9",
	f10: "F10",
	f11: "F11",
	f12: "F12",
};

/**
 * Converte uma especificação de tecla ou atalho (ex.: `enter`, `ctrl+shift+t`)
 * em argumentos seguros para `wtype`, sem uso de shell.
 */
export function buildWtypeKeyArgs(spec: string): string[] {
	if (typeof spec !== "string" || /[\0\r\n]/.test(spec)) {
		throw new Error("Especificação de tecla contém caracteres de controle inválidos.");
	}
	const trimmed = spec.trim();
	if (!trimmed) {
		throw new Error("Informe uma tecla ou atalho válido.");
	}

	const rawParts = trimmed.split("+").map((part) => part.trim());
	if (rawParts.some((part) => !part || /\s/.test(part))) {
		throw new Error(`Especificação de tecla inválida: "${spec}".`);
	}

	const keyRaw = rawParts[rawParts.length - 1]!;
	const modRaws = rawParts.slice(0, -1);

	const modifiers: string[] = [];
	for (const modRaw of modRaws) {
		const mod = WTYPE_MODIFIER_MAP[modRaw.toLowerCase()];
		if (!mod) {
			throw new Error(`Modificador de tecla desconhecido: "${modRaw}".`);
		}
		if (!modifiers.includes(mod)) {
			modifiers.push(mod);
		}
	}

	if (modRaws.length === 0 && WTYPE_MODIFIER_MAP[keyRaw.toLowerCase()]) {
		throw new Error(`Informe uma tecla principal além do modificador "${keyRaw}".`);
	}

	const mappedKey = WTYPE_KEY_MAP[keyRaw.toLowerCase()] ?? keyRaw;
	const args: string[] = [];
	for (const mod of modifiers) {
		args.push("-M", mod);
	}
	args.push("-k", mappedKey);
	for (let i = modifiers.length - 1; i >= 0; i--) {
		args.push("-m", modifiers[i]!);
	}
	return args;
}

function formatCliToolError(tool: string, err: unknown): string {
	const errObj = err as NodeJS.ErrnoException & { stderr?: string; killed?: boolean };
	if (errObj?.code === "ENOENT") {
		return `Utilitário "${tool}" não encontrado no sistema.`;
	}
	if (errObj?.killed) {
		return `Tempo esgotado ao executar "${tool}".`;
	}
	const stderr = typeof errObj?.stderr === "string" ? errObj.stderr.trim() : "";
	if (stderr) {
		return `Falha ao executar "${tool}": ${stderr}`;
	}
	return err instanceof Error ? err.message : String(err);
}

export interface StderrCollector {
	push(chunk: Buffer | string): void;
	tail(): string;
}

export function createStderrCollector(maxChars = 1500): StderrCollector {
	const limit = Math.max(0, maxChars);
	let buffer = "";
	return {
		push(chunk: Buffer | string) {
			if (limit === 0) {
				buffer = "";
				return;
			}
			const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
			if (!text) return;
			buffer += text;
			if (buffer.length > limit) {
				buffer = buffer.slice(-limit);
			}
		},
		tail() {
			return buffer.trim();
		},
	};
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
	const rawCommand = tokens[0]?.trim();
	if (!rawCommand) {
		throw new Error("Comando vazio.");
	}
	const command = expandHomeToken(rawCommand);
	const args = tokens.slice(1).map(expandHomeToken);
	if (extraArgs) {
		for (const arg of extraArgs) {
			if (typeof arg !== "string") continue;
			if (/[\0\r\n]/.test(arg)) {
				throw new Error("Argumento contém caracteres inválidos.");
			}
			args.push(expandHomeToken(arg));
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
	const wlrRandr = Boolean(finder("wlr-randr"));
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
		wlrRandr,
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

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) {
		return Promise.reject(
			signal.reason instanceof Error ? signal.reason : new Error("Operação cancelada."),
		);
	}
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(
				signal?.reason instanceof Error ? signal.reason : new Error("Operação cancelada."),
			);
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function createProcessAbort(
	proc: ChildProcess,
	label: string,
): {
	signal: AbortSignal;
	raceError: Promise<never>;
	cleanup: () => void;
} {
	const controller = new AbortController();
	let rejectFn!: (err: Error) => void;
	const raceError = new Promise<never>((_resolve, reject) => {
		rejectFn = reject;
	});
	// Evita unhandledRejection caso o cleanup já tenha encerrado a espera.
	raceError.catch(() => {});

	const fail = (err: Error) => {
		if (controller.signal.aborted) return;
		controller.abort(err);
		rejectFn(err);
	};
	const onError = (err: Error) => {
		fail(new Error(`Falha ao iniciar ${label}: ${err.message}`));
	};
	const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
		const detail =
			code !== null
				? `código ${code}`
				: signal
					? `sinal ${signal}`
					: "motivo desconhecido";
		fail(new Error(`${label} encerrou inesperadamente durante a inicialização (${detail}).`));
	};

	if (proc.exitCode !== null || proc.signalCode !== null) {
		onExit(proc.exitCode, proc.signalCode);
	} else {
		proc.once("error", onError);
		proc.once("exit", onExit);
	}

	return {
		signal: controller.signal,
		raceError,
		cleanup: () => {
			proc.off("error", onError);
			proc.off("exit", onExit);
		},
	};
}

async function waitForNewX11Socket(
	before: Set<string>,
	timeoutMs = 1500,
	signal?: AbortSignal,
): Promise<string | undefined> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (signal?.aborted) {
			throw signal.reason instanceof Error
				? signal.reason
				: new Error("Operação cancelada.");
		}
		const after = listX11Sockets();
		const created = Array.from(after).find((s) => !before.has(s));
		if (created) return `:${created.slice(1)}`;
		await sleepWithAbort(80, signal);
	}
	return undefined;
}

async function waitForWaylandSocket(
	runtimeDir: string,
	timeoutMs = 8000,
	signal?: AbortSignal,
): Promise<string> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (signal?.aborted) {
			throw signal.reason instanceof Error
				? signal.reason
				: new Error("Operação cancelada.");
		}
		try {
			const entries = fs.readdirSync(runtimeDir);
			const sock = entries.find((e) => /^wayland-\d+$/.test(e));
			if (sock) return sock;
		} catch {
			// aguarda criação
		}
		await sleepWithAbort(80, signal);
	}
	throw new Error("Tempo esgotado aguardando o compositor headless iniciar.");
}

async function waitForUnixSocket(
	socketPath: string,
	timeoutMs = 6000,
	signal?: AbortSignal,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (signal?.aborted) {
			throw signal.reason instanceof Error
				? signal.reason
				: new Error("Operação cancelada.");
		}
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
		await sleepWithAbort(80, signal);
	}
	throw new Error("Tempo esgotado aguardando o servidor VNC (wayvnc) responder.");
}

function encodeWsHeader(opcode: number, len: number): Buffer {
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
	return header;
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
	return Buffer.concat([encodeWsHeader(opcode, payload.length), payload]);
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
	closeSync?(): void;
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
		client.setNoDelay(true);
		upstream.setNoDelay(true);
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
			if (client.destroyed) return;
			const header = encodeWsHeader(0x02, chunk.length);
			client.cork();
			client.write(header);
			const ok = client.write(chunk);
			client.uncork();
			if (!ok && !upstream.destroyed) upstream.pause();
		});
		client.on("drain", () => {
			if (!upstream.destroyed) upstream.resume();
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
		closeSync: () => {
			for (const s of sockets) s.destroy();
			sockets.clear();
			try {
				server.close();
			} catch {
				// servidor já fechado
			}
		},
	};
}

function sendSigtermToProcessGroup(proc: ChildProcess | undefined): boolean {
	if (!proc || proc.exitCode !== null || !proc.pid) return false;
	const pid = proc.pid;
	try {
		process.kill(-pid, "SIGTERM");
		return true;
	} catch {
		try {
			proc.kill("SIGTERM");
			return true;
		} catch {
			return false;
		}
	}
}

function killProcessGroup(proc: ChildProcess | undefined): void {
	if (!sendSigtermToProcessGroup(proc) || !proc?.pid) return;
	const pid = proc.pid;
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
	vncSocketPath?: string;
	ready: boolean;
	compositor?: ChildProcess;
	vnc?: ChildProcess;
	app?: ChildProcess;
	bridge?: WsTcpBridge;
	maximizeTimers: NodeJS.Timeout[];
}

export interface LinuxAppPortalManagerOptions {
	onStatusChange?: (info: LinuxAppSessionInfo) => void;
	profilesDir?: string;
}

export class LinuxAppPortalManager {
	readonly #sessions = new Map<string, ManagedLinuxSession>();
	readonly #onStatusChange?: (info: LinuxAppSessionInfo) => void;
	readonly #profilesDir?: string;
	#x11Lock: Promise<void> = Promise.resolve();

	constructor(options?: LinuxAppPortalManagerOptions) {
		this.#onStatusChange = options?.onStatusChange;
		this.#profilesDir = options?.profilesDir;
	}

	#emitStatus(session: ManagedLinuxSession): void {
		if (!this.#onStatusChange) return;
		try {
			this.#onStatusChange({ ...session.info });
		} catch {
			// callback externo não deve interromper o ciclo da sessão
		}
	}

	async #withX11Lock<T>(fn: () => Promise<T>): Promise<T> {
		const previous = this.#x11Lock;
		let release!: () => void;
		this.#x11Lock = new Promise<void>((resolve) => {
			release = resolve;
		});
		await previous;
		try {
			return await fn();
		} finally {
			release();
		}
	}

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

	#getActiveSession(nodeId: string): ManagedLinuxSession | null {
		const session = this.#sessions.get(nodeId);
		if (!session || session.info.state !== "running" || !session.info.waylandDisplay) {
			return null;
		}
		return session;
	}

	#buildToolEnv(session: ManagedLinuxSession): NodeJS.ProcessEnv {
		return buildHeadlessEnv({
			baseEnv: process.env,
			runtimeDir: session.runtimeDir,
			waylandDisplay: session.info.waylandDisplay,
			display: session.info.display,
			renderer: session.info.renderer ?? "gles2",
			isCompositor: false,
		});
	}

	/**
	 * Dispara o atalho `Super+m` dentro do `labwc` isolado para maximizar a janela ativa.
	 * `Maximize` é idempotente — seguro repetir após apps lentos (ex.: Spotify/Godot/Blender) terminarem de mapear.
	 */
	maximize(nodeId: string): boolean {
		const session = this.#getActiveSession(nodeId);
		if (!session) return false;
		try {
			const proc = spawn("wtype", ["-M", "logo", "-k", "m", "-m", "logo"], {
				stdio: "ignore",
				env: this.#buildToolEnv(session),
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

	/**
	 * Captura a tela do compositor Wayland isolado usando `grim` sem shell.
	 */
	async screenshot(
		nodeId: string,
		outPath?: string,
	): Promise<{ ok: boolean; path?: string; bytes?: number; error?: string }> {
		const session = this.#getActiveSession(nodeId);
		if (!session) {
			return {
				ok: false,
				error: `Nenhuma sessão Linux ativa encontrada para o nó "${nodeId}".`,
			};
		}

		let targetPath: string;
		if (outPath === undefined) {
			targetPath = path.join(
				os.tmpdir(),
				`orq-app-shot-${crypto.randomBytes(6).toString("hex")}.png`,
			);
		} else {
			if (/[\0\r\n]/.test(outPath) || !outPath.trim()) {
				return { ok: false, error: "Caminho de saída inválido para a captura de tela." };
			}
			targetPath = path.resolve(outPath);
			try {
				fs.mkdirSync(path.dirname(targetPath), { recursive: true });
			} catch (err) {
				return {
					ok: false,
					error: `Não foi possível preparar o diretório da captura: ${err instanceof Error ? err.message : String(err)}`,
				};
			}
		}

		try {
			await execFile("grim", [targetPath], {
				timeout: CLI_TOOL_TIMEOUT_MS,
				env: this.#buildToolEnv(session),
			});
			try {
				fs.chmodSync(targetPath, 0o600);
			} catch {
				// melhor esforço
			}
			const stat = fs.statSync(targetPath);
			return { ok: true, path: targetPath, bytes: stat.size };
		} catch (err) {
			return { ok: false, error: formatCliToolError("grim", err) };
		}
	}

	/**
	 * Digita texto na sessão Wayland isolada via `wtype -- <text>` sem shell.
	 */
	async typeText(nodeId: string, text: string): Promise<{ ok: boolean; error?: string }> {
		const session = this.#getActiveSession(nodeId);
		if (!session) {
			return {
				ok: false,
				error: `Nenhuma sessão Linux ativa encontrada para o nó "${nodeId}".`,
			};
		}
		if (typeof text !== "string" || text.length === 0 || text.includes("\0")) {
			return {
				ok: false,
				error: "Informe um texto não vazio e sem caracteres nulos para digitação.",
			};
		}
		try {
			await execFile("wtype", ["--", text], {
				timeout: CLI_TOOL_TIMEOUT_MS,
				env: this.#buildToolEnv(session),
			});
			return { ok: true };
		} catch (err) {
			return { ok: false, error: formatCliToolError("wtype", err) };
		}
	}

	/**
	 * Envia uma tecla ou atalho validado via `wtype` para a sessão Wayland isolada.
	 */
	async sendKey(nodeId: string, key: string): Promise<{ ok: boolean; error?: string }> {
		const session = this.#getActiveSession(nodeId);
		if (!session) {
			return {
				ok: false,
				error: `Nenhuma sessão Linux ativa encontrada para o nó "${nodeId}".`,
			};
		}
		let args: string[];
		try {
			args = buildWtypeKeyArgs(key);
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
		try {
			await execFile("wtype", args, {
				timeout: CLI_TOOL_TIMEOUT_MS,
				env: this.#buildToolEnv(session),
			});
			return { ok: true };
		} catch (err) {
			return { ok: false, error: formatCliToolError("wtype", err) };
		}
	}

	/**
	 * Envia clique simples ou duplo via protocolo RFB 3.8 no socket Unix privado do `wayvnc`.
	 */
	async click(
		nodeId: string,
		x: number,
		y: number,
		opts: { button?: RfbMouseButton; double?: boolean } = {},
	): Promise<{ ok: boolean; error?: string }> {
		const session = this.#getActiveSession(nodeId);
		if (!session?.vncSocketPath) {
			return {
				ok: false,
				error: `Nenhuma sessão Linux ativa encontrada para o nó "${nodeId}".`,
			};
		}
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			return { ok: false, error: "Coordenadas x e y devem ser números válidos." };
		}
		return sendRfbPointerEvents(
			session.vncSocketPath,
			buildRfbClickSequence({ x, y, button: opts.button, double: opts.double }),
		);
	}

	/**
	 * Move o ponteiro do mouse para `(x, y)` via RFB 3.8.
	 */
	async movePointer(
		nodeId: string,
		x: number,
		y: number,
	): Promise<{ ok: boolean; error?: string }> {
		const session = this.#getActiveSession(nodeId);
		if (!session?.vncSocketPath) {
			return {
				ok: false,
				error: `Nenhuma sessão Linux ativa encontrada para o nó "${nodeId}".`,
			};
		}
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			return { ok: false, error: "Coordenadas x e y devem ser números válidos." };
		}
		return sendRfbPointerEvents(session.vncSocketPath, [encodeRfbPointerEvent(0, x, y)]);
	}

	/**
	 * Rola a roda do mouse verticalmente em `(x, y)` (`dy > 0` para baixo, `dy < 0` para cima).
	 */
	async scroll(
		nodeId: string,
		dy: number,
		opts: { x?: number; y?: number } = {},
	): Promise<{ ok: boolean; error?: string }> {
		const session = this.#getActiveSession(nodeId);
		if (!session?.vncSocketPath) {
			return {
				ok: false,
				error: `Nenhuma sessão Linux ativa encontrada para o nó "${nodeId}".`,
			};
		}
		if (!Number.isFinite(dy)) {
			return { ok: false, error: "O deslocamento vertical (dy) deve ser numérico." };
		}
		const x = opts.x ?? Math.round(session.info.width / 2);
		const y = opts.y ?? Math.round(session.info.height / 2);
		return sendRfbPointerEvents(session.vncSocketPath, buildRfbScrollSequence({ x, y, dy }));
	}

	/**
	 * Aguarda até que a sessão Linux atinja o estado desejado (`running` ou `stopped`) ou o timeout.
	 */
	async waitForState(
		nodeId: string,
		opts: { state?: "running" | "stopped"; timeoutMs?: number } = {},
	): Promise<{ ok: boolean; session?: LinuxAppSessionInfo | null; error?: string }> {
		const target = opts.state ?? "running";
		const timeoutMs = Math.max(200, Math.min(60_000, Math.round(opts.timeoutMs ?? 15_000)));
		const deadline = Date.now() + timeoutMs;
		while (Date.now() <= deadline) {
			const info = this.getStatus(nodeId);
			const current = info?.state ?? "stopped";
			if (current === target || (target === "stopped" && info === null)) {
				return { ok: true, session: info };
			}
			if (target === "running" && current === "error") {
				return {
					ok: false,
					session: info,
					error: info?.error ?? "O aplicativo entrou em estado de erro.",
				};
			}
			await new Promise((r) => setTimeout(r, 150));
		}
		return {
			ok: false,
			session: this.getStatus(nodeId),
			error: `Tempo esgotado (${timeoutMs} ms) aguardando estado "${target}".`,
		};
	}

	/**
	 * Redimensiona a saída headless (`HEADLESS-1`) via `wlr-randr` para encaixar 1:1
	 * no tamanho real do card/Modo Foco, eliminando barras pretas laterais.
	 */
	async resize(nodeId: string, width: number, height: number): Promise<HeadlessResizeResult> {
		const session = this.#getActiveSession(nodeId);
		if (!session) {
			return {
				ok: false,
				error: `Nenhuma sessão Linux ativa encontrada para o nó "${nodeId}".`,
			};
		}
		const res = await applyHeadlessResolution(this.#buildToolEnv(session), width, height);
		if (res.ok && res.width && res.height) {
			session.info.width = res.width;
			session.info.height = res.height;
			this.#emitStatus(session);
			const timer = setTimeout(() => {
				if (this.#sessions.get(nodeId) === session && session.info.state === "running") {
					this.maximize(nodeId);
				}
			}, 180);
			timer.unref();
			session.maximizeTimers.push(timer);
		}
		return res;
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
			ready: false,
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

			// Serializa criação do socket Xwayland entre cards concorrentes para evitar troca de DISPLAY.
			const { compositor, waylandDisplay, display } = await this.#withX11Lock(async () => {
				if (this.#sessions.get(nodeId) !== session) {
					throw new Error("Sessão cancelada antes de iniciar o compositor.");
				}
				const beforeX11 = listX11Sockets();
				const comp = spawn("labwc", ["-C", configDir], {
					detached: true,
					stdio: "ignore",
					env: buildHeadlessEnv({
						baseEnv: process.env,
						runtimeDir,
						renderer,
						isCompositor: true,
					}),
				});
				comp.unref();
				session.compositor = comp;

				const compAbort = createProcessAbort(comp, "labwc");
				try {
					const wlDisplay = await Promise.race([
						waitForWaylandSocket(runtimeDir, 8000, compAbort.signal),
						compAbort.raceError,
					]);
					// Aguarda socket Xwayland criado pelo labwc (essencial para Spotify / apps X11)
					const x11Display = await Promise.race([
						waitForNewX11Socket(beforeX11, 1500, compAbort.signal),
						compAbort.raceError,
					]);
					return { compositor: comp, waylandDisplay: wlDisplay, display: x11Display };
				} finally {
					compAbort.cleanup();
				}
			});

			session.info.waylandDisplay = waylandDisplay;
			if (display) session.info.display = display;

			// Aplica a resolução real no HEADLESS-1 assim que o labwc sobe (quando wlr-randr está instalado).
			if (deps.wlrRandr) {
				const initResize = await applyHeadlessResolution(
					buildHeadlessEnv({
						baseEnv: process.env,
						runtimeDir,
						waylandDisplay,
						display,
						renderer,
						isCompositor: false,
					}),
					width,
					height,
				);
				if (initResize.ok && initResize.width && initResize.height) {
					session.info.width = initResize.width;
					session.info.height = initResize.height;
				}
			}

			// Socket Unix privado em runtimeDir (0700): compatível com @novnc/novnc (RFB type None),
			// sem abrir porta TCP do VNC; autenticação fica na ponte WebSocket (token efêmero).
			const vncSocketPath = path.join(runtimeDir, "wayvnc.sock");
			session.vncSocketPath = vncSocketPath;
			const token = crypto.randomBytes(24).toString("base64url");
			const vncConfigPath = path.join(runtimeDir, "wayvnc.cfg");
			fs.writeFileSync(
				vncConfigPath,
				`use_relative_paths=false\nenable_auth=false\nenable_pam=false\n`,
				{ mode: 0o600 },
			);

			const keyboardLayout = detectWayvncKeyboardLayout();
			const wayvncArgs = [
				"-C",
				vncConfigPath,
				"-r",
				...(deps.gpu ? ["-g"] : []),
				"-f",
				"60",
				...(keyboardLayout ? ["-k", keyboardLayout] : []),
				"-u",
				vncSocketPath,
			];
			const vnc = spawn("wayvnc", wayvncArgs, {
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
			const vncAbort = createProcessAbort(vnc, "wayvnc");
			try {
				await Promise.race([
					waitForUnixSocket(vncSocketPath, 6000, vncAbort.signal),
					vncAbort.raceError,
				]);
			} finally {
				vncAbort.cleanup();
			}

			const bridge = await startWsTcpBridge(vncSocketPath, token);
			session.bridge = bridge;

			let appArgs = parsed.args;
			if (config.isolatedProfile) {
				const profileDir = resolveSafeProfileDir(nodeId, this.#profilesDir);
				appArgs = applyIsolatedProfileArgs(parsed.command, parsed.args, profileDir);
			}
			const startedAt = Date.now();
			const stderrCollector = createStderrCollector(1500);
			const appProc = spawn(parsed.command, appArgs, {
				detached: true,
				stdio: ["ignore", "ignore", "pipe"],
				env: buildHeadlessEnv({
					baseEnv: process.env,
					runtimeDir,
					waylandDisplay,
					display,
					renderer,
					isCompositor: false,
				}),
			});
			appProc.stderr?.on("data", (chunk: Buffer) => {
				stderrCollector.push(chunk);
			});
			appProc.unref();
			session.app = appProc;
			session.info.pid = appProc.pid;
			session.info.wsUrl = bridge.url;
			session.ready = true;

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
				for (const timer of session.maximizeTimers) clearTimeout(timer);
				session.maximizeTimers.length = 0;
				const tail = stderrCollector.tail();
				session.info.state = "error";
				session.info.exitCode = appProc.exitCode;
				if (tail) session.info.stderrTail = tail;
				session.info.error = `Não foi possível executar “${parsed.command}”: ${err.message}`;
				this.#emitStatus(session);
			});
			appProc.once("exit", (code) => {
				if (this.#sessions.get(nodeId) !== session) return;
				for (const timer of session.maximizeTimers) clearTimeout(timer);
				session.maximizeTimers.length = 0;
				const elapsedMs = Date.now() - startedAt;
				const tail = stderrCollector.tail();
				const isProfileLockApp = PROFILE_LOCK_APP_RE.test(session.info.command);
				const looksLikeAlreadyOpen =
					ALREADY_OPEN_STDERR_RE.test(tail) || (elapsedMs < 3000 && isProfileLockApp);

				session.info.exitCode = code;
				if ((code !== null && code !== 0) || looksLikeAlreadyOpen) {
					if (tail) session.info.stderrTail = tail;
				}

				if (code !== null && code !== 0) {
					session.info.state = "error";
					const base = `Aplicativo encerrado com código ${code}.`;
					session.info.error = looksLikeAlreadyOpen
						? `${base} Dica: parece haver outra instância deste aplicativo já aberta usando o mesmo perfil; feche-a ou inicie com um perfil separado.`
						: base;
				} else if (code === 0 && looksLikeAlreadyOpen) {
					session.info.state = "error";
					session.info.error =
						"O aplicativo fechou logo após abrir. Dica: parece haver outra instância já aberta usando o mesmo perfil (como Spotify, Chrome ou Firefox); feche a instância existente ou use um perfil separado.";
				} else {
					session.info.state = "stopped";
				}
				this.#emitStatus(session);
			});
			compositor.once("exit", (code) => {
				if (this.#sessions.get(nodeId) !== session) return;
				if (session.info.state === "running") {
					session.info.state = code && code !== 0 ? "error" : "stopped";
					session.info.exitCode = code;
					if (code && code !== 0 && !session.info.error) {
						session.info.error = `Compositor headless (labwc) encerrado com código ${code}.`;
					}
					this.#emitStatus(session);
				}
				void this.stop(nodeId);
			});

			this.#emitStatus(session);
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
		if (session.ready && session.info.state === "running") {
			session.info.state = "stopped";
			this.#emitStatus(session);
		}
		session.app?.stderr?.destroy();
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

	async stopMany(nodeIds: readonly string[]): Promise<number> {
		if (!nodeIds.length) return 0;
		const uniqueIds = Array.from(new Set(nodeIds));
		const results = await Promise.all(uniqueIds.map((id) => this.stop(id)));
		return results.filter(Boolean).length;
	}

	async stopAll(): Promise<void> {
		const ids = Array.from(this.#sessions.keys());
		await Promise.all(ids.map((id) => this.stop(id)));
	}

	stopAllSync(): void {
		const sessions = Array.from(this.#sessions.values());
		this.#sessions.clear();
		for (const session of sessions) {
			for (const timer of session.maximizeTimers) clearTimeout(timer);
			session.maximizeTimers.length = 0;
			session.app?.stderr?.destroy();
			sendSigtermToProcessGroup(session.app);
			sendSigtermToProcessGroup(session.vnc);
			sendSigtermToProcessGroup(session.compositor);
			if (session.bridge) {
				if (session.bridge.closeSync) {
					session.bridge.closeSync();
				} else {
					void session.bridge.close().catch(() => {});
				}
			}
			try {
				fs.rmSync(session.runtimeDir, { recursive: true, force: true });
			} catch {
				// diretório já limpo
			}
		}
	}
}
