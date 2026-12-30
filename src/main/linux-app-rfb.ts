/**
 * Cliente RFB 3.8 mínimo (RFC 6143) para enviar eventos de ponteiro (mouse/scroll)
 * diretamente ao socket Unix privado do `wayvnc` (`enable_auth=false` em dir `0700`).
 *
 * Vantagens:
 * - Zero dependências externas, sem `ydotoold`, sem `uinput` e sem root.
 * - Coordenadas pixel-exatas (mesma base da captura `grim` / tela `noVNC`).
 * - Funciona igualmente para janelas Wayland nativas e Xwayland dentro do `labwc`.
 */

import net from "node:net";

export type RfbMouseButton = "left" | "middle" | "right";

const BUTTON_MASKS: Readonly<Record<RfbMouseButton, number>> = {
	left: 1 << 0,
	middle: 1 << 1,
	right: 1 << 2,
};

const WHEEL_UP_MASK = 1 << 3;
const WHEEL_DOWN_MASK = 1 << 4;

/**
 * Codifica uma mensagem PointerEvent (tipo 5) de 6 bytes do protocolo RFB 3.8.
 */
export function encodeRfbPointerEvent(buttonMask: number, x: number, y: number): Buffer {
	const buf = Buffer.alloc(6);
	buf[0] = 5;
	buf[1] = buttonMask & 0xff;
	buf.writeUInt16BE(Math.max(0, Math.min(65535, Math.round(x))), 2);
	buf.writeUInt16BE(Math.max(0, Math.min(65535, Math.round(y))), 4);
	return buf;
}

/**
 * Gera a sequência de eventos RFB para clique simples ou duplo.
 */
export function buildRfbClickSequence(opts: {
	x: number;
	y: number;
	button?: RfbMouseButton;
	double?: boolean;
}): Buffer[] {
	const mask = BUTTON_MASKS[opts.button ?? "left"];
	const move = encodeRfbPointerEvent(0, opts.x, opts.y);
	const down = encodeRfbPointerEvent(mask, opts.x, opts.y);
	const up = encodeRfbPointerEvent(0, opts.x, opts.y);
	return opts.double ? [move, down, up, down, up] : [move, down, up];
}

/**
 * Gera a sequência de eventos RFB para rolagem vertical (`dy > 0` rola para baixo,
 * `dy < 0` rola para cima). Cada passo equivale a um clique de roda do mouse.
 */
export function buildRfbScrollSequence(opts: { x: number; y: number; dy: number }): Buffer[] {
	if (!Number.isFinite(opts.dy) || opts.dy === 0) return [];
	const steps = Math.min(30, Math.max(1, Math.round(Math.abs(opts.dy))));
	const mask = opts.dy > 0 ? WHEEL_DOWN_MASK : WHEEL_UP_MASK;
	const events: Buffer[] = [encodeRfbPointerEvent(0, opts.x, opts.y)];
	for (let i = 0; i < steps; i++) {
		events.push(encodeRfbPointerEvent(mask, opts.x, opts.y));
		events.push(encodeRfbPointerEvent(0, opts.x, opts.y));
	}
	return events;
}

/**
 * Gera a sequência de eventos RFB para arrastar o ponteiro de `(x1, y1)` até `(x2, y2)`
 * com interpolação suave em `steps` passos (padrão: 8).
 */
export function buildRfbDragSequence(opts: {
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	button?: RfbMouseButton;
	steps?: number;
}): Buffer[] {
	const mask = BUTTON_MASKS[opts.button ?? "left"];
	const steps = Math.max(1, Math.min(40, Math.round(opts.steps ?? 8)));
	const events: Buffer[] = [
		encodeRfbPointerEvent(0, opts.x1, opts.y1),
		encodeRfbPointerEvent(mask, opts.x1, opts.y1),
	];
	for (let i = 1; i <= steps; i++) {
		const t = i / steps;
		events.push(
			encodeRfbPointerEvent(
				mask,
				opts.x1 + (opts.x2 - opts.x1) * t,
				opts.y1 + (opts.y2 - opts.y1) * t,
			),
		);
	}
	events.push(encodeRfbPointerEvent(0, opts.x2, opts.y2));
	return events;
}

/**
 * Realiza handshake RFB 3.8 compartilhado (`shared=1`) no socket Unix do `wayvnc`,
 * envia os eventos `PointerEvent` na ordem e encerra a conexão com segurança.
 */
