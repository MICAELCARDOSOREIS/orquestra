import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { applyRestorePoint, createRestorePoint, diffRestorePoint, listRestorePoints } from "../src/main/restore-points.ts";
import { changesGit, isHeavy, TeamGuard, type TeamMember } from "../src/main/team-guard.ts";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-guard-")));
after(() => fs.rmSync(root, { recursive: true, force: true }));

function createTeam() {
	const running = new Set(["m", "a", "b"]);
	const working = new Set(["a", "b"]);
	const clock = { now: 1_000_000 };
	const guard = new TeamGuard({
		isRunning: (id) => running.has(id),
		isWorking: (id) => working.has(id),
		now: () => clock.now,
	});
	const member = (id: string): TeamMember => ({ id, name: id.toUpperCase(), workspaceId: "w", root, teamBusy: true, isLeader: id === "m" });
	const use = async (id: string, tool_name: string, tool_input: object, signal?: AbortSignal) => {
		const out = await guard.before(member(id), { hook_event_name: "PreToolUse", tool_name, tool_input, cwd: root }, signal);
		return (out?.hookSpecificOutput as { permissionDecisionReason?: string } | undefined)?.permissionDecisionReason ?? null;
	};
	const edit = (id: string, file_path: string) => use(id, "Edit", { file_path });
	const bash = (id: string, command: string, signal?: AbortSignal) => use(id, "Bash", { command }, signal);
	return { guard, member, use, edit, bash, running, working, clock };
}

describe("arquivos da equipe", () => {
	it("reserva a quem edita até o fim do turno", async () => {
		const { guard, edit } = createTeam();
		assert.equal(await edit("a", "api.ts"), null);
		assert.equal(await edit("a", path.join(root, "api.ts")), null);
		assert.match((await edit("b", "./x/../api.ts"))!, /api\.ts está com "A".*files wait/);
		guard.turnEnded("a");
		assert.equal(await edit("b", "api.ts"), null);
	});

	it("reconhece o mesmo arquivo por um link simbólico", async () => {
		const { edit } = createTeam();
		fs.mkdirSync(path.join(root, "real"), { recursive: true });
		fs.symlinkSync(path.join(root, "real"), path.join(root, "atalho"));
		assert.equal(await edit("a", "real/novo.ts"), null);
		assert.ok(await edit("b", "atalho/novo.ts"));
	});

	it("reserva áreas até o fim do pedido e recusa sobreposição", async () => {
		const { guard, member, edit } = createTeam();
		guard.reserve("p-1", member("a"), guard.parseAreas(["server/**", "package.json"], root));
		assert.ok(await edit("b", "server/rotas/x.ts"));
		assert.ok(await edit("m", "package.json"), "vale também para o Maestro");
		assert.equal(await edit("b", "server-antigo/x.ts"), null, "nome parecido não é a mesma pasta");
		assert.equal(await edit("a", "server/x.ts"), null);
		assert.throws(() => guard.parseAreas(["server/rotas"], root), /se sobrepõe a 'server', de "A"/);
		assert.throws(() => guard.parseAreas(["**"], root), /se sobrepõe/);
		assert.throws(() => guard.parseAreas(["../fora"], root), /fora do projeto/);
		assert.throws(() => guard.parseAreas(["src/*.ts"], root), /inválida/);
		assert.equal(guard.parseAreas(["server/rotas"], root, "a").length, 1, "o mesmo agente pode receber outro pedido");
		guard.turnEnded("a");
		assert.ok(await edit("b", "server/x.ts"), "a área continua até o pedido terminar");
		guard.taskEnded("p-1", "a");
		assert.equal(await edit("b", "server/x.ts"), null);
	});

	it("um patch reserva todos os arquivos ou nenhum", async () => {
		const { use, edit } = createTeam();
		await edit("a", "um.ts");
		const command = "*** Update File: dois.ts\n*** Move to: tres.ts\n*** Add File: um.ts";
		assert.match((await use("b", "apply_patch", { command }))!, /um\.ts/);
		assert.equal(await edit("a", "dois.ts"), null);
	});

	it("libera o que ficou com um agente fechado ou que parou sem avisar", async () => {
		const { edit, running, working, clock } = createTeam();
		await edit("a", "x.ts");
		working.delete("a");
		assert.ok(await edit("b", "x.ts"), "parado há pouco pode ser só atraso");
		clock.now += 31_000;
		assert.equal(await edit("b", "x.ts"), null);
		running.delete("b");
		assert.equal(await edit("m", "x.ts"), null);
	});

	it("espera a liberação e não deixa dois agentes presos um no outro", async () => {
		const { guard, member, edit } = createTeam();
		await edit("a", "x.ts");
		await edit("b", "y.ts");
		const waiting = guard.waitFile(member("b"), path.join(root, "x.ts"), 60_000);
		await assert.rejects(guard.waitFile(member("a"), path.join(root, "y.ts"), 60_000), /também espera um arquivo seu/);
		guard.turnEnded("a");
		assert.deepEqual(await waiting, { free: true });
		assert.deepEqual(await guard.waitFile(member("a"), path.join(root, "y.ts"), 0), { free: false, owner: "B" });
	});

	it("conta ao Maestro quando um comando altera arquivo de outro", async () => {
		const { guard, member, edit } = createTeam();
		await edit("a", "x.ts");
		const event = (file: string) => ({ tool_name: "Bash", cwd: root, tool_response: { bashEditDiff: { changedFiles: [file] } } });
		guard.after(member("b"), event("livre.ts"));
		assert.equal(guard.taskEnded("p-0", "b"), undefined);
		guard.after(member("b"), event("x.ts"));
		assert.match(guard.taskEnded("p-1", "b")!, /x\.ts \(A\)/);
		assert.equal(guard.taskEnded("p-2", "b"), undefined);
	});
});

