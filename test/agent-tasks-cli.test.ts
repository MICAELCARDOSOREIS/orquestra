/** Pedido entre dois agentes de ponta a ponta: PTY real, socket, CLI e hooks. */
import assert from "node:assert/strict";
import { execFile as execFileCb, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, it } from "node:test";
import { promisify } from "node:util";
import * as nodePty from "node-pty";
import { IpcSocketServer } from "../src/main/ipc-socket.ts";
import { PtyManager } from "../src/main/pty-manager.ts";
import { createDefaultState } from "../src/main/store.ts";
import type { TerminalNode } from "../src/shared/types.ts";

const execFile = promisify(execFileCb);
const CLI = path.resolve(import.meta.dirname, "../bin/orquestra-cli.mjs");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-tasks-"));
const socketPath = path.join(dir, "s.sock");
const log = path.join(dir, "recebidos.log");

/** Lê mensagens coladas, avisa o turno pelos hooks e responde. */
const FAKE_AGENT = `
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const hook = (event) => spawnSync(process.execPath, [${JSON.stringify(CLI)}, "hook", "claude"], { input: JSON.stringify(event) });
process.stdin.setRawMode(true);
let buffer = "";
process.stdin.on("data", (chunk) => {
	buffer += chunk;
	if (!buffer.endsWith("\\r")) return;
	const prompt = buffer.replace(/\\x1b\\[20[01]~/g, "").trim();
	buffer = "";
	fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ node: process.env.ORQUESTRA_NODE_ID, prompt }) + "\\n");
	hook({ hook_event_name: "UserPromptSubmit", prompt, prompt_id: String(Date.now()) });
	setTimeout(() => hook({ hook_event_name: "Stop", last_assistant_message: "feito: " + prompt.split("\\n").at(-1) }), 1800);
});
hook({ hook_event_name: "SessionStart", source: "startup", session_id: "sessao-1" });
`;

const state = createDefaultState(dir);
const ptyManager = new PtyManager((file, args, options) => nodePty.spawn(file, args, options), {
	onData() {},
	onStatus() {},
});
const server = new IpcSocketServer({
	socketPath,
	getState: () => state,
	saveState() {},
	ptyManager,
	ensurePtyStarted: async (nodeId) => {
		const node = state.workspaces[0]!.nodes.find((n): n is TerminalNode => n.id === nodeId && n.kind === "terminal")!;
		return ptyManager.start({
			nodeId,
			workspaceId: state.workspaces[0]!.id,
			cwd: dir,
			command: path.join(dir, "bin", node.command),
			cols: 100,
			rows: 30,
			extraEnv: { ORQUESTRA_SOCKET: socketPath, ORQUESTRA_NODE_ID: nodeId },
		}).ok;
	},
	onAgentHook: async (nodeId, _agent, event) => {
		const next = { SessionStart: "idle", UserPromptSubmit: "working", Stop: "done" } as const;
		const name = event.hook_event_name as keyof typeof next;
		ptyManager.setAgentSignal(nodeId, next[name]);
		return null;
	},
});

const received = (node: string): string[] =>
	(fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line) as { node: string; prompt: string })
		.filter((item) => item.node === node)
		.map((item) => item.prompt);

async function until<T>(what: string, read: () => T | undefined | false): Promise<T> {
	for (let i = 0; i < 150; i++) {
		const value = read();
		if (value) return value;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`Tempo esgotado: ${what}`);
}

async function cli(node: string, ...args: string[]): Promise<Record<string, unknown>> {
	const { stdout } = await execFile(process.execPath, [CLI, ...args], {
		env: {
			...process.env,
			ORQUESTRA_SOCKET: socketPath,
			ORQUESTRA_NODE_ID: node,
			ORQUESTRA_TOKEN: ptyManager.getToken(node) ?? "",
		},
	});
	return JSON.parse(stdout) as Record<string, unknown>;
}