export async function sendRfbPointerEvents(
	socketPath: string,
	events: readonly Buffer[],
	opts: { timeoutMs?: number; stepDelayMs?: number } = {},
): Promise<{ ok: boolean; error?: string }> {
	if (events.length === 0) return { ok: true };
	const timeoutMs = opts.timeoutMs ?? 5000;
	const stepDelayMs = opts.stepDelayMs ?? 18;

	return new Promise((resolve) => {
		const socket = net.createConnection({ path: socketPath });
		let buf: Buffer = Buffer.alloc(0);
		let stage:
			| "version"
			| "sec-count"
			| "sec-types"
			| "sec-result"
			| "server-init"
			| "server-name"
			| "sending"
			| "done" = "version";
		let secCount = 0;
		let nameLen = 0;
		let settled = false;

		const finish = (res: { ok: boolean; error?: string }) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			try {
				socket.destroy();
			} catch {
				// já fechado
			}
			resolve(res);
		};

		const timer = setTimeout(() => {
			finish({ ok: false, error: "Tempo esgotado no controle RFB do app Linux." });
		}, timeoutMs);
		timer.unref();

		const sendEvents = async () => {
			stage = "sending";
			try {
				for (let i = 0; i < events.length; i++) {
					if (settled || socket.destroyed) return;
					socket.write(events[i]!);
					if (stepDelayMs > 0 && i < events.length - 1) {
						await new Promise((r) => setTimeout(r, stepDelayMs));
					}
				}
				stage = "done";
				// Dá um respiro curto para o wayvnc drenar o último evento antes do close.
				await new Promise((r) => setTimeout(r, 25));
				finish({ ok: true });
			} catch (err) {
				finish({
					ok: false,
					error: err instanceof Error ? err.message : String(err),
				});
			}
		};

		const pump = () => {
			while (!settled) {
				if (stage === "version") {
					if (buf.length < 12) return;
					const serverVer = buf.subarray(0, 12).toString("ascii");
					buf = buf.subarray(12);
					if (!serverVer.startsWith("RFB ")) {
						return finish({ ok: false, error: "Servidor VNC inválido no socket privado." });
					}
					socket.write("RFB 003.008\n");
					stage = "sec-count";
					continue;
				}
				if (stage === "sec-count") {
					if (buf.length < 1) return;
					secCount = buf[0]!;
					buf = buf.subarray(1);
					if (secCount === 0) {
						return finish({ ok: false, error: "Servidor VNC recusou a conexão." });
					}
					stage = "sec-types";
					continue;
				}
				if (stage === "sec-types") {
					if (buf.length < secCount) return;
					const types = Array.from(buf.subarray(0, secCount));
					buf = buf.subarray(secCount);
					if (!types.includes(1)) {
						return finish({
							ok: false,
							error: `Tipo de segurança VNC não suportado (${types.join(",")}).`,
						});
					}
					socket.write(Buffer.from([1])); // None (socket Unix 0700 privado)
					stage = "sec-result";
					continue;
				}
				if (stage === "sec-result") {
					if (buf.length < 4) return;
					const status = buf.readUInt32BE(0);
					buf = buf.subarray(4);
					if (status !== 0) {
						return finish({ ok: false, error: `Falha na autenticação RFB (${status}).` });
					}
					socket.write(Buffer.from([1])); // ClientInit: shared = true
					stage = "server-init";
					continue;
				}
				if (stage === "server-init") {
					if (buf.length < 24) return;
					nameLen = buf.readUInt32BE(20);
					buf = buf.subarray(24);
					if (nameLen > 4096) {
						return finish({ ok: false, error: "Cabeçalho ServerInit RFB inválido." });
					}
					stage = "server-name";
					continue;
				}
				if (stage === "server-name") {
					if (buf.length < nameLen) return;
					buf = buf.subarray(nameLen);
					void sendEvents();
					return;
				}
				return;
			}
		};

		socket.on("data", (chunk: Buffer) => {
			if (stage === "sending" || stage === "done") return;
			buf = Buffer.concat([buf, chunk]);
			pump();
		});
		socket.on("error", (err) => {
			finish({ ok: false, error: `Erro no socket RFB: ${err.message}` });
		});
		socket.on("close", () => {
			if (stage !== "done") {
				finish({ ok: false, error: "Conexão RFB encerrada antes de enviar os eventos." });
			}
		});
	});
}
