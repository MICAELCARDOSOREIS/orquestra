import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { after, describe, it } from "node:test";
import { changesFromPatch, changesFromTool } from "../src/main/agent-changes.ts";
import { AgentHistory } from "../src/main/agent-history.ts";
import { AgentHub } from "../src/main/agent-hub.ts";
import { AgentIntegrations } from "../src/main/agent-integrations.ts";
import { describeRequest } from "../src/main/agent-requests.ts";
import { resumeCommand } from "../src/main/agent-resume.ts";
import { IpcSocketServer } from "../src/main/ipc-socket.ts";
import type { AgentActivity, AgentState } from "../src/shared/agent-activity.ts";
import type { AppState } from "../src/shared/types.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "orq-hub-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

function createHub() {
	const state: { value: AgentState; source: AgentActivity["source"] } = { value: "idle", source: "hook" };
	const written: string[] = [];
	const world = {
		alive: true,
		command: "claude",
		saved: "",
		processes: [{ pid: 1, ppid: 0, name: "claude", command: "", state: "S", isRoot: true }],
	};
	const hub = new AgentHub({
		pty: {
			listActivity: () =>
				world.alive
					? [{ nodeId: "a", workspaceId: "w", state: state.value, source: state.source, since: 0 }]
					: [],
			listProcesses: () => world.processes,
			stop: () => {
				world.alive = false;
				hub.terminalClosed("a");
				return true;
			},
			setAgentSignal: (_id, next) => {
				state.value = next;
				return true;
			},
			markAgentSeen() {},
			searchOutput: () => [],
			write: (_id, data) => void written.push(data),
		},
		historyFile: null,
		integrations: new AgentIntegrations(() => [path.join(root, "nada")], path.join(root, "nada")),
		describeNode: () => ({ name: "Claude 1", cwd: "/proj", command: world.command }),
		saveSession: (_ws, _node, id) => void (world.saved = id),
		send() {},
		notify() {},
	});
	const hook = (name: string, extra: Record<string, unknown> = {}, signal?: AbortSignal) =>
		hub.handleHook("a", "claude", { hook_event_name: name, ...extra }, signal);
	return { hub, hook, state, written, world };
}

const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });

