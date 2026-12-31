/**
 * Evita que agentes da mesma equipe, que dividem uma pasta, atrapalhem uns aos outros. Decide antes
 * de cada ferramenta: arquivo reservado por outro, comando pesado em andamento e mudança no Git.
 *
 * É uma proteção contra acidentes, não uma barreira de segurança: um script pode alterar arquivos sem
 * passar por aqui. Nesse caso, a alteração em arquivo de outro agente aparece no resultado do pedido.
 */

import fs from "node:fs";
import path from "node:path";
import type { TeamReservation, TeamWait } from "../shared/agent-tasks.ts";
import { changesFromTool } from "./agent-changes.ts";

type Json = Record<string, unknown>;

const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit", "apply_patch"]);
/** Menor que o limite do hook: depois dele o comando seguiria sem proteção. */
const MAX_COMMAND_WAIT_MS = 9 * 60_000;
const POLL_MS = 200;
const MAX_COMMAND_VIEW = 200;
/** O aviso de fim do turno pode se perder; antes disso, o estado parado pode ser só um atraso. */
const STALE_MS = 30_000;

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

export interface TeamMember {
	id: string;
	name: string;
	workspaceId: string;
	/** Pasta do projeto em que trabalha. */
	root: string;
	/** Há pedidos do Maestro da equipe em aberto. */
	teamBusy: boolean;
	isLeader: boolean;
}

type Owner = Pick<TeamMember, "id" | "name" | "workspaceId" | "root">;

interface Area extends Owner {
	taskId: string;
	path: string;
}

interface HeavyCommand extends Owner {
	command: string;
	agentId: string;
	since: number;
}

interface Ticket {
	member: Owner;
	command: string;
}

export interface TeamGuardDeps {
	/** O agente está com um turno em andamento. */
	isWorking: (nodeId: string) => boolean;
	isRunning: (nodeId: string) => boolean;
	now?: () => number;
	/** Reservas ou esperas podem ter mudado. */
	onChange?: () => void;
}

export class TeamGuard {
	readonly #deps: TeamGuardDeps;
	/** Reservadas pelo Maestro ao delegar; valem até o fim do pedido. */
	#areas: Area[] = [];
	/** Arquivos editados no turno atual de cada agente. */
	readonly #files = new Map<string, Owner & { at: number }>();
	readonly #heavy = new Map<string, HeavyCommand>();
	readonly #heavyQueue = new Map<string, Ticket[]>();
	/** Quem espera qual arquivo, para não deixar dois agentes esperando um pelo outro. */
	readonly #waiting = new Map<string, { member: Owner; file: string }>();
	readonly #overlaps = new Map<string, Set<string>>();

	constructor(deps: TeamGuardDeps) {
		this.#deps = deps;
	}

	static handles(event: Json): boolean {
		const tool = str(event.tool_name);
		return event.hook_event_name === "PreToolUse" && (tool === "Bash" || EDIT_TOOLS.has(tool));
	}

	/** Resposta do hook: `null` deixa o agente seguir com as permissões normais dele. */
	async before(member: TeamMember, event: Json, signal?: AbortSignal): Promise<Json | null> {
		const agentId = str(event.agent_id);
		// Um agente roda um comando pesado por vez: se já está em outra ação, o anterior acabou.
		this.#releaseHeavy(member.id, agentId);
		const reason =
			event.tool_name === "Bash"
				? await this.#beforeCommand(member, str(rec(event.tool_input).command), agentId, signal)
				: this.#beforeEdit(member, event);
		return reason
			? {
					hookSpecificOutput: {
						hookEventName: "PreToolUse",
						permissionDecision: "deny",
						permissionDecisionReason: `[Orquestra] ${reason}`,
					},
				}
			: null;
	}

