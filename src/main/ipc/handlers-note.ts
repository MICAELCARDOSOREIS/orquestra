/**
 * Handler IPC de notas adesivas e notas vinculadas a arquivos: note.
 */

import fs from "node:fs/promises";
import path from "node:path";
import {
	DEFAULT_NOTE_HEIGHT,
	DEFAULT_NOTE_WIDTH,
	findFreePosition,
} from "../../shared/canvas-math.ts";
import type { CanvasEdge, NoteNode, Workspace } from "../../shared/types.ts";
import { assertInsideAllowedRoots } from "../fs-git.ts";
import {
	addEdgeIfMissing,
	asBoolean,
	asNumber,
	asRawString,
	asString,
	deriveNoteTitle,
	makeId,
	nextZIndex,
	NOTE_EXT_RE,
	resolveFloor,
	resolveNamedColor,
	resolveNode,
	resolveWorkspace,
} from "./helpers.ts";
import type { IpcHandlerContext, IpcResponse } from "./types.ts";

/** Acrescenta uma Nota de tamanho padrão ao workspace. */
export function insertNote(
	ws: Workspace,
	fields: Pick<NoteNode, "name" | "content" | "floorId" | "x" | "y"> & Partial<NoteNode>,
): NoteNode {
	const note: NoteNode = {
		id: makeId("note"),
		kind: "note",
		locked: false,
		width: DEFAULT_NOTE_WIDTH,
		height: DEFAULT_NOTE_HEIGHT,
		zIndex: nextZIndex(ws.nodes),
		accent: "#fff9c4",
		...fields,
	};
	ws.nodes.push(note);
	return note;
}