describe("respostas pela Central", () => {
	it("aprova o pedido exato e devolve o agente ao trabalho", async () => {
		const { hub, hook } = createHub();
		const answer = hook("PermissionRequest", bash("rm -r build"));
		const [item] = hub.activity();
		assert.equal(item!.state, "waiting");
		assert.equal(item!.request!.detail, "rm -r build");
		assert.equal(hub.decide("outro-id", { behavior: "allow" }), false);
		assert.equal(hub.decide(item!.request!.id, { behavior: "allow" }), true);
		assert.deepEqual(await answer, {
			hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
		});
		assert.equal(hub.activity()[0]!.state, "working");
		assert.equal(hub.decide(item!.request!.id, { behavior: "allow" }), false);
	});

	it("responde perguntas com o texto original e recusa resposta incompleta", async () => {
		const { hub, hook } = createHub();
		const questions = [
			{ question: "Qual banco?", header: "Banco", options: [{ label: "SQLite", description: "" }] },
		];
		const answer = hook("PermissionRequest", { tool_name: "AskUserQuestion", tool_input: { questions } });
		const { id } = hub.activity()[0]!.request!;
		assert.equal(hub.decide(id, { behavior: "allow" }), false);
		assert.equal(hub.decide(id, { behavior: "answer", answers: {} }), false);
		assert.equal(hub.decide(id, { behavior: "answer", answers: { "Qual banco?": "SQLite" } }), true);
		const output = (await answer) as { hookSpecificOutput: { decision: { updatedInput: unknown } } };
		assert.deepEqual(output.hookSpecificOutput.decision.updatedInput, {
			questions,
			answers: { "Qual banco?": "SQLite" },
		});
	});

	it("descarta o pedido respondido no terminal, encerrado ou abandonado", async () => {
		const { hub, hook } = createHub();
		const abort = new AbortController();
		const cases: Array<[Promise<unknown>, () => unknown]> = [];
		cases.push([hook("PermissionRequest", bash("a")), () => hook("PostToolUse", bash("a"))]);
		for (const [pending, resolve] of cases) {
			await resolve();
			assert.equal(await pending, null);
		}
		const typed = hook("PermissionRequest", bash("b"));
		hub.userTyped("a", "\x1b[B");
		assert.ok(hub.activity()[0]!.request);
		hub.userTyped("a", "1");
		assert.equal(await typed, null);
		const gone = hook("PermissionRequest", bash("c"), abort.signal);
		abort.abort();
		assert.equal(await gone, null);
		const closed = hook("PermissionRequest", bash("d"));
		hub.terminalClosed("a");
		assert.equal(await closed, null);
		assert.equal(hub.activity()[0]!.request, undefined);
	});

	it("não segura a pergunta do Codex no card em uso", async () => {
		const { hub } = createHub();
		const ask = () => hub.handleHook("a", "codex", { hook_event_name: "PermissionRequest", ...bash("x") });
		const away = ask();
		hub.focus("a");
		assert.equal(await away, null);
		assert.equal(await ask(), null);
	});

	it("mostra o pedido inteiro, sem caracteres que enganem a leitura", () => {
		assert.equal(describeRequest("Bash", { command: "ls \u202egnp.x" })!.detail, "ls \\u202egnp.x");
		assert.equal(describeRequest("Bash", { command: "x".repeat(9_000) })!.truncated, true);
		assert.equal(
			describeRequest("Edit", { file_path: "/a.ts", old_string: "1", new_string: "2" })!.detail,
			"/a.ts\n- 1\n+ 2",
		);
		// Uma ferramenta de MCP com campo `command` mostra também os demais campos.
		assert.match(describeRequest("mcp__x__run", { command: "ls", host: "prod" })!.detail, /prod/);
	});

	it("não aprova pela Central um pedido que não coube na tela", async () => {
		const { hub, hook } = createHub();
		const answer = hook("PermissionRequest", bash("x".repeat(9_000)));
		const { id } = hub.activity()[0]!.request!;
		assert.equal(hub.decide(id, { behavior: "allow" }), false);
		assert.equal(hub.decide(id, { behavior: "deny" }), true);
		assert.match(JSON.stringify(await answer), /"deny"/);
	});

	it("reconhece texto não enviado, mas não a tecla que responde a um pedido", async () => {
		const { hub, hook, state } = createHub();
		await hook("SessionStart", { session_id: "sessao-1" });
		hub.userTyped("a", "oi");
		assert.equal(hub.hasDraft("a"), true);
		hub.userTyped("a", "\x7f");
		hub.userTyped("a", "\x7f");
		assert.equal(hub.hasDraft("a"), false);
		state.value = "waiting";
		hub.userTyped("a", "1");
		assert.equal(hub.hasDraft("a"), false);
	});

	it("só envia texto a um agente parado, nunca a um shell ou diálogo", async () => {
		const { hub, state, written } = createHub();
		for (const value of ["working", "waiting"] as const) {
			state.value = value;
			assert.equal(hub.reply("a", "oi"), false);
		}
		state.value = "done";
		state.source = "output";
		assert.equal(hub.reply("a", "oi"), false);
		state.source = "hook";
		assert.equal(hub.reply("a", " \n"), false);
		assert.equal(hub.reply("a", "linha 1\nlinha 2\x1b[201~"), true);
		await new Promise((r) => setTimeout(r, 200));
		assert.deepEqual(written, ["\x1b[200~linha 1\nlinha 2[201~\x1b[201~", "\r"]);
	});
});