	/** Uma ferramenta terminou, com ou sem erro. */
	after(member: TeamMember, event: Json): void {
		if (event.tool_name !== "Bash") return;
		// O aviso chega em segundo plano: o de um comando anterior não encerra o que roda agora.
		const { command } = rec(event.tool_input);
		if (this.#heavy.get(member.root)?.command === command) this.#releaseHeavy(member.id, str(event.agent_id));
		for (const { file } of changesFromTool("Bash", {}, rec(event.tool_response))) {
			const target = realPath(path.resolve(str(event.cwd) || member.root, file));
			const owner = this.#ownerOf(target, member.id);
			if (!owner) continue;
			const list = this.#overlaps.get(member.id) ?? new Set();
			list.add(`${path.relative(member.root, target)} (${owner.name})`);
			this.#overlaps.set(member.id, list);
		}
	}

	turnEnded(nodeId: string): void {
		for (const [file, owner] of this.#files) if (owner.id === nodeId) this.#files.delete(file);
		this.#releaseHeavy(nodeId);
		this.#deps.onChange?.();
	}

	/** O pedido acabou. Devolve o que o Maestro precisa conferir, se houver. */
	taskEnded(taskId: string, nodeId: string): string | undefined {
		this.#areas = this.#areas.filter((area) => area.taskId !== taskId);
		this.#deps.onChange?.();
		const overlaps = this.#overlaps.get(nodeId);
		this.#overlaps.delete(nodeId);
		if (!overlaps?.size) return undefined;
		return `Atenção: um comando dele alterou arquivos reservados a outro agente. Confira: ${[...overlaps].slice(0, 20).join(", ")}.`;
	}

	/** Valida as áreas de um pedido novo; lança um erro que o Maestro consegue corrigir. */
	parseAreas(patterns: readonly string[], root: string, nodeId?: string): string[] {
		const base = realPath(path.resolve(root));
		return patterns.map((pattern) => {
			const plain = pattern.replace(/(^|\/)\*\*?$/, "") || ".";
			if (/[*?[\]{}]/.test(plain)) {
				throw new Error(`Área '${pattern}' inválida. Use uma pasta ("server/**") ou um arquivo ("package.json").`);
			}
			const target = realPath(path.resolve(base, plain));
			if (!contains(base, target)) throw new Error(`A área '${pattern}' fica fora do projeto.`);
			this.#assertFree(pattern, target, base, nodeId);
			return target;
		});
	}

	/** As áreas de um pedido retomado podem ter ido para outro agente. */
	assertFree(areas: readonly string[], root: string, nodeId: string): void {
		for (const area of areas) this.#assertFree(relativeTo(root, area), area, root, nodeId);
	}

	#assertFree(label: string, target: string, base: string, nodeId?: string): void {
		this.#dropClosed();
		const clash = this.#areas.find(
			(area) => area.id !== nodeId && (contains(area.path, target) || contains(target, area.path)),
		);
		if (!clash) return;
		throw new Error(
			`A área '${label}' se sobrepõe a '${path.relative(base, clash.path) || "."}', de "${clash.name}". Divida de outro jeito ou espere o pedido dele terminar.`,
		);
	}

	reserve(taskId: string, { id, name, workspaceId, root }: Owner, areas: readonly string[]): void {
		for (const area of areas) this.#areas.push({ taskId, id, name, workspaceId, root, path: area });
		this.#deps.onChange?.();
	}

