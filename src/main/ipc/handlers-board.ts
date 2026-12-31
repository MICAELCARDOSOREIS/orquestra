/** `orquestra board`: o mural da equipe, uma Nota comum ligada ao Maestro. */

import fs from "node:fs/promises";
import { DEFAULT_NOTE_HEIGHT, DEFAULT_NOTE_WIDTH, findFreePosition } from "../../shared/canvas-math.ts";
import type { AppState, NoteNode, TerminalNode, Workspace } from "../../shared/types.ts";
import { assertInsideAllowedRoots } from "../fs-git.ts";
import { insertNote } from "./handlers-note.ts";
import { addEdgeIfMissing, ARRANGE_GAP, asRawString, findNodeAnywhere } from "./helpers.ts";
import type { IpcHandlerContext, IpcResponse } from "./types.ts";

export const BOARD_NAME = "Mural da equipe";
const MAX_BOARD_CHARS = 20_000;

interface Team {
	ws: Workspace;
	leader: TerminalNode;
	caller: TerminalNode;
}

function findTeam(state: AppState, callerNodeId: string | undefined): Team | null {
	const caller = callerNodeId ? findNodeAnywhere(state, callerNodeId)?.node : undefined;
	if (caller?.kind !== "terminal") return null;
	const leaderId = caller.leaderId ?? (caller.maestro ? caller.id : undefined);
	const found = leaderId ? findNodeAnywhere(state, leaderId) : null;
	return found?.node.kind === "terminal" ? { ws: found.workspace, leader: found.node, caller } : null;
}

function findBoard({ ws, leader }: Team): NoteNode | undefined {
	const linked = new Set(
		ws.edges.flatMap(({ fromId, toId }) => (fromId === leader.id ? [toId] : toId === leader.id ? [fromId] : [])),
	);
	return ws.nodes.find((n): n is NoteNode => n.kind === "note" && n.name === BOARD_NAME && linked.has(n.id));
}

/** Ao lado de quem coordena: a equipe ocupa o espaço abaixo. */
function createBoard({ ws, leader }: Team, content: string): NoteNode {
	const floorId = leader.floorId ?? ws.floors[0]?.id ?? ws.activeFloorId;
	const center = {
		x: leader.x + leader.width + ARRANGE_GAP * 2 + DEFAULT_NOTE_WIDTH / 2,
		y: leader.y + DEFAULT_NOTE_HEIGHT / 2,
	};
	const pos = findFreePosition(
		ws.nodes.filter((n) => (n.floorId ?? ws.floors[0]?.id) === floorId),
		DEFAULT_NOTE_WIDTH,
		DEFAULT_NOTE_HEIGHT,
		{ x: -center.x, y: -center.y, zoom: 1 },
		0,
		0,
	);
	const note = insertNote(ws, { name: BOARD_NAME, pinnedName: true, content, floorId, ...pos });
	addEdgeIfMissing(ws, leader.id, note.id);
	return note;
}

export async function handleBoard(
	ctx: IpcHandlerContext,
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const fail = (error: string): IpcResponse => ({ id, ok: false, error });
	const state = await ctx.deps.getState();
	const team = findTeam(state, callerNodeId);
	if (!team) return fail("Execute dentro do terminal do Maestro ou de um agente da equipe dele.");

	if (!subaction || subaction === "show") {
		const content = findBoard(team)?.content ?? "";
		return { id, ok: true, data: { name: BOARD_NAME, content, ...(content.trim() ? {} : { empty: true }) } };
	}
	if (subaction !== "write" && subaction !== "add") {
		return fail(`Subcomando 'board ${subaction}' desconhecido. Use show, write ou add.`);
	}
	if (subaction === "write" && team.caller.id !== team.leader.id) {
		return fail('Só o Maestro reescreve o mural. Para registrar uma mudança: orquestra board add "<texto>".');
	}
	const text = asRawString(params.content);
	if (!text?.trim()) return fail(`Informe o texto: orquestra board ${subaction === "write" ? "write -" : 'add "<texto>"'}.`);

	const linked = findBoard(team)?.linkedFilePath;
	const file = linked ? await assertInsideAllowedRoots(linked, ctx.allowedRoots(state)) : null;
	const line = `- ${team.caller.name.replace(/\s+/g, " ")}: ${text.trim().replace(/\s+/g, " ")}`;
	// Lido e gravado de uma vez: dois agentes podem escrever ao mesmo tempo.
	const saved = await ctx.commitMutation((draft): { content: string } | { error: string } => {
		const fresh = findTeam(draft, callerNodeId);
		if (!fresh) return { error: "O card do Maestro não existe mais." };
		const note = findBoard(fresh);
		if (note?.locked) return { error: "O mural está bloqueado para edição pelo usuário. Peça a ele para desbloquear a nota." };
		const previous = note?.content.trimEnd() ?? "";
		const content = subaction === "write" ? text.trimEnd() : previous ? `${previous}\n${line}` : line;
		if (content.length > MAX_BOARD_CHARS) {
			return {
				error: `O mural passaria de ${MAX_BOARD_CHARS} caracteres. ${subaction === "write" ? "Resuma o texto." : "Peça ao Maestro para resumi-lo com: orquestra board write -"}`,
			};
		}
		if (note) note.content = content;
		else createBoard(fresh, content);
		fresh.ws.updatedAt = new Date().toISOString();
		return { content };
	});
	if ("error" in saved) return fail(saved.error);
	if (file) await fs.writeFile(file, saved.content, "utf8");
	return { id, ok: true, data: { name: BOARD_NAME, chars: saved.content.length, limit: MAX_BOARD_CHARS } };
}