describe("histórico dos agentes", () => {
	it("registra pedido, trabalho e resultado, mesmo com avisos fora de ordem", async () => {
		const { hub, hook, state } = createHub();
		await hook("UserPromptSubmit", { prompt: "Crie a tela", prompt_id: "p1" });
		await hook("PostToolUse", { ...bash("npm test"), prompt_id: "p1" });
		await hook("Stop", { last_assistant_message: "Pronto." });
		await hook("PostToolUse", {
			tool_name: "Write",
			tool_input: { file_path: "/proj/src/a.ts" },
			cwd: "/proj",
			prompt_id: "p1",
		});
		assert.equal(state.value, "done");
		const [turn] = hub.history.list();
		assert.deepEqual(
			[turn!.prompt, turn!.message, turn!.outcome, turn!.files, turn!.commands],
			["Crie a tela", "Pronto.", "done", ["/proj/src/a.ts"], 1],
		);
	});

	it("compactar a conversa não encerra o turno", async () => {
		const { hub, hook } = createHub();
		await hook("UserPromptSubmit", { prompt: "x", prompt_id: "p1" });
		await hook("SessionStart", { source: "compact" });
		assert.equal(hub.history.list()[0]!.outcome, "running");
	});

	it("aceita o início de sessão que chega depois do primeiro pedido", async () => {
		const { hub, hook } = createHub();
		await hook("UserPromptSubmit", { prompt: "x", prompt_id: "p1", session_id: "s1" });
		await hook("SessionStart", { source: "startup", session_id: "s1" });
		assert.equal(hub.history.list()[0]!.outcome, "running");
		await hook("SessionStart", { source: "clear", session_id: "s2" });
		assert.equal(hub.history.list()[0]!.outcome, "interrupted");
	});

	it("grava só para o usuário, limita o tamanho e fecha turnos interrompidos", () => {
		const file = path.join(root, "historico.json");
		const at = { nodeId: "a", workspaceId: "w", name: "A", agent: "claude" as const, cwd: "/proj" };
		const history = new AgentHistory(file);
		for (let i = 0; i < 250; i++) history.begin(at, "p".repeat(5_000), `r${i}`);
		history.flush();
		assert.equal(fs.statSync(file).mode & 0o777, 0o600);
		const reopened = new AgentHistory(file).list();
		assert.equal(reopened.length, 200);
		assert.ok(reopened.every((t) => t.outcome === "interrupted" && t.prompt.length <= 601));
	});

	it("lê os arquivos de um patch do Codex", () => {
		assert.deepEqual(
			changesFromPatch(
				"*** Begin Patch\n*** Update File: a.ts\n@@\n-1\n+2\n*** Add File: b/c.ts\n+x\n*** End Patch",
			),
			[
				{ file: "a.ts", diff: "@@\n-1\n+2" },
				{ file: "b/c.ts", diff: "+x" },
			],
		);
	});
});

describe("alterações por pedido", () => {
	it("usa o patch do Claude Code e, sem ele, o texto da edição", () => {
		const structuredPatch = [{ oldStart: 3, oldLines: 1, newStart: 3, newLines: 1, lines: ["-a", "+b"] }];
		assert.deepEqual(changesFromTool("Edit", { file_path: "/x" }, { structuredPatch }), [
			{ file: "/x", diff: "@@ -3,1 +3,1 @@\n-a\n+b" },
		]);
		assert.deepEqual(changesFromTool("Write", { file_path: "/x", content: "a\nb\n" }, { structuredPatch: [] }), [
			{ file: "/x", diff: "+a\n+b" },
		]);
	});

	it("guarda as alterações do pedido e descarta as mais antigas ao passar do limite", () => {
		const history = new AgentHistory(null);
		const at = { nodeId: "a", workspaceId: "w", name: "A", agent: "claude" as const, cwd: "" };
		for (let i = 0; i < 120; i++) {
			history.begin(at, "p", `r${i}`);
			history.addWork("a", `r${i}`, [{ file: "/x", diff: "+".repeat(30_000) }], false);
		}
		const turns = history.list();
		assert.ok(history.diff(turns[0]!.id, "/x")!.length <= 20_001);
		assert.equal(history.diff(turns[0]!.id, "toString"), null);
		assert.deepEqual([turns.at(-1)!.files, turns.at(-1)!.diffs], [["/x"], []]);
	});
});

