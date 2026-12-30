/**
 * Ponte WebSocket RFC 6455 efêmera em `127.0.0.1` -> socket Unix privado (ou TCP local)
 * do `wayvnc`, com token em tempo constante, `setNoDelay(true)`, escrita zero-copy
 * (`cork` + header + chunk) e backpressure (`pause`/`drain`).
 */

import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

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
	port: number;
	url: string;
	close(): Promise<void>;
	closeSync?(): void;
}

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