describe("comandos da equipe", () => {
	it("roda uma instalação ou build por vez, na ordem", async () => {
		const { guard, member, bash } = createTeam();
		assert.equal(await bash("a", "npm install"), null);
		const order: string[] = [];
		const b = bash("b", "npm run build").then(() => order.push("b"));
		const m = bash("m", "npm ci").then(() => order.push("m"));
		assert.equal(await bash("a", "ls"), null, "a próxima ação de quem instalava encerra a vez dele");
		await b;
		assert.deepEqual(order, ["b"]);
		guard.after(member("b"), { tool_name: "Bash", tool_input: { command: "ls" } });
		await new Promise((r) => setTimeout(r, 250));
		assert.deepEqual(order, ["b"], "o aviso atrasado de outro comando não libera a vez");
		guard.after(member("b"), { hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command: "npm run build" } });
		await m;
		assert.deepEqual(order, ["b", "m"]);
	});

	it("desiste da vez quando o agente cancela a espera", async () => {
		const { guard, bash } = createTeam();
		await bash("a", "npm install");
		const abort = new AbortController();
		const gaveUp = bash("b", "npm install", abort.signal);
		abort.abort();
		assert.equal(await gaveUp, null);
		guard.turnEnded("a");
		assert.equal(await bash("m", "npm install"), null);
	});

	it("deixa o Git com o Maestro, e só depois da equipe", async () => {
		const { guard, member, bash } = createTeam();
		assert.match((await bash("a", "git stash"))!, /ficam com o Maestro/);
		assert.match((await bash("m", "git commit -m x"))!, /ainda está trabalhando/);
		const event = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git commit -m x" } };
		assert.equal(await guard.before({ ...member("m"), teamBusy: false }, event), null);
	});

	it("distingue consultar de alterar", () => {
		for (const command of [
			"git status", "git -C sub diff --stat | head", "git branch --show-current", "git stash list", "git log --oneline 2>&1",
			"git --no-pager show HEAD", "echo 'git commit'", 'grep -rn "git stash" src', "cat > a.md <<'EOF'\ngit commit -m x\nEOF", "git remote -v",
			"cat .git/config", "legit commit",
		]) assert.equal(changesGit(command), false, command);
		for (const command of [
			"git add -A && git commit -m 'x'", "cd a; git checkout main", "git -C sub reset --hard", "(git stash)", "git branch -D x",
			"GIT_DIR=x git push", "x=$(git stash)", "/usr/bin/git pull", "git -c a.b=c commit", "git branch nova", "git worktree add ../x",
		]) assert.equal(changesGit(command), true, command);
		for (const command of ["npm i", "npm run build:main", "cd web && pnpm add x", "yarn", "npx prisma migrate dev", "CI=1 npm ci", "./gradlew assemble"])
			assert.equal(isHeavy(command), true, command);
		for (const command of ["npm test", "npm run dev", "npm ls", "echo 'npm install'", "node build.js", "cat Makefile", "npm run typecheck", "yarn test"])
			assert.equal(isHeavy(command), false, command);
	});
});

