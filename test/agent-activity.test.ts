import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withClaudeHooks } from "../src/main/agent-hooks.ts";
import { PtyManager, type PtyProcess } from "../src/main/pty-manager.ts";
import {
	nextAttention,
	summarizeActivity,
} from "../src/renderer/src/features/agents/model/AgentActivityStore.ts";
import { findLastMatchingLine, resolveAgentState } from "../src/shared/agent-activity.ts";

function createManager() {
	let emit: (data: string) => void = () => {};
	const pty: PtyProcess = {
		pid: 10,
		write() {},
		resize() {},
		kill() {},
		onData: (cb) => {
			emit = cb;
		},
		onExit() {},
	};
	const manager = new PtyManager(
		() => pty,
		{ onData() {}, onStatus() {} },
		{ SHELL: "/bin/sh" },
		() => [{ pid: 10, ppid: 1, name: "sh", command: "sh", state: "S", isRoot: true }],
	);
	manager.start({ nodeId: "a", workspaceId: "w", cwd: "/tmp", cols: 80, rows: 24 });
	return { manager, emit: (data: string) => emit(data) };
}

describe("estado dos agentes", () => {
	it("prioriza o aviso do agente e só estima pela saída quando não há aviso", () => {
		assert.deepEqual(resolveAgentState(undefined, 1_000, 2_000), { state: "working", source: "output" });
		assert.deepEqual(resolveAgentState(undefined, 1_000, 9_000), { state: "idle", source: "output" });
		assert.equal(resolveAgentState({ state: "waiting", at: 0 }, 0, 900_000).state, "waiting");
	});

	it("não deixa um agente preso em 'trabalhando' quando o aviso de fim não chega", () => {
		assert.equal(resolveAgentState({ state: "working", at: 0 }, 55_000, 60_000).state, "working");
		assert.equal(resolveAgentState({ state: "working", at: 0 }, 5_000, 60_000).state, "idle");
	});

	it("protege da hibernação quem espera resposta e libera quem foi visto", () => {
		const { manager } = createManager();
		assert.equal(manager.setAgentSignal("a", "waiting"), true);
		assert.equal(manager.hasOngoingWork("a", 0), true);
		manager.setAgentSignal("a", "done");
		assert.equal(manager.listActivity()[0]!.state, "done");
		manager.markAgentSeen("a");
		assert.equal(manager.listActivity()[0]!.state, "idle");
		assert.equal(manager.hasOngoingWork("a", 0), false);
		assert.equal(manager.setAgentSignal("inexistente", "done"), false);
	});

	it("encerrar pela lista de memória avisa o card", () => {
		const statuses: string[] = [];
		const manager = new PtyManager(
			() => ({ pid: 1, write() {}, resize() {}, kill() {}, onData() {}, onExit() {} }),
			{ onData() {}, onStatus: (ev) => void statuses.push(ev.status) },
			{ SHELL: "/bin/sh" },
		);
		manager.start({ nodeId: "a", workspaceId: "w", cwd: "/tmp", cols: 80, rows: 24 });
		assert.equal(manager.stop("a"), true);
		assert.equal(manager.stop("a"), false);
		assert.deepEqual(statuses, ["running", "exited"]);
	});

	it("responder ao agente tira o pedido de atenção; digitar sem enviar não", () => {
		const { manager } = createManager();
		manager.setAgentSignal("a", "waiting");
		manager.write("a", "si");
		assert.equal(manager.listActivity()[0]!.state, "waiting");
		manager.write("a", "m\r");
		assert.equal(manager.listActivity()[0]!.state, "working");
	});

	it("não confunde o eco da digitação com trabalho do agente", () => {
		const { manager, emit } = createManager();
		manager.write("a", "l");
		emit("l");
		assert.equal(manager.listActivity()[0]!.state, "idle");
	});

	it("liga os hooks só em sessões interativas do Claude Code", () => {
		const f = "/tmp/com espaço/h.json";
		assert.equal(withClaudeHooks("claude", f), `claude --settings '${f}'`);
		assert.equal(withClaudeHooks("claude --resume abc", f), `claude --settings '${f}' --resume abc`);
		for (const other of ["claude mcp list", "claude-outro", "codex", "", "claude --settings x.json"]) {
			assert.equal(withClaudeHooks(other, f), other);
		}
		assert.equal(withClaudeHooks("claude", null), "claude");
	});

	it("resume e percorre os agentes por ordem de atenção", () => {
		const item = (nodeId: string, state: "waiting" | "done" | "working" | "idle", since = 0) => ({
			nodeId, workspaceId: "w", state, since, source: "hook" as const,
		});
		const items = [item("t", "working"), item("d", "done"), item("w2", "waiting", 9), item("w1", "waiting", 1)];
		assert.equal(summarizeActivity(items).text, "2 precisam de você");
		assert.equal(summarizeActivity([item("p", "idle")]).text, "1 parado");
		assert.equal(nextAttention(items, null)?.nodeId, "w1");
		assert.equal(nextAttention(items, "w1")?.nodeId, "w2");
		assert.equal(nextAttention(items, "d")?.nodeId, "w1");
		assert.equal(nextAttention([item("t", "working")], null), null);
	});
});

describe("busca no conteúdo", () => {
	it("acha a ocorrência mais recente sem diferenciar acentos", () => {
		assert.equal(findLastMatchingLine("Migração 1\r\nok\r\nmigração 2", "MIGRACAO"), "migração 2");
		assert.equal(findLastMatchingLine("nada", "erro"), null);
	});

	it("procura no histórico dos terminais ignorando cores", () => {
		const { manager, emit } = createManager();
		emit("\x1b[31mErro: conexão recusada\x1b[0m\r\n$ ");
		assert.deepEqual(manager.searchOutput("conexao"), [
			{ nodeId: "a", workspaceId: "w", line: "Erro: conexão recusada" },
		]);
	});
});
