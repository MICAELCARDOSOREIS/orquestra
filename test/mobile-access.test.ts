import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { MobileAccess, tailscaleAddress } from "../src/main/mobile-access.ts";

interface Reply {
	status: number;
	body: string;
	cookie: string;
}

/** `fetch` não deixa trocar Host nem Origin, e é isso que precisa ser testado. */
function call(url: string, method: string, headers: Record<string, string> = {}, body?: unknown): Promise<Reply> {
	return new Promise((resolve, reject) => {
		const req = http.request(url, { method, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers } }, (res) => {
			let text = "";
			res.on("data", (c) => (text += c));
			res.on("end", () => resolve({ status: res.statusCode!, body: text, cookie: (res.headers["set-cookie"]?.[0] ?? "").split(";")[0]! }));
		});
		req.on("error", reject);
		req.end(body === undefined ? undefined : JSON.stringify(body));
	});
}

async function start() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-celular-"));
	const file = path.join(dir, "mobile.json");
	const calls: unknown[] = [];
	const clock = { now: 1_800_000_000_000 };
	const make = () =>
		new MobileAccess({
			file,
			list: () => [],
			decide: (id, decision) => calls.push([id, decision]) > 0 && id === "p1",
			reply: (id, text) => calls.push([id, text]) > 0,
			findHost: () => "127.0.0.1",
			port: 0,
			now: () => clock.now,
		});
	const access = make();
	const url = (await access.setEnabled(true)).url!;
	const pair = (code: string, origin = url) => call(`${url}/api/parear`, "POST", { Origin: origin }, { code });
	return { access, make, url, file, calls, clock, pair, clean: async () => { await access.stop(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("só escuta no endereço da interface Tailscale", () => {
	const v4 = (address: string) => [{ address, family: "IPv4" } as os.NetworkInterfaceInfo];
	assert.equal(tailscaleAddress({ eth0: v4("192.168.0.4"), tailscale0: v4("100.93.1.2") }), "100.93.1.2");
	assert.equal(tailscaleAddress({ eth0: v4("100.93.1.2") }), null);
	assert.equal(tailscaleAddress({ tailscale0: v4("100.20.1.2") }), null);
});

test("sem pareamento nada é lido nem decidido", async () => {
	const t = await start();
	try {
		assert.equal((await call(`${t.url}/api/agentes`, "GET")).status, 401);
		const headers = { Origin: t.url, Cookie: "orquestra_aparelho=inventado" };
		assert.equal((await call(`${t.url}/api/decidir`, "POST", headers, { id: "p1", decision: { behavior: "allow" } })).status, 401);
		assert.equal((await t.pair("AAAAAAAA")).status, 403);
		assert.deepEqual(t.calls, []);
	} finally {
		await t.clean();
	}
});

test("o código vale uma vez, expira e cai após cinco erros", async () => {
	const t = await start();
	try {
		const first = t.access.createPairing()!;
		assert.equal((await t.pair(first.code.toLowerCase())).status, 200);
		assert.equal((await t.pair(first.code)).status, 403);

		const expired = t.access.createPairing()!;
		t.clock.now += 5 * 60_000 + 1;
		assert.equal((await t.pair(expired.code)).status, 403);

		const guessed = t.access.createPairing()!;
		for (let i = 0; i < 5; i++) assert.equal((await t.pair("11111111")).status, 403);
		assert.equal((await t.pair(guessed.code)).status, 403);
		assert.equal(t.access.status.devices.length, 1);
	} finally {
		await t.clean();
	}
});

test("aparelho pareado decide, sobrevive a reabrir o app e perde o acesso ao ser removido", async () => {
	const t = await start();
	try {
		const { cookie } = await t.pair(t.access.createPairing()!.code);
		assert.ok(!fs.readFileSync(t.file, "utf8").includes(cookie.split("=")[1]!), "o token não pode ir ao disco");
		assert.equal(fs.statSync(t.file).mode & 0o777, 0o600);
		const decide = (origin: string, id = "p1") =>
			call(`${t.url}/api/decidir`, "POST", { Origin: origin, Cookie: cookie }, { id, decision: { behavior: "allow" } });
		assert.equal((await decide(t.url)).status, 200);
		assert.equal((await decide(t.url, "vencido")).status, 409);
		assert.equal((await decide("http://site.test")).status, 403);
		assert.equal((await call(`${t.url}/api/agentes`, "GET", { Cookie: cookie, Host: "site.test" })).status, 403);
		assert.equal(t.calls.length, 2);

		const reopened = t.make();
		assert.equal(reopened.status.enabled, true);
		assert.equal(reopened.status.devices.length, 1);

		t.access.revoke(t.access.status.devices[0]!.id);
		assert.equal((await decide(t.url)).status, 401);
	} finally {
		await t.clean();
	}
});

test("desativar tira o servidor do ar; pedido malformado não o derruba", async () => {
	const t = await start();
	try {
		const { cookie } = await t.pair(t.access.createPairing()!.code);
		const big = await call(`${t.url}/api/responder`, "POST", { Origin: t.url, Cookie: cookie }, { nodeId: "a", text: "x".repeat(70_000) }).catch(() => ({ status: 400 }));
		assert.equal(big.status, 400);
		assert.equal((await call(`${t.url}/api/agentes`, "GET", { Cookie: cookie })).status, 200);
		assert.equal((await t.access.setEnabled(false)).url, null);
		await assert.rejects(call(`${t.url}/`, "GET"));
	} finally {
		await t.clean();
	}
});
