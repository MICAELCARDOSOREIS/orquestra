import assert from "node:assert/strict";
import test from "node:test";
import { PtyManager, type PtyProcess } from "../src/main/pty-manager.ts";
import { statusEnv, TerminalStatusReader } from "../src/main/terminal-status.ts";

const status = (fields: string) => `\x1b]7501;${fields}:app=antigravity\x07`;
const BLOCKED = status("state=blocked:kind=permission");

test("lê o último estado do trecho, mesmo cortado em qualquer ponto", () => {
	assert.equal(new TerminalStatusReader().read("saída comum \x1b[31mcolorida"), null);
	assert.equal(new TerminalStatusReader().read(`a${status("state=working")}b${BLOCKED}c`), true);
	assert.equal(new TerminalStatusReader().read(BLOCKED + status("state=done")), false);
	for (let cut = 1; cut < BLOCKED.length; cut++) {
		const reader = new TerminalStatusReader();
		assert.equal(reader.read(`texto${BLOCKED.slice(0, cut)}`), null, `corte em ${cut}`);
		assert.equal(reader.read(`${BLOCKED.slice(cut)}resto`), true, `corte em ${cut}`);
	}
});

test("no tmux, vale o indicador de progresso; fora dele, o progresso não é permissão", () => {
	const alert = "\x1b]9;4;4;100\x07";
	assert.equal(new TerminalStatusReader().read(alert), null);
	const reader = new TerminalStatusReader(true);
	assert.equal(reader.read(alert.slice(0, 4)), null);
	assert.equal(reader.read(alert.slice(4)), true);
	assert.equal(reader.read("\x1b]9;4;0;100\x07"), false);
	assert.equal(reader.read("\x1b]9;notificação comum\x07"), null);
});

test("um aviso que nunca termina não acumula memória nem atrapalha o próximo", () => {
	const reader = new TerminalStatusReader();
	assert.equal(reader.read(`\x1b]7501;${"x".repeat(10_000)}`), null);
	assert.equal(reader.read(BLOCKED), true);
});

test("o agente bloqueado precisa do usuário até ele mesmo avisar outra coisa", () => {
	let emit: (data: string) => void = () => {};
	const changes: string[] = [];
	const pty = {
		pid: 1,
		write() {},
		resize() {},
		kill() {},
		onData: (listener: (data: string) => void) => void (emit = listener),
		onExit() {},
	} as unknown as PtyProcess;
	const manager = new PtyManager(() => pty, { onData() {}, onStatus() {}, onBlocked: (id) => changes.push(id) });
	manager.start({ nodeId: "n1", workspaceId: "w", command: "agy", cwd: "/tmp", cols: 80, rows: 24 });
	const state = () => manager.listActivity()[0]!.state;

	emit(BLOCKED);
	emit(BLOCKED);
	assert.equal(state(), "waiting");
	assert.deepEqual(changes, ["n1"], "avisa só na mudança");
	assert.equal(manager.hasOngoingWork("n1"), true);
	// Hooks chegam em segundo plano: um atrasado não esconde a pergunta que está na tela.
	manager.setAgentSignal("n1", "working");
	manager.write("n1", "\r");
	assert.equal(state(), "waiting");
	emit(status("state=working"));
	assert.equal(state(), "working");
	assert.deepEqual(changes, ["n1", "n1"]);
});

test("só o Antigravity recebe o aviso ligado, e a escolha do usuário prevalece", () => {
	assert.deepEqual(statusEnv("agy --model x", {}), { AGY_CLI_OSC7501: "on", AGY_CLI_OSC94: "on" });
	assert.deepEqual(statusEnv("agy", { AGY_CLI_OSC7501: "off" }), { AGY_CLI_OSC94: "on" });
	assert.deepEqual(statusEnv("claude", {}), {});
});