describe("aprovação de planos", () => {
	const plan = { tool_name: "ExitPlanMode", tool_input: { plan: "1. Fazer", planFilePath: "/p.md" } };

	it("aprova devolvendo a entrada original e leva o pedido de mudança ao agente", async () => {
		const { hub, hook } = createHub();
		const approved = hook("PermissionRequest", plan);
		hub.decide(hub.activity()[0]!.request!.id, { behavior: "allow" });
		assert.deepEqual(await approved, {
			hookSpecificOutput: {
				hookEventName: "PermissionRequest",
				decision: { behavior: "allow", updatedInput: plan.tool_input },
			},
		});
		const changed = hook("PermissionRequest", plan);
		hub.decide(hub.activity()[0]!.request!.id, { behavior: "deny", message: "Use SQLite" });
		assert.match(JSON.stringify(await changed), /pediu: Use SQLite/);
	});
});

describe("repouso de agentes parados", () => {
	const HOUR = 3_600_000;
	async function createIdle() {
		const ctx = createHub();
		ctx.hub.setSleepAfter(60);
		await ctx.hook("UserPromptSubmit", { prompt: "x", session_id: "sess-1" });
		await ctx.hook("Stop", {});
		return ctx;
	}

	it("encerra quem passou do limite, mantém o estado e guarda a conversa", async () => {
		const { hub, world } = await createIdle();
		assert.deepEqual(hub.sleepIdle(HOUR / 2), []);
		assert.deepEqual(hub.sleepIdle(HOUR * 2), ["a"]);
		assert.equal(world.saved, "sess-1");
		assert.deepEqual([hub.activity()[0]!.state, hub.activity()[0]!.sleeping], ["done", true]);
		assert.equal(hub.reply("a", "oi"), false);
		hub.wake("a");
		assert.equal(hub.isSleeping("a"), false);
	});

	it("não encerra quem perderia algo", async () => {
		const blocked: Array<[string, (ctx: Awaited<ReturnType<typeof createIdle>>) => unknown]> = [
			["desligado", ({ hub }) => hub.setSleepAfter(0)],
			["trabalhando", ({ state }) => (state.value = "working")],
			["à espera", ({ state }) => (state.value = "waiting")],
			["estado estimado", ({ state }) => (state.source = "output")],
			["card em uso", ({ hub }) => hub.focus("a")],
			["texto não enviado", ({ hub }) => hub.userTyped("a", "rascunho")],
			["tarefa em segundo plano", ({ hook }) => hook("Stop", { background_tasks: [{ id: 1 }] })],
			["conversa limpa", ({ hook }) => hook("SessionStart", { source: "clear", session_id: "sess-2" })],
			["outro agente no card", ({ world }) => (world.command = "")],
			[
				"servidor aberto por ele",
				({ world }) =>
					world.processes.push({ pid: 9, ppid: 1, name: "node", command: "", state: "S", isRoot: false }),
			],
		];
		for (const [name, block] of blocked) {
			const ctx = await createIdle();
			await block(ctx);
			assert.deepEqual(ctx.hub.sleepIdle(HOUR * 2), [], name);
		}
	});

	it("só retoma comandos que não reenviam um pedido nem trocam de conversa", () => {
		assert.equal(resumeCommand("claude --model opus", "sess-1"), "claude --model opus --resume sess-1");
		assert.equal(resumeCommand("codex -s read-only", "sess-1"), "codex -s read-only resume sess-1");
		assert.equal(resumeCommand("/usr/bin/opencode", "sess-1"), "/usr/bin/opencode --session sess-1");
		for (const command of [
			'claude "faça x"', "claude faça", "claude -c", "claude --resume abc", "codex resume abc",
			"opencode -s abc", "claude; rm x", "claude-outro", "",
		]) {
			assert.equal(resumeCommand(command, "sess-1"), null, command);
		}
		assert.equal(resumeCommand("claude", "x; rm"), null);
	});
});