	/** Espera um arquivo ser liberado. */
	async waitFile(
		member: Owner,
		file: string,
		timeoutMs: number,
		signal?: AbortSignal,
	): Promise<{ free: boolean; owner?: string }> {
		const target = realPath(file);
		const deadline = this.#now() + timeoutMs;
		this.#waiting.set(member.id, { member, file: target });
		this.#deps.onChange?.();
		try {
			for (;;) {
				const owner = this.#ownerOf(target, member.id);
				if (!owner) return { free: true };
				if (this.#waitsFor(owner.id, member.id)) {
					throw new Error(
						`"${owner.name}" também espera um arquivo seu. Termine o que dá e encerre o turno explicando o que falta: isso libera os seus arquivos.`,
					);
				}
				if (signal?.aborted || this.#now() >= deadline) return { free: false, owner: owner.name };
				await sleep(POLL_MS, signal);
			}
		} finally {
			this.#waiting.delete(member.id);
			this.#deps.onChange?.();
		}
	}

	list(): Array<{ path: string; owner: string; kind: "area" | "file" }> {
		this.#dropClosed();
		return [
			...this.#areas.map((a) => ({ path: a.path, owner: a.name, kind: "area" as const })),
			...[...this.#files].map(([file, o]) => ({ path: file, owner: o.name, kind: "file" as const })),
		];
	}

	reservations(): TeamReservation[] {
		this.#dropClosed();
		const view = (owner: Owner, file: string, kind: TeamReservation["kind"]): TeamReservation => ({
			workspaceId: owner.workspaceId,
			path: relativeTo(owner.root, file),
			ownerId: owner.id,
			ownerName: owner.name,
			kind,
		});
		return [
			...this.#areas.map((area) => view(area, area.path, "area")),
			...[...this.#files].map(([file, owner]) => view(owner, file, "file")),
		];
	}

	/** Quem está parado agora, e por causa de quem. */
	waits(): TeamWait[] {
		const waits: TeamWait[] = [];
		const add = (member: Owner, kind: TeamWait["kind"], target: string, owner: Pick<Owner, "id" | "name">) =>
			waits.push({
				workspaceId: member.workspaceId,
				nodeId: member.id,
				name: member.name,
				kind,
				target,
				ownerId: owner.id,
				ownerName: owner.name,
			});
		for (const { member, file } of this.#waiting.values()) {
			const owner = this.#ownerOf(file, member.id);
			if (owner) add(member, "file", relativeTo(member.root, file), owner);
		}
		for (const [root, queue] of this.#heavyQueue) {
			const current = this.#heavyIn(root);
			for (const ticket of queue) {
				const ahead = current ?? (ticket === queue[0] ? undefined : queue[0]!.member);
				if (ahead) add(ticket.member, "command", ticket.command.trim().slice(0, MAX_COMMAND_VIEW), ahead);
			}
		}
		return waits;
	}

	#beforeEdit(member: TeamMember, event: Json): string | undefined {
		const files = editedFiles(event).map((file) =>
			realPath(path.resolve(str(event.cwd) || member.root, file)),
		);
		for (const file of files) {
			const owner = this.#ownerOf(file, member.id);
			if (!owner) continue;
			const name = path.relative(member.root, file) || file;
			return member.isLeader
				? `${name} está com "${owner.name}". Delegue a mudança a esse agente ou espere o pedido dele terminar.`
				: `${name} está com "${owner.name}". Não altere por outro meio. Siga com outra parte e, se só faltar isso, espere com: orquestra files wait "${name}". Depois leia o arquivo de novo.`;
		}
		// Tudo ou nada: um patch não reserva metade dos arquivos.
		const { id, name, workspaceId, root } = member;
		for (const file of files) this.#files.set(file, { id, name, workspaceId, root, at: this.#now() });
		this.#deps.onChange?.();
		return undefined;
	}

	async #beforeCommand(
		member: TeamMember,
		command: string,
		agentId: string,
		signal?: AbortSignal,
	): Promise<string | undefined> {
		if (member.teamBusy && changesGit(command)) {
			return member.isLeader
				? "A equipe ainda está trabalhando nesta pasta, e o Git é de todos. Mexa nele depois que os pedidos terminarem."
				: "O Git é de toda a equipe: commit, stash, troca de branch e afins ficam com o Maestro, no final. Consultas como status e diff estão liberadas.";
		}
		if (!isHeavy(command)) return undefined;
		const { root } = member;
		const ticket: Ticket = { member, command };
		const queue = this.#heavyQueue.get(root) ?? [];
		this.#heavyQueue.set(root, queue);
		queue.push(ticket);
		this.#deps.onChange?.();
		const deadline = this.#now() + MAX_COMMAND_WAIT_MS;
		try {
			for (;;) {
				if (signal?.aborted) return undefined;
				const current = this.#heavyIn(root);
				if (!current && queue[0] === ticket) {
					this.#heavy.set(root, { ...member, command, agentId, since: this.#now() });
					return undefined;
				}
				if (this.#now() >= deadline) {
					return `"${current?.name ?? "Outro agente"}" ainda roda uma instalação ou build nesta pasta. Siga com outra parte e tente de novo depois.`;
				}
				await sleep(POLL_MS, signal);
			}
		} finally {
			queue.splice(queue.indexOf(ticket), 1);
			if (queue.length === 0) this.#heavyQueue.delete(root);
			this.#deps.onChange?.();
		}
	}

	#heavyIn(root: string): HeavyCommand | undefined {
		const current = this.#heavy.get(root);
		if (!current || !this.#isStale(current.id, current.since)) return current;
		this.#heavy.delete(root);
		return undefined;
	}

	#releaseHeavy(nodeId: string, agentId?: string): void {
		for (const [root, current] of this.#heavy) {
			if (current.id === nodeId && (agentId === undefined || current.agentId === agentId)) this.#heavy.delete(root);
		}
	}

	#ownerOf(file: string, exceptId: string): Owner | undefined {
		this.#dropClosed();
		const owner = this.#files.get(file);
		if (owner && owner.id !== exceptId) return owner;
		return this.#areas.find((area) => area.id !== exceptId && contains(area.path, file));
	}

	#waitsFor(from: string, target: string): boolean {
		const seen = new Set<string>();
		for (let current = from; !seen.has(current); ) {
			seen.add(current);
			const file = this.#waiting.get(current)?.file;
			const owner = file && this.#ownerOf(file, current);
			if (!owner) return false;
			if (owner.id === target) return true;
			current = owner.id;
		}
		return false;
	}

	#dropClosed(): void {
		this.#areas = this.#areas.filter((area) => this.#deps.isRunning(area.id));
		for (const [file, owner] of this.#files) if (this.#isStale(owner.id, owner.at)) this.#files.delete(file);
	}

	#isStale(nodeId: string, since: number): boolean {
		if (!this.#deps.isRunning(nodeId)) return true;
		return this.#now() - since > STALE_MS && !this.#deps.isWorking(nodeId);
	}

	#now(): number {
		return this.#deps.now?.() ?? Date.now();
	}
}