export async function handleNote(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	if (subaction === "create") {
		const content = asRawString(params.content) ?? "";
		const explicitName = asString(params.name);
		const fallbackName = `Nota ${ws.nodes.filter((n) => n.kind === "note").length + 1}`;
		const name = explicitName ?? deriveNoteTitle(content, fallbackName);
		const pinnedName = Boolean(explicitName) || Boolean(params.pinnedName);
		const resolvedColor = resolveNamedColor(params.color ?? params.accent, "note");
		const accent = typeof resolvedColor === "string" ? resolvedColor : "#fff9c4";
		const floor = resolveFloor(ws, asString(params.floorId));
		const pos = findFreePosition(ws.nodes, DEFAULT_NOTE_WIDTH, DEFAULT_NOTE_HEIGHT, ws.viewport, 1280, 760);

		let safeLinkedPath: string | undefined;
		const rawLinkedPath = asString(params.linkedFilePath);
		if (rawLinkedPath) {
			if (!NOTE_EXT_RE.test(rawLinkedPath)) {
				return { id, ok: false, error: "Notas vinculadas aceitam apenas extensões .md, .txt ou .markdown." };
			}
			safeLinkedPath = await assertInsideAllowedRoots(rawLinkedPath, ctx.allowedRoots(state));
		}

		let stackName = asString(params.stackName);
		if (!stackName && params.stack === true) {
			const existingStacks = [
				...new Set(ws.nodes.filter((n) => n.kind === "note" && n.stackName).map((n) => n.stackName!)),
			];
			if (existingStacks.length === 1) {
				stackName = existingStacks[0];
			} else {
				return { id, ok: false, error: "Informe o nome do fichário em --stack." };
			}
		}

		const note = insertNote(ws, {
			floorId: floor?.id ?? ws.activeFloorId,
			stackName,
			name,
			pinnedName,
			content,
			locked: Boolean(params.locked),
			linkedFilePath: safeLinkedPath,
			x: asNumber(params.x) ?? pos.x,
			y: asNumber(params.y) ?? pos.y,
			accent,
		});

		let edge: CanvasEdge | undefined;
		if (callerNodeId && asBoolean(params.connectToCaller) !== false && ws.nodes.some((n) => n.id === callerNodeId)) {
			edge = addEdgeIfMissing(ws, callerNodeId, note.id);
		}
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: note, ...(edge ? { edge } : {}) } };
	}

	if (subaction === "import") {
		const filePath = asString(params.file);
		if (!filePath) return { id, ok: false, error: "Parâmetro 'file' é obrigatório." };
		const resolvedPath = await assertInsideAllowedRoots(filePath, ctx.allowedRoots(state));
		if (!NOTE_EXT_RE.test(resolvedPath)) {
			return {
				id,
				ok: false,
				error: "note import aceita apenas arquivos de texto/Markdown (.md, .txt ou .markdown).",
			};
		}
		const content = await fs.readFile(resolvedPath, "utf8");
		const isCopy = Boolean(params.copy);
		const name = asString(params.name) ?? path.basename(resolvedPath);
		const floor = resolveFloor(ws, asString(params.floorId));
		const targetWsId = ws.id;
		const targetFloorId = floor?.id ?? ws.activeFloorId;

		const note = await ctx.commitMutation((fresh) => {
			const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
			if (!freshWs) return null;
			const pos = findFreePosition(
				freshWs.nodes,
				DEFAULT_NOTE_WIDTH,
				DEFAULT_NOTE_HEIGHT,
				freshWs.viewport,
				1280,
				760,
			);
			const createdNote = insertNote(freshWs, {
				floorId: targetFloorId,
				name,
				pinnedName: true,
				content,
				...(isCopy ? {} : { linkedFilePath: resolvedPath }),
				...pos,
			});
			if (
				callerNodeId &&
				asBoolean(params.connectToCaller) !== false &&
				freshWs.nodes.some((n) => n.id === callerNodeId)
			) {
				addEdgeIfMissing(freshWs, callerNodeId, createdNote.id);
			}
			freshWs.updatedAt = new Date().toISOString();
			return structuredClone(createdNote);
		});
		if (!note) return { id, ok: false, error: "Workspace não encontrado." };
		return { id, ok: true, data: { node: note, linked: !isCopy } };
	}

	if (subaction === "delete" && params.stack) {
		const stackName = asString(params.target) ?? asString(params.stackName);
		if (!stackName) return { id, ok: false, error: "Informe o nome do fichário (--stack)." };
		const removedIds = new Set(
			ws.nodes.filter((n) => n.kind === "note" && n.stackName === stackName).map((n) => n.id),
		);
		ws.nodes = ws.nodes.filter((n) => !removedIds.has(n.id));
		ws.edges = ws.edges.filter((e) => !removedIds.has(e.fromId) && !removedIds.has(e.toId));
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { stackName, deletedCount: removedIds.size } };
	}

	const targetRef = asString(params.target);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' da nota é obrigatório." };
	const resolved = resolveNode(state, ws, targetRef, "note");
	if (!resolved || resolved.node.kind !== "note") {
		return { id, ok: false, error: `Nota '${targetRef}' não encontrada.` };
	}
	const note = resolved.node;

	if (subaction === "stack") {
		const stackName = asString(params.stackName);
		if (!stackName) return { id, ok: false, error: "Parâmetro 'stackName' é obrigatório." };
		note.stackName = stackName;
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: note } };
	}

	if (subaction === "unstack") {
		note.stackName = undefined;
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: note } };
	}

	if (subaction === "read") {
		const lines = note.content.split(/\r?\n/);
		const startLine = asNumber(params.startLine);
		const lineCount = asNumber(params.lineCount);
		let content = note.content;
		if (startLine !== undefined) {
			const startIdx = Math.max(0, Math.floor(startLine) - 1);
			const endIdx = lineCount !== undefined ? startIdx + Math.max(0, Math.floor(lineCount)) : undefined;
			content = lines.slice(startIdx, endIdx).join("\n");
		}
		return {
			id,
			ok: true,
			data: {
				id: note.id,
				name: note.name,
				content,
				locked: note.locked,
				pinnedName: Boolean(note.pinnedName),
				...(note.linkedFilePath ? { linkedFilePath: note.linkedFilePath } : {}),
				totalLines: lines.length,
			},
		};
	}

	if (subaction === "write") {
		if (note.locked) return { id, ok: false, error: `Nota '${note.name}' está bloqueada para edição.` };
		const content = asRawString(params.content);
		if (content === undefined) return { id, ok: false, error: "Parâmetro 'content' é obrigatório." };
		note.content = content;
		if (!note.pinnedName) {
			note.name = deriveNoteTitle(content, note.name);
		}
		if (note.linkedFilePath) {
			const safeLinked = await assertInsideAllowedRoots(note.linkedFilePath, ctx.allowedRoots(state));
			await fs.writeFile(safeLinked, content, "utf8");
		}
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: note } };
	}

	if (subaction === "edit") {
		if (note.locked) return { id, ok: false, error: `Nota '${note.name}' está bloqueada para edição.` };
		const oldText = asRawString(params.oldText) ?? asRawString(params.old);
		const newText = asRawString(params.newText) ?? asRawString(params.new);
		if (!oldText || newText === undefined) {
			return { id, ok: false, error: "Parâmetros 'oldText' e 'newText' são obrigatórios." };
		}
		if (!note.content.includes(oldText)) {
			return { id, ok: false, error: "Trecho antigo não encontrado na nota." };
		}
		note.content = asBoolean(params.replaceAll)
			? note.content.replaceAll(oldText, newText)
			: note.content.replace(oldText, newText);
		if (!note.pinnedName) {
			note.name = deriveNoteTitle(note.content, note.name);
		}
		if (note.linkedFilePath) {
			const safeLinked = await assertInsideAllowedRoots(note.linkedFilePath, ctx.allowedRoots(state));
			await fs.writeFile(safeLinked, note.content, "utf8");
		}
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: note } };
	}

	if (subaction === "delete") {
		resolved.workspace.nodes = resolved.workspace.nodes.filter((n) => n.id !== note.id);
		resolved.workspace.edges = resolved.workspace.edges.filter(
			(e) => e.fromId !== note.id && e.toId !== note.id,
		);
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { deletedId: note.id, name: note.name } };
	}

	return { id, ok: false, error: `Subação de nota inválida: '${subaction ?? ""}'.` };
}