describe("integrações opcionais", () => {
	it("soma os hooks do Codex aos do usuário e remove só os próprios", () => {
		const home = path.join(root, "codex");
		const file = path.join(home, "hooks.json");
		const mine = { hooks: { Stop: [{ hooks: [{ type: "command", command: "meu" }] }] }, outro: 1 };
		fs.mkdirSync(home);
		fs.writeFileSync(file, JSON.stringify(mine));
		const integrations = new AgentIntegrations(() => [home], root);
		assert.equal(integrations.set("codex", true).enabled, true);
		integrations.set("codex", true);
		const merged = JSON.parse(fs.readFileSync(file, "utf8"));
		assert.equal(merged.hooks.Stop.length, 2);
		assert.equal(merged.outro, 1);
		assert.equal(integrations.set("codex", false).enabled, false);
		assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), mine);
	});

	it("não toca em arquivo inválido nem em plugin de terceiros", () => {
		const home = path.join(root, "codex-ruim");
		fs.mkdirSync(home);
		fs.writeFileSync(path.join(home, "hooks.json"), "{ quebrado");
		const config = path.join(root, "opencode-alheio");
		fs.mkdirSync(path.join(config, "plugins", "orquestra"), { recursive: true });
		const integrations = new AgentIntegrations(() => [home], config);
		assert.ok(integrations.set("codex", true).error);
		assert.equal(fs.readFileSync(path.join(home, "hooks.json"), "utf8"), "{ quebrado");
		assert.ok(integrations.set("opencode", true).error);
		assert.deepEqual(fs.readdirSync(path.join(config, "plugins", "orquestra")), []);
	});

	it("instala e remove o plugin do OpenCode", () => {
		const config = path.join(root, "opencode");
		const integrations = new AgentIntegrations(() => [root], config);
		assert.equal(integrations.set("opencode", true).enabled, true);
		assert.equal(integrations.set("opencode", false).enabled, false);
		assert.equal(fs.existsSync(path.join(config, "plugins", "orquestra")), false);
	});
});

describe("hook pela CLI", () => {
	const cli = path.resolve(import.meta.dirname, "../bin/orquestra-cli.mjs");
	const run = (env: Record<string, string>, event: unknown) =>
		new Promise<{ code: number | null; out: string }>((resolve) => {
			const child = spawn(process.execPath, [cli, "hook", "claude"], {
				env: { PATH: process.env.PATH ?? "", ...env },
			});
			let out = "";
			child.stdout.on("data", (d) => (out += d));
			child.on("close", (code) => resolve({ code, out }));
			child.stdin.end(JSON.stringify(event));
		});

	it("espera a decisão do usuário e a entrega ao agente", async () => {
		const { hub } = createHub();
		const socketPath = path.join(root, "s.sock");
		const server = new IpcSocketServer({
			socketPath,
			getState: () => ({}) as AppState,
			saveState() {},
			onAgentHook: (...args) => hub.handleHook(...args),
		});
		await server.start();
		const env = { ORQUESTRA_SOCKET: socketPath, ORQUESTRA_NODE_ID: "a" };
		const event = { hook_event_name: "PermissionRequest", ...bash("ls") };
		const waitRequest = async () => {
			while (!hub.activity()[0]!.request) await new Promise((r) => setTimeout(r, 10));
			return hub.activity()[0]!.request!.id;
		};
		try {
			const first = run(env, event);
			hub.decide(await waitRequest(), { behavior: "allow" });
			assert.match((await first).out, /"behavior":"allow"/);

			// O socket não oferece aprovação: um agente não aprova outro.
			const second = run(env, event);
			const id = await waitRequest();
			for (const action of ["agents:decide", "decide", "hook.decide"]) {
				await new Promise<void>((resolve) => {
					const socket = net.createConnection(socketPath, () =>
						socket.write(`${JSON.stringify({ action, params: { id, behavior: "allow" }, callerNodeId: "a" })}\n`),
					);
					socket.once("data", () => {
						socket.destroy();
						resolve();
					});
				});
			}
			assert.equal(hub.activity()[0]!.request?.id, id);
			await server.close();
			assert.deepEqual(await second, { code: 0, out: "" });
		} finally {
			await server.close();
		}
	});

	it("não faz nada fora do Orquestra", async () => {
		assert.deepEqual(await run({}, { hook_event_name: "PermissionRequest" }), { code: 0, out: "" });
	});
});