const contains = (folder: string, file: string): boolean =>
	file === folder || file.startsWith(folder === "/" ? "/" : `${folder}/`);

/** Fora da pasta do projeto, o caminho completo diz mais que uma sequência de "../". */
function relativeTo(root: string, file: string): string {
	const relative = path.relative(root, file);
	return relative === ".." || relative.startsWith("../") ? file : relative || ".";
}

/** Resolve links também em arquivos que ainda não existem. */
function realPath(file: string): string {
	const missing: string[] = [];
	for (let current = path.resolve(file); ; current = path.dirname(current)) {
		try {
			return path.join(fs.realpathSync(current), ...missing);
		} catch {
			if (path.dirname(current) === current) return path.resolve(file);
			missing.unshift(path.basename(current));
		}
	}
}

function editedFiles(event: Json): string[] {
	const input = rec(event.tool_input);
	if (event.tool_name === "apply_patch") {
		return [...str(input.command).matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((m) =>
			m[1]!.trim(),
		);
	}
	const file = str(input.file_path) || str(input.notebook_path);
	return file ? [file] : [];
}

/** Só o que é executado: textos entre aspas e heredocs podem citar um comando sem rodá-lo. */
const executedPart = (command: string): string =>
	command
		.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$)/g, "$3")
		.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '""');

const COMMAND_START = String.raw`(?:^|[;&|(\n{]|\b(?:then|do|else|sudo|env|time|nice|command|exec)\s)\s*(?:\w+=\S*\s+)*`;
const GIT_RE = new RegExp(
	String.raw`${COMMAND_START}(?:\S*/)?git((?:\s+-[cC]\s+\S+|\s+--?[a-z][\w-]*(?:=\S+)?)*)\s+([a-z][\w-]*)([^;&|)\n]*)`,
	"g",
);
const GIT_READ = new Set(
	"status diff log show blame grep fetch describe shortlog reflog rev-parse rev-list ls-files ls-tree ls-remote cat-file merge-base name-rev diff-tree diff-index diff-files for-each-ref show-ref check-ignore count-objects help version init clone".split(
		" ",
	),
);
/** Comandos que consultam ou alteram, conforme os argumentos. */
const GIT_READ_FORMS: Record<string, RegExp> = {
	branch: /^(\s+(-a|-r|-v|-vv|--all|--remotes|--list|--show-current|--contains\s+\S+|--merged|--no-merged|--format=\S+))*\s*$/,
	stash: /^\s+(list|show)\b/,
	worktree: /^\s+list\b/,
	remote: /^(\s+(-v|show|get-url)\b.*)?\s*$/,
	config: /^\s+(--get|--list|-l|get|list)\b/,
	tag: /^(\s+(-l|--list)\b.*)?\s*$/,
};

export function changesGit(command: string): boolean {
	for (const [, , sub = "", args = ""] of executedPart(command).matchAll(GIT_RE)) {
		if (GIT_READ.has(sub)) continue;
		if (GIT_READ_FORMS[sub]?.test(args.replace(/\s*\d?>.*$/, ""))) continue;
		return true;
	}
	return false;
}

const HEAVY_RE = new RegExp(
	`${COMMAND_START}(?:${[
		String.raw`(?:npm|pnpm|yarn|bun)(?:\s+-\S+)*\s+(?:install|i|ci|add|remove|rm|uninstall|update|upgrade|dedupe|rebuild)\b`,
		String.raw`(?:npm|pnpm|yarn|bun)(?:\s+-\S+)*\s+(?:run\s+)?(?:build|package|dist|migrate|generate)(?:[:\w-]*)`,
		String.raw`yarn\s*(?=$|[;&|\n])`,
		String.raw`(?:(?:npx|bunx|pnpm\s+(?:exec|dlx))\s+)?(?:(?:vite|next|expo|astro|nuxt|electron-builder)\s+(?:build|export)|electron-builder|prisma\s+(?:migrate|generate|db)|drizzle-kit\s+\w+|supabase\s+(?:db|migration))\b`,
		String.raw`(?:python3?\s+-m\s+)?pip3?\s+(?:install|uninstall)\b`,
		String.raw`(?:poetry|uv|composer|bundle|gem)\s+(?:add|install|sync|lock|update|remove|require)\b`,
		String.raw`(?:\./)?gradlew?\b`,
		String.raw`docker\s+(?:compose\s+)?build\b`,
		String.raw`(?:make|cmake\s+--build|ninja)\b`,
	].join("|")})`,
);

/** Instalações, builds e migrações: mexem em pastas comuns a todos e pesam na memória. */
export const isHeavy = (command: string): boolean => HEAVY_RE.test(executedPart(command));

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		const finish = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", finish);
			resolve();
		};
		const timer = setTimeout(finish, ms);
		signal?.addEventListener("abort", finish, { once: true });
	});
}
