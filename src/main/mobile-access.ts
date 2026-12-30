/**
 * Central de agentes no celular: um servidor HTTP pequeno, desligado por padrão, que só escuta no
 * endereço da rede Tailscale (que já cifra e autentica as máquinas) e exige um aparelho pareado.
 *
 * Expõe estados, a decisão de pedidos e mensagens a agentes parados. Não há terminal nem arquivos.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { AgentActivity } from "../shared/agent-activity.ts";
import type { MobileAccessStatus, MobileDevice, MobilePairing } from "../shared/mobile-access.ts";
import type { AppState } from "../shared/types.ts";
import type { AgentHub } from "./agent-hub.ts";
import { mobilePage } from "./mobile-page.ts";

const DEFAULT_PORT = 47_831;
const CODE_TTL_MS = 5 * 60_000;
const MAX_CODE_ATTEMPTS = 5;
const DEVICE_TTL_MS = 90 * 86_400_000;
const MAX_BODY_BYTES = 64 * 1024;
const RETRY_MS = 30_000;
const COOKIE = "orquestra_aparelho";
/** Sem letras e números que se confundem. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

interface StoredDevice extends MobileDevice {
	hash: string;
}

export interface MobileItem extends AgentActivity {
	name: string;
	workspace: string;
	canReply: boolean;
}

export interface MobileAccessDeps {
	file: string;
	list: () => MobileItem[];
	decide: (requestId: string, decision: unknown) => boolean;
	reply: (nodeId: string, text: string) => boolean;
	/** `null` quando a rede não está disponível. */
	findHost?: () => string | null;
	port?: number;
	now?: () => number;
}

/** Endereço IPv4 do Tailscale: interface própria e faixa 100.64.0.0/10. */
export function tailscaleAddress(interfaces = os.networkInterfaces()): string | null {
	for (const [name, list] of Object.entries(interfaces)) {
		if (!name.startsWith("tailscale")) continue;
		for (const item of list ?? []) {
			const [a, b] = item.address.split(".").map(Number);
			if (item.family === "IPv4" && a === 100 && b! >= 64 && b! <= 127) return item.address;
		}
	}
	return null;
}

const sha256 = (text: string): string => crypto.createHash("sha256").update(text).digest("hex");
const same = (a: string, b: string): boolean => {
	const [x, y] = [Buffer.from(sha256(a)), Buffer.from(sha256(b))];
	return crypto.timingSafeEqual(x, y);
};

export class MobileAccess {
	readonly #deps: MobileAccessDeps;
	readonly #now: () => number;
	#enabled = false;
	#devices: StoredDevice[] = [];
	#server: http.Server | null = null;
	#host: string | null = null;
	#port = 0;
	#error: string | null = null;
	#pairing: { code: string; expiresAt: number; attempts: number } | null = null;
	#timer: NodeJS.Timeout | null = null;
	#listening: Promise<void> | null = null;

	constructor(deps: MobileAccessDeps) {
		this.#deps = deps;
		this.#now = deps.now ?? Date.now;
		this.#load();
	}

	get status(): MobileAccessStatus {
		this.#dropExpired();
		return {
			enabled: this.#enabled,
			url: this.#server ? this.#origin() : null,
			error: this.#error,
			devices: this.#devices.map(({ hash: _hash, ...device }) => device),
		};
	}