describe("ponto de retorno", () => {
	it("guarda e devolve o estado sem tocar em branch, índice ou stash, e pode ser desfeito", async () => {
		const dir = path.join(root, "repo");
		fs.mkdirSync(dir);
		const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
		const write = (name: string, text: string) => fs.writeFileSync(path.join(dir, name), text);
		const read = (name: string) => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), "utf8") : null);
		git("init", "-q");
		git("config", "user.name", "Teste");
		git("config", "user.email", "teste@orquestra.local");
		write(".gitignore", ".env\n");
		write("a.txt", "1");
		git("add", ".");
		git("commit", "-qm", "início");
		write("a.txt", "não commitado");
		write("solto.txt", "novo");
		write(".env", "segredo");
		git("add", "a.txt");
		const before = [git("status", "--porcelain"), git("rev-parse", "HEAD"), git("branch", "-a"), git("stash", "list")];

		const point = (await createRestorePoint(dir, "Antes da equipe"))!;
		assert.deepEqual([git("status", "--porcelain"), git("rev-parse", "HEAD"), git("branch", "-a"), git("stash", "list")], before);

		write("a.txt", "da equipe");
		write("criado pela equipe.txt", "x");
		write(".env", "alterado");
		fs.rmSync(path.join(dir, "solto.txt"));
		assert.deepEqual((await diffRestorePoint(dir, point.id)).map((line) => line[0]).sort(), ["A", "D", "M"]);
		assert.equal((await listRestorePoints(dir)).length, 1, "comparar não deixa rastro");

		const { undo, removed } = await applyRestorePoint(dir, point.id);
		assert.deepEqual([read("a.txt"), read("solto.txt"), read("criado pela equipe.txt")], ["não commitado", "novo", null]);
		assert.deepEqual(removed, ["criado pela equipe.txt"]);
		assert.equal(read(".env"), "alterado", "ignorados não são tocados");
		await applyRestorePoint(dir, undo);
		assert.deepEqual([read("a.txt"), read("solto.txt"), read("criado pela equipe.txt")], ["da equipe", null, "x"]);
		await assert.rejects(applyRestorePoint(dir, "../../heads/master"), /não encontrado/);
	});

	it("funciona em repositório sem commits, limita a quantidade e ignora pastas sem Git", async () => {
		const dir = path.join(root, "vazio");
		fs.mkdirSync(dir);
		assert.equal(await createRestorePoint(dir, "x"), null);
		execFileSync("git", ["init", "-q"], { cwd: dir });
		for (let i = 0; i < 12; i++) await createRestorePoint(dir, `p${i}`);
		const points = await listRestorePoints(dir);
		assert.equal(points.length, 10);
		assert.equal(points[0]!.label, "p11");
	});
});