before(async () => {
	const script = path.join(dir, "agente.cjs");
	fs.writeFileSync(script, FAKE_AGENT);
	await server.start();
	// Quem for criado abre `claude`: no teste, é o agente simulado.
	const bin = path.join(dir, "bin");
	fs.mkdirSync(bin);
	for (const name of ["claude", "gemini"]) {
		fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec '${process.execPath}' '${script}'\n`, { mode: 0o755 });
	}
	const [ws] = state.workspaces;
	const base = ws!.nodes.find((n): n is TerminalNode => n.kind === "terminal")!;
	ws!.nodes = ["alfa", "beta"].map((id) => ({ ...base, id, name: id }));
	for (const nodeId of ["alfa", "beta"]) {
		const res = ptyManager.start({
			nodeId,
			workspaceId: ws!.id,
			cwd: dir,
			command: `exec '${process.execPath}' '${script}'`,
			cols: 100,
			rows: 30,
			extraEnv: { ORQUESTRA_SOCKET: socketPath, ORQUESTRA_NODE_ID: nodeId },
		});
		assert.equal(res.ok, true);
	}
	await until("agentes prontos", () => ptyManager.listActivity().every((a) => a.source === "hook"));
});

after(async () => {
	await server.close();
	ptyManager.killAll();
	fs.rmSync(dir, { recursive: true, force: true });
});

it("espera o fim real do trabalho, mesmo com silêncio na saída", async () => {
	const res = await cli("alfa", "ask", "beta", "linha 1\nconstruir");
	assert.equal(res.state, "done");
	assert.equal(res.output, "feito: construir");
	assert.match(received("beta")[0]!, /^\[Orquestra\] Pedido p-\w+ de "alfa"/);
	assert.equal(received("alfa").length, 0);
});

it("com --no-wait, o resultado chega sozinho na conversa de quem pediu", async () => {
	await until("beta livre", () => ptyManager.listActivity().every((a) => a.state !== "working"));
	const res = await cli("alfa", "ask", "beta", "publicar", "--no-wait");
	assert.match(String(res.next), /chegará nesta conversa/);
	const notice = await until("resultado", () => received("alfa")[0]);
	assert.match(notice, new RegExp(`Resultado do pedido ${res.taskId} feito a "beta" \\(concluiu\\)`));
	assert.match(notice, /feito: publicar/);
	const shown = await cli("alfa", "task", "show", String(res.taskId));
	assert.equal(shown.state, "done");
	await assert.rejects(cli("beta", "task", "cancel", String(res.taskId)));
});

it("nem --raw responde a um pedido de permissão", async () => {
	await until("beta livre", () => ptyManager.listActivity().every((a) => a.state !== "working"));
	const before = received("beta").length;
	ptyManager.setAgentSignal("beta", "waiting");
	await assert.rejects(cli("alfa", "ask", "beta", "\\r", "--raw", "--no-wait"), /espera uma resposta do usuário/);
	assert.equal(received("beta").length, before);
});

it("o Maestro cria o agente com a responsabilidade dele, entrega o trabalho e o reaproveita", async () => {
	ptyManager.setAgentSignal("beta", "idle");
	await until("todos livres", () => ptyManager.listActivity().every((a) => a.state !== "working"));
	const [ws] = state.workspaces;
	const alfa = ws!.nodes.find((n): n is TerminalNode => n.id === "alfa")!;
	alfa.maestro = false;
	await assert.rejects(cli("alfa", "delegate", "Testes", "x", "--as", "y"), /não está em modo Maestro/);
	alfa.maestro = true;
	state.presets = [...(state.presets ?? []), { id: "falso", label: "Falso", command: "claude", accent: "#ffffff", description: "" }];
	await assert.rejects(cli("alfa", "delegate", "Testes", "x"), /Informe a responsabilidade/);
	await assert.rejects(cli("alfa", "delegate", "Testes", "x", "--as", "y", "--preset", "shell"), /não abre um agente/);

	const first = await cli("alfa", "delegate", "Testes", "cobrir a rota", "--as", "Escrever os testes", "--preset", "falso");
	assert.equal(first.created, true);
	const node = ws!.nodes.find((n): n is TerminalNode => n.name === "Testes" && n.kind === "terminal")!;
	assert.equal(node.responsibility, "Escrever os testes");
	assert.equal(node.leaderId, "alfa");
	assert.equal(node.maestro, false);
	assert.ok(node.y >= alfa.y + alfa.height, "fica abaixo do Maestro");
	assert.ok(ws!.edges.some((e) => e.fromId === "alfa" && e.toId === node.id), "ligado ao Maestro");
	const prompt = await until("pedido entregue", () => received(node.id)[0]);
	assert.match(prompt, /Sua responsabilidade: Escrever os testes\n\ncobrir a rota$/);
	await until("resultado", () => received("alfa").find((text) => text.includes(String(first.taskId))));

	const again = await cli("alfa", "delegate", "testes", "mais um caso");
	assert.equal(again.created, false);
	assert.equal(ws!.nodes.filter((n) => n.name === "Testes").length, 1);
	await assert.rejects(cli(node.id, "delegate", "Neto", "x", "--as", "y"), /não está em modo Maestro/);
});

/** Roda o hook como o agente faria e devolve o motivo da recusa. */
async function hook(node: string, event: object): Promise<string | null> {
	const child = spawn(process.execPath, [CLI, "hook", "claude"], {
		env: {
			...process.env,
			ORQUESTRA_SOCKET: socketPath,
			ORQUESTRA_NODE_ID: node,
			ORQUESTRA_TOKEN: ptyManager.getToken(node) ?? "",
		},
		stdio: ["pipe", "pipe", "inherit"],
	});
	child.stdin.end(JSON.stringify({ cwd: dir, ...event }));
	let out = "";
	for await (const chunk of child.stdout) out += chunk;
	return out.trim() ? JSON.parse(out).hookSpecificOutput.permissionDecisionReason : null;
}

it("dois agentes da equipe não alteram o mesmo arquivo nem o Git", async () => {
	await until("todos livres", () => ptyManager.listActivity().every((a) => a.state !== "working"));
	const results = await Promise.allSettled(
		["API", "Tela"].map((name) =>
			cli("alfa", "delegate", name, "fazer", "--as", name, "--files", "server/**", "--preset", "falso"),
		),
	);
	assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"], "a mesma área não vai para dois");
	const nodes = state.workspaces[0]!.nodes;
	const owner = nodes.find((n) => n.name === "API" || n.name === "Tela")!;
	const other = nodes.find((n) => n.name === "Testes")!;
	const edit = (file: string) => ({ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: file } });
	assert.match((await hook(other.id, edit("server/api.ts")))!, new RegExp(`está com "${owner.name}"`));
	assert.equal(await hook(owner.id, edit("server/api.ts")), null);
	const beta = nodes.find((n): n is TerminalNode => n.id === "beta")!;
	assert.match((await hook("beta", edit("server/api.ts")))!, /está com/, "vale para outro Maestro na mesma pasta");
	beta.maestro = false;
	assert.equal(await hook("beta", edit("server/api.ts")), null, "quem não é da equipe não muda de comportamento");
	const git = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git stash" } };
	assert.match((await hook(other.id, git))!, /ficam com o Maestro/);
	assert.match(await until("pedido", () => received(owner.id)[0]), /Seus arquivos: server/);

	const waited = await cli(other.id, "files", "wait", path.join(dir, "server/api.ts"), "--timeout", "15000");
	assert.equal(waited.free, true, "liberado quando o pedido termina");
	assert.equal(await hook(other.id, edit("server/api.ts")), null);
	const last = await until("aviso de conferência", () => received("alfa").find((t) => t.includes("Não há mais pedidos em aberto")));
	assert.match(last, /rode você a verificação/);
});

it("agentes que não aprendem ao abrir recebem as regras da equipe no pedido", async () => {
	state.presets = [...(state.presets ?? []), { id: "outro", label: "Outro", command: "gemini", accent: "#ffffff", description: "" }];
	await cli("alfa", "delegate", "Docs", "escrever o guia", "--as", "Documentar", "--preset", "outro");
	const node = state.workspaces[0]!.nodes.find((n) => n.name === "Docs")!;
	const prompt = await until("pedido", () => received(node.id)[0]);
	assert.match(prompt, /orquestra files wait <arquivo>.*Não faça commit[^]*escrever o guia$/);
	const claude = state.workspaces[0]!.nodes.find((n) => n.name === "Testes")!;
	assert.ok(received(claude.id).every((text) => !text.includes("Não faça commit")), "o Claude já as recebe ao abrir");
});

it("o mural e a retomada funcionam pela CLI", async () => {
	const child = spawn(process.execPath, [CLI, "board", "write", "-"], {
		env: { ...process.env, ORQUESTRA_SOCKET: socketPath, ORQUESTRA_NODE_ID: "alfa", ORQUESTRA_TOKEN: ptyManager.getToken("alfa") ?? "" },
		stdio: ["pipe", "ignore", "inherit"],
	});
	child.stdin.end("# Rotas\nGET /sync `id`\n");
	assert.equal(await new Promise((resolve) => child.once("exit", resolve)), 0);
	const member = state.workspaces[0]!.nodes.find((n) => n.name === "Testes")!;
	await cli(member.id, "board", "add", "a rota", "mudou");
	assert.equal((await cli(member.id, "board")).content, "# Rotas\nGET /sync `id`\n- Testes: a rota mudou");
	await assert.rejects(cli(member.id, "board", "write", "x"), /não está em modo Maestro/);
	const { taskId } = await cli("alfa", "delegate", "Testes", "algo");
	await assert.rejects(cli("alfa", "task", "resume", String(taskId)), /não está em pausa/);
});