	/** Liga o servidor se o usuário já o tinha ativado e acompanha a rede indo e voltando. */
	async start(): Promise<void> {
		if (!this.#enabled) return;
		await this.#listen();
		this.#timer ??= setInterval(() => void this.#listen(), RETRY_MS);
		this.#timer.unref();
	}

	async stop(): Promise<void> {
		if (this.#timer) clearInterval(this.#timer);
		this.#timer = null;
		this.#pairing = null;
		await this.#listening;
		await this.#close();
	}

	async setEnabled(enabled: boolean): Promise<MobileAccessStatus> {
		this.#enabled = enabled;
		this.#error = null;
		this.#save();
		if (enabled) await this.start();
		else await this.stop();
		return this.status;
	}

	createPairing(): MobilePairing | null {
		if (!this.#server) return null;
		const code = Array.from({ length: 8 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join("");
		this.#pairing = { code, expiresAt: this.#now() + CODE_TTL_MS, attempts: 0 };
		return { code, expiresAt: this.#pairing.expiresAt, link: `${this.#origin()}/#${code}` };
	}

	revoke(id: string): MobileAccessStatus {
		this.#devices = this.#devices.filter((d) => d.id !== id);
		this.#save();
		return this.status;
	}

	registerIpc(ipcMain: IpcMain, assertSender: (ev: IpcMainInvokeEvent) => void): void {
		const handle = (channel: string, fn: (arg: unknown) => unknown) =>
			ipcMain.handle(channel, (ev, arg: unknown) => {
				assertSender(ev);
				return fn(arg);
			});
		handle("mobile:status", () => this.status);
		handle("mobile:set-enabled", (enabled) => this.setEnabled(enabled === true));
		handle("mobile:pair", () => this.createPairing());
		handle("mobile:revoke", (id) => this.revoke(String(id)));
	}

	#origin(): string {
		return `http://${this.#host}:${this.#port}`;
	}

	async #close(): Promise<void> {
		const server = this.#server;
		this.#server = null;
		if (!server) return;
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}

	/** Uma tentativa por vez: o temporizador e o usuário podem pedir juntos. */
	#listen(): Promise<void> {
		this.#listening ??= this.#open().finally(() => {
			this.#listening = null;
		});
		return this.#listening;
	}

	async #open(): Promise<void> {
		const host = (this.#deps.findHost ?? tailscaleAddress)();
		if (this.#server && host === this.#host) return;
		await this.#close();
		if (!host) {
			this.#error = "Conecte este computador ao Tailscale para usar o celular.";
			return;
		}
		const server = http.createServer((req, res) => {
			this.#handle(req, res).catch(() => {
				if (!res.headersSent) this.#json(res, 400, { error: "Pedido inválido." });
				else res.destroy();
			});
		});
		server.requestTimeout = 10_000;
		server.headersTimeout = 5_000;
		server.maxConnections = 32;
		try {
			await new Promise<void>((resolve, reject) => {
				server.once("error", reject);
				server.listen(this.#deps.port ?? DEFAULT_PORT, host, resolve);
			});
			if (!this.#enabled) {
				server.close();
				return;
			}
			server.on("error", () => {});
			const address = server.address();
			this.#port = typeof address === "object" && address ? address.port : 0;
			this.#host = host;
			this.#server = server;
			this.#error = null;
		} catch (err) {
			this.#error =
				(err as NodeJS.ErrnoException).code === "EADDRINUSE"
					? "A porta 47831 já está em uso, talvez por outra janela do Orquestra."
					: "Não foi possível abrir o acesso pelo celular.";
		}
	}

	async #handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
		res.setHeader("Cache-Control", "no-store");
		res.setHeader("X-Content-Type-Options", "nosniff");
		res.setHeader("Referrer-Policy", "no-referrer");
		res.setHeader("X-Frame-Options", "DENY");
		// Impede que um site aberto no celular alcance o servidor com outro nome (DNS rebinding).
		if (req.headers.host !== `${this.#host}:${this.#port}`) return this.#json(res, 403, { error: "Endereço recusado." });
		const route = `${req.method} ${(req.url ?? "").split("?")[0]}`;
		if (route === "GET /") {
			const nonce = crypto.randomBytes(16).toString("base64");
			res.setHeader(
				"Content-Security-Policy",
				`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
			);
			res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
			res.end(mobilePage(nonce));
			return;
		}
		if (req.method === "POST" && req.headers.origin !== this.#origin()) {
			return this.#json(res, 403, { error: "Origem recusada." });
		}
		if (route === "POST /api/parear") return this.#pair(req, res);

		const device = this.#authenticate(req);
		if (!device) return this.#json(res, 401, { error: "Aparelho não pareado." });
		switch (route) {
			case "GET /api/agentes":
				return this.#json(res, 200, { items: this.#deps.list() });
			case "POST /api/decidir": {
				const body = await readJson(req);
				const ok = typeof body.id === "string" && this.#deps.decide(body.id, body.decision);
				return this.#json(res, ok ? 200 : 409, ok ? {} : { error: "Este pedido já foi respondido ou expirou." });
			}
			case "POST /api/responder": {
				const body = await readJson(req);
				const ok =
					typeof body.nodeId === "string" && typeof body.text === "string" && this.#deps.reply(body.nodeId, body.text);
				return this.#json(res, ok ? 200 : 409, ok ? {} : { error: "O agente não pode receber mensagens agora." });
			}
			default:
				return this.#json(res, 404, { error: "Não encontrado." });
		}
	}

	async #pair(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
		const body = await readJson(req);
		const pairing = this.#pairing;
		const code = String(body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
		if (!pairing || pairing.expiresAt <= this.#now()) {
			this.#pairing = null;
			return this.#json(res, 403, { error: "Gere um novo código no computador." });
		}
		if (!same(code, pairing.code)) {
			if (++pairing.attempts >= MAX_CODE_ATTEMPTS) this.#pairing = null;
			return this.#json(res, 403, { error: "Código incorreto." });
		}
		this.#pairing = null;
		const token = crypto.randomBytes(32).toString("base64url");
		const now = this.#now();
		this.#devices.push({
			id: crypto.randomUUID(),
			name: deviceName(req.headers["user-agent"] ?? ""),
			hash: sha256(token),
			createdAt: now,
			lastSeenAt: now,
		});
		this.#save();
		res.setHeader(
			"Set-Cookie",
			`${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DEVICE_TTL_MS / 1000}`,
		);
		this.#json(res, 200, {});
	}

	#authenticate(req: http.IncomingMessage): StoredDevice | null {
		const token = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? "")?.[1];
		if (!token) return null;
		this.#dropExpired();
		const hash = sha256(token);
		const device = this.#devices.find((d) => same(d.hash, hash));
		if (!device) return null;
		const now = this.#now();
		if (now - device.lastSeenAt > 60_000) {
			device.lastSeenAt = now;
			this.#save();
		}
		return device;
	}

	#dropExpired(): void {
		const limit = this.#now() - DEVICE_TTL_MS;
		this.#devices = this.#devices.filter((d) => d.createdAt > limit);
	}

	#json(res: http.ServerResponse, status: number, data: unknown): void {
		res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
		res.end(JSON.stringify(data));
	}

	#load(): void {
		try {
			const data = JSON.parse(fs.readFileSync(this.#deps.file, "utf8")) as { enabled?: unknown; devices?: unknown };
			this.#enabled = data.enabled === true;
			this.#devices = (Array.isArray(data.devices) ? data.devices : []).filter(
				(d): d is StoredDevice =>
					["id", "name", "hash"].every((k) => typeof d?.[k] === "string") &&
					["createdAt", "lastSeenAt"].every((k) => typeof d?.[k] === "number"),
			);
		} catch {
			// primeira vez ou arquivo ilegível: começa desligado e sem aparelhos
		}
	}

	#save(): void {
		const tmp = `${this.#deps.file}.tmp`;
		fs.mkdirSync(path.dirname(this.#deps.file), { recursive: true });
		fs.writeFileSync(tmp, JSON.stringify({ enabled: this.#enabled, devices: this.#devices }), { mode: 0o600 });
		fs.renameSync(tmp, this.#deps.file);
	}
}

export function createMobileAccess(userDataDir: string, hub: AgentHub, getState: () => AppState): MobileAccess {
	return new MobileAccess({
		file: path.join(userDataDir, "mobile-access.json"),
		// Só para testes, e só para a própria máquina: nunca abre para outra rede.
		...(process.env.ORQUESTRA_MOBILE_LOOPBACK === "1" ? { findHost: () => "127.0.0.1", port: 0 } : {}),
		list: () =>
			hub.activity().flatMap((item) => {
				const ws = getState().workspaces.find((w) => w.id === item.workspaceId);
				const node = ws?.nodes.find((n) => n.id === item.nodeId);
				if (!ws || !node) return [];
				const canReply = item.source === "hook" && !item.sleeping && (item.state === "done" || item.state === "idle");
				return [{ ...item, name: node.name, workspace: ws.name, canReply }];
			}),
		decide: (id, decision) => hub.decideUntrusted(id, decision),
		reply: (nodeId, text) => hub.reply(nodeId, text),
	});
}

function deviceName(agent: string): string {
	const system = /iPhone|iPad|Android|Windows|Macintosh|Linux/.exec(agent)?.[0] ?? "Aparelho";
	const browser = /Firefox|Edg|SamsungBrowser|Chrome|Safari/.exec(agent)?.[0]?.replace("Edg", "Edge");
	return `${system.replace("Macintosh", "Mac")}${browser ? ` · ${browser}` : ""}`;
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
	if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) throw new Error("tipo inválido");
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req as AsyncIterable<Buffer>) {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) throw new Error("corpo grande demais");
		chunks.push(chunk);
	}
	const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("corpo inválido");
	return data as Record<string, unknown>;
}
