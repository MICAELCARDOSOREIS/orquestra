/** Memória livre, portas e dados da tela: regras que não dependem de terminais. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it, mock } from "node:test";
import { AgentMemory, memoryRefusal } from "../src/main/team-memory.ts";
import { FIRST_PORT, LAST_PORT, parseListening, portEnv, TeamPorts } from "../src/main/team-ports.ts";
import { registerTeamIpc, TeamView } from "../src/main/team-view.ts";
import type { TeamReservation, TeamSnapshot } from "../src/shared/agent-tasks.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-recursos-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("limite pela memória livre", () => {
	const check = (availableMb: number | null, command = "claude", extra = {}) =>
		memoryRefusal({ availableMb, command, opened: [], now: 100_000, team: ["API", "Tela"], ...extra });

	it("exige o agente mais a reserva do sistema", () => {
		assert.equal(check(950), null);
		assert.match(check(949)!, /949 MB livres.*350 MB.*600 MB.*API, Tela.*espere/);
		assert.match(check(1_049, "opencode")!, /450 MB/);
		assert.equal(check(1_050, "opencode"), null);
		assert.doesNotMatch(check(100, "claude", { team: [] })!, /\(\)/);
	});

	it("desconta quem abriu há menos de 30 s", () => {
		const opened = [{ command: "opencode", at: 80_000 }, { command: "claude", at: 69_000 }];
		assert.match(check(1_399, "claude", { opened })!, /450 MB são de agentes que acabaram de abrir/);
		assert.equal(check(1_400, "claude", { opened }), null);
	});

	it("não barra quando não dá para medir", () => assert.equal(check(null), null));

	it("conta só terminais de agentes e esquece os antigos", () => {
		const memory = new AgentMemory(() => 1_200);
		memory.opened("npm run dev", 0);
		assert.equal(memory.refusal("claude", [], 1_000), null);
		memory.opened("gemini", 1_000);
		assert.ok(memory.refusal("claude", [], 2_000));
		assert.equal(memory.refusal("claude", [], 31_000), null);
	});
});

describe("porta de cada agente", () => {
	const file = path.join(dir, "team-ports.json");

	it("é estável, não se repete e pula as ocupadas", () => {
		const ports = new TeamPorts(file, () => new Set([FIRST_PORT, FIRST_PORT + 2]));
		assert.equal(ports.portFor("a", ["a", "b"]), FIRST_PORT + 1);
		assert.equal(ports.portFor("b", ["a", "b"]), FIRST_PORT + 3);
		assert.equal(ports.portFor("a", ["a", "b"]), FIRST_PORT + 1);
		assert.equal(fs.statSync(file).mode & 0o777, 0o600);
		// O próprio servidor do agente ocupa a porta dele depois de reabrir.
		const reopened = new TeamPorts(file, () => new Set([FIRST_PORT + 1]));
		assert.equal(reopened.portFor("a", ["a", "b"]), FIRST_PORT + 1);
		assert.equal(reopened.portFor("c", ["b", "c"]), FIRST_PORT, "a do card fechado volta a ficar livre");
	});

	it("tolera arquivo inválido e a falta de portas", () => {
		fs.writeFileSync(file, '{"a": 80, "b": 3200, "c": 3200, "d": "x"}');
		const ports = new TeamPorts(file, () => new Set());
		assert.equal(ports.portFor("b", ["a", "b", "c"]), 3200);
		assert.equal(ports.portFor("a", ["a", "b", "c"]), FIRST_PORT);
		assert.equal(ports.portFor("c", ["a", "b", "c"]), FIRST_PORT + 1);
		fs.writeFileSync(file, "{quebrado");
		assert.equal(new TeamPorts(file, () => new Set()).portFor("z", ["z"]), FIRST_PORT);
		const all = new Set(Array.from({ length: LAST_PORT - FIRST_PORT + 1 }, (_, i) => FIRST_PORT + i));
		assert.equal(new TeamPorts(path.join(dir, "cheias.json"), () => all).portFor("z", ["z"]), null);
	});

	it("a porta escolhida no card prevalece", () => {
		const never = () => assert.fail("não deveria reservar");
		assert.deepEqual(portEnv("claude", { PORT: "5000" }, never), { ORQUESTRA_PORT: "5000" });
		assert.deepEqual(portEnv("A=1 PORT=5001 claude", {}, never), { ORQUESTRA_PORT: "5001" });
		assert.deepEqual(portEnv("SUPPORT=1 claude", {}, () => 3100), { PORT: "3100", ORQUESTRA_PORT: "3100" });
		assert.deepEqual(portEnv("claude", {}, () => null), {});
	});

	it("lê só as portas em escuta", () => {
		const raw = [
			"  sl  local_address rem_address   st",
			"   0: 0100007F:0C1C 00000000:0000 0A 00000000:00000000",
			"   1: 0100007F:0C1D 0100007F:9999 01 00000000:00000000",
			"   0: 00000000000000000000000000000000:0C1E 00000000000000000000000000000000:0000 0A 0",
		].join("\n");
		assert.deepEqual(parseListening(raw), [3100, 3102]);
	});
});

describe("dados para a tela", () => {
	it("agrupa os avisos, só envia o que mudou e percebe reservas vencidas", () => {
		mock.timers.enable({ apis: ["setTimeout"] });
		try {
			let reservations: TeamReservation[] = [];
			const sent: TeamSnapshot[] = [];
			const view = new TeamView(null, { reservations: () => reservations, waits: () => [] }, (s) => sent.push(s));
			view.touch();
			mock.timers.tick(200);
			assert.equal(sent.length, 0, "nada mudou");
			reservations = [{ workspaceId: "w", path: "a.ts", ownerId: "a", ownerName: "A", kind: "file" }];
			for (let i = 0; i < 5; i++) view.touch();
			mock.timers.tick(199);
			assert.equal(sent.length, 0);
			mock.timers.tick(1);
			assert.equal(sent.length, 1);
			view.touch();
			mock.timers.tick(200);
			assert.equal(sent.length, 1);
			reservations = [];
			mock.timers.tick(5_000);
			mock.timers.tick(200);
			assert.deepEqual(sent[1]?.reservations, []);
			view.touch();
			view.close();
			mock.timers.tick(10_000);
			assert.equal(sent.length, 2);
		} finally {
			mock.timers.reset();
		}
	});

	it("os canais conferem quem chama e o que foi pedido", async () => {
		const handlers = new Map<string, (ev: unknown, arg?: unknown) => unknown>();
		const calls: string[] = [];
		const snapshot: TeamSnapshot = { tasks: [], reservations: [], waits: [] };
		registerTeamIpc(
			{ handle: (channel: string, fn: never) => void handlers.set(channel, fn) } as never,
			(ev) => (ev as unknown) === "app",
			{
				teamSnapshot: () => snapshot,
				cancelTask: (id) => Boolean(calls.push(`cancelar ${id}`)),
				resumeTask: async (id) => Boolean(calls.push(`retomar ${id}`)),
			},
		);
		assert.equal(handlers.get("agents:team")!("app"), snapshot);
		for (const channel of ["agents:team", "agents:team-cancel", "agents:team-resume"]) {
			assert.throws(() => handlers.get(channel)!("outra página", "p-0a1b2c3d"), /não autorizado/);
		}
		for (const bad of [undefined, 1, {}, "", "p-x", "../../p-0a1b2c3d"]) {
			assert.equal(await handlers.get("agents:team-cancel")!("app", bad), false);
			assert.equal(await handlers.get("agents:team-resume")!("app", bad), false);
		}
		assert.equal(await handlers.get("agents:team-cancel")!("app", "p-0a1b2c3d"), true);
		assert.equal(await handlers.get("agents:team-resume")!("app", "p-0a1b2c3d"), true);
		assert.deepEqual(calls, ["cancelar p-0a1b2c3d", "retomar p-0a1b2c3d"]);
	});
});
