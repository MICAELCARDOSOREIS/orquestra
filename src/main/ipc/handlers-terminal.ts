/**
 * Handlers IPC de comunicação e inspeção de terminais: debug, list, ask, check, say, recall e notify.
 */

import { AGENT_KINDS, isAgentState } from "../../shared/agent-activity.ts";
import fs from "node:fs/promises";
import path from "node:path";
import type {
	AppState,
	CanvasNode,
	ChatMessage,
	ChatQuestionOption,
	TerminalNode,
	Workspace,
} from "../../shared/types.ts";
import { assertInsideAllowedRoots } from "../fs-git.ts";
import {
	asNumber,
	asRawString,
	asString,
	asStringArray,
	buildTransitiveNoteTree,
	decodeRawEscapes,
	makeId,
	MAX_NOTIFY_CHARS,
	MAX_SAY_FILE_BYTES,
	normalizeThread,
	parseLocalDateBoundary,
	resolveNode,
	resolveWorkspace,
	VALID_THREADS_LIST,
} from "./helpers.ts";
import type { IpcHandlerContext, IpcResponse, PendingAskEntry } from "./types.ts";

export async function handleDebug(ctx: IpcHandlerContext, id: string | undefined, callerNodeId?: string): Promise<IpcResponse> {
	const state = await ctx.deps.getState();
	const activePtys = ctx.deps.ptyManager?.listActive() ?? {};
	return {
		id,
		ok: true,
		data: {
			status: "ok",
			socketPath: ctx.deps.socketPath,
			callerNodeId: callerNodeId ?? null,
			pid: process.pid,
			activeWorkspaceId: state.activeWorkspaceId,
			workspacesCount: state.workspaces.length,
			activePtysCount: Object.keys(activePtys).length,
			revision: state.revision ?? 0,
			env: {
				ORQUESTRA_SOCKET: process.env.ORQUESTRA_SOCKET ?? ctx.deps.socketPath,
				ORQUESTRA_NODE_ID: callerNodeId ?? process.env.ORQUESTRA_NODE_ID ?? null,
			},
		},
	};
}

export async function handleList(ctx: IpcHandlerContext, 
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	const floorFilter = asString(params.floorId);
	const activePtys = ctx.deps.ptyManager?.listActive() ?? {};

	const connectedIds = new Set<string>();
	if (callerNodeId) {
		for (const edge of ws.edges) {
			if (edge.fromId === callerNodeId) connectedIds.add(edge.toId);
			if (edge.toId === callerNodeId) connectedIds.add(edge.fromId);
		}
		// Membros da mesma band se enxergam automaticamente
		for (const band of ws.bands) {
			if (band.memberIds.includes(callerNodeId)) {
				for (const memberId of band.memberIds) {
					if (memberId !== callerNodeId) connectedIds.add(memberId);
				}
			}
		}
	}

	const visibleNodes = floorFilter
		? ws.nodes.filter((n) => n.floorId === floorFilter)
		: ws.nodes;

	const summarize = (node: CanvasNode) => ({
		id: node.id,
		name: node.name,
		kind: node.kind,
		floorId: node.floorId,
		connected: connectedIds.has(node.id),
		...(node.stackName ? { stackName: node.stackName } : {}),
		...(node.kind === "terminal"
			? {
					preset: node.preset,
					active: Boolean(activePtys[node.id]),
					busy: ctx.deps.ptyManager?.isBusy(node.id) ?? false,
					maestro: Boolean(node.maestro),
					...(node.roleId ? { roleId: node.roleId } : {}),
					...(node.account ? { account: node.account } : {}),
				}
			: {}),
		...(node.kind === "note"
			? {
					locked: node.locked,
					pinnedName: Boolean(node.pinnedName),
					...(node.linkedFilePath ? { linkedFilePath: node.linkedFilePath } : {}),
				}
			: {}),
		...(node.kind === "portal" ? { url: node.url, unloaded: Boolean(node.unloaded) } : {}),
	});

	const youNode = callerNodeId ? ws.nodes.find((n) => n.id === callerNodeId) : undefined;
	const connected = visibleNodes.filter((n) => connectedIds.has(n.id)).map(summarize);
	const noteTree = callerNodeId ? buildTransitiveNoteTree(ws, connectedIds) : [];

	return {
		id,
		ok: true,
		data: {
			workspaceId: ws.id,
			workspaceName: ws.name,
			activeFloorId: ws.activeFloorId,
			...(youNode ? { you: summarize(youNode) } : {}),
			connected,
			noteTree,
			bands: ws.bands,
			nodes: visibleNodes.map(summarize),
			edges: ws.edges,
		},
	};
}

function pendingAskKey(callerId: string, targetId: string): string {
	return `${callerId}=>${targetId}`;
}

function resolvePendingAskBack(ctx: IpcHandlerContext, callerId: string, targetId: string, reply: string): boolean {
	// Se `targetId` (quem chamou o ask original) está esperando por `callerId` (quem agora responde de volta):
	const key = pendingAskKey(targetId, callerId);
	const list = ctx.pendingAsks.get(key);
	if (!list || list.length === 0) return false;
	const entry = list.shift()!;
	if (list.length === 0) ctx.pendingAsks.delete(key);
	entry.abort.abort();
	entry.resolve(reply);
	return true;
}

async function askSingleTarget(ctx: IpcHandlerContext, 
	state: AppState,
	ws: Workspace,
	targetRef: string,
	prompt: string,
	opts: { raw: boolean; noWait: boolean; timeoutMs?: number; idleMs?: number; callerNodeId?: string },
): Promise<{ ok: boolean; targetId?: string; targetName?: string; workspaceName?: string; sent?: boolean; output?: string; timedOut?: boolean; askBack?: boolean; resolvedPendingAsk?: boolean; error?: string }> {
	const resolved = resolveNode(state, ws, targetRef, "terminal");
	if (!resolved || resolved.node.kind !== "terminal") {
		return { ok: false, error: `Terminal '${targetRef}' não encontrado.` };
	}

	const target = resolved.node;
	const targetWs = resolved.workspace;

	// Ask-back pattern: se o alvo estava esperando resposta deste caller, resolve imediatamente o ask pendente.
	if (!opts.raw && opts.callerNodeId && opts.callerNodeId !== target.id) {
		if (resolvePendingAskBack(ctx, opts.callerNodeId, target.id, prompt)) {
			return {
				ok: true,
				targetId: target.id,
				targetName: target.name,
				workspaceName: targetWs.name,
				sent: true,
				resolvedPendingAsk: true,
				output: "",
				timedOut: false,
			};
		}
	}

	const pty = ctx.deps.ptyManager;
	if (!pty) {
		return { ok: false, error: "Gerenciador de PTY indisponível." };
	}

	const isActive = pty.isRunning
		? pty.isRunning(target.id)
		: Boolean(pty.listActive()[target.id]);
	if (!isActive) {
		if (ctx.deps.ensurePtyStarted) {
			const started = await ctx.deps.ensurePtyStarted(target.id);
			if (!started && !pty.listActive()[target.id]) {
				return { ok: false, error: `Falha ao despertar terminal '${target.name}'.` };
			}
			// Aguarda breve prontidão do shell/agente recém-acordado antes de injetar o prompt.
			const bootDeadline = Date.now() + 450;
			while (Date.now() < bootDeadline && pty.getReplay(target.id).length === 0) {
				await new Promise((r) => setTimeout(r, 50));
			}
		} else {
			const floor = targetWs.floors.find((f) => f.id === target.floorId);
			const startRes = pty.start({
				nodeId: target.id,
				workspaceId: targetWs.id,
				cwd: target.cwd || floor?.dirPath || targetWs.rootDir,
				command: target.command,
				cols: 120,
				rows: 36,
			});
			if (!startRes.ok) {
				return { ok: false, error: startRes.error ?? "Falha ao iniciar terminal alvo." };
			}
		}
	}

	const offset = pty.getOffset ? pty.getOffset(target.id) : pty.getReplay(target.id).length;
	const payload = opts.raw ? decodeRawEscapes(prompt) : `${prompt}\r`;
	pty.write(target.id, payload);

	if (opts.noWait) {
		return {
			ok: true,
			targetId: target.id,
			targetName: target.name,
			workspaceName: targetWs.name,
			sent: true,
			output: pty.getReplay(target.id),
			timedOut: false,
		};
	}

	if (pty.waitForResponse) {
		const abort = new AbortController();
		let askBackReply: string | undefined;
		let pendingEntry: PendingAskEntry | undefined;
		let pendingKey: string | undefined;

		const askBackPromise =
			opts.callerNodeId && opts.callerNodeId !== target.id
				? new Promise<string>((resolve) => {
						pendingKey = pendingAskKey(opts.callerNodeId!, target.id);
						pendingEntry = {
							callerId: opts.callerNodeId!,
							targetId: target.id,
							abort,
							resolve: (reply) => {
								askBackReply = reply;
								resolve(reply);
							},
						};
						const bucket = ctx.pendingAsks.get(pendingKey) ?? [];
						bucket.push(pendingEntry);
						ctx.pendingAsks.set(pendingKey, bucket);
					})
				: null;

		try {
			const waitPromise = pty.waitForResponse(target.id, offset, {
				timeoutMs: opts.timeoutMs ?? 60_000,
				idleMs: opts.idleMs ?? 1_200,
				...(opts.raw ? {} : { echoPrompt: prompt }),
				signal: abort.signal,
			});

			if (askBackPromise) {
				const winner = await Promise.race([
					waitPromise.then((res) => ({ kind: "pty" as const, res })),
					askBackPromise.then((reply) => ({ kind: "askBack" as const, reply })),
				]);
				if (winner.kind === "askBack" || askBackReply !== undefined) {
					return {
						ok: true,
						targetId: target.id,
						targetName: target.name,
						workspaceName: targetWs.name,
						sent: true,
						output: askBackReply ?? (winner.kind === "askBack" ? winner.reply : ""),
						timedOut: false,
						askBack: true,
					};
				}
				return {
					ok: true,
					targetId: target.id,
					targetName: target.name,
					workspaceName: targetWs.name,
					sent: true,
					output: winner.res.output,
					timedOut: winner.res.timedOut,
				};
			}

			const res = await waitPromise;
			return {
				ok: true,
				targetId: target.id,
				targetName: target.name,
				workspaceName: targetWs.name,
				sent: true,
				output: res.output,
				timedOut: res.timedOut,
			};
		} finally {
			abort.abort();
			if (pendingKey && pendingEntry) {
				const bucket = ctx.pendingAsks.get(pendingKey);
				if (bucket) {
					const remaining = bucket.filter((e) => e !== pendingEntry);
					if (remaining.length > 0) ctx.pendingAsks.set(pendingKey, remaining);
					else ctx.pendingAsks.delete(pendingKey);
				}
			}
		}
	}

	return {
		ok: true,
		targetId: target.id,
		targetName: target.name,
		workspaceName: targetWs.name,
		sent: true,
		output: pty.getReplay(target.id),
		timedOut: false,
	};
}

export async function handleAsk(ctx: IpcHandlerContext, 
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	const raw = Boolean(params.raw);
	const noWait = Boolean(params.noWait);
	const timeoutMs = asNumber(params.timeoutMs);
	const idleMs = asNumber(params.idleMs);

	const rawBatch = params.batch;
	if (rawBatch !== undefined) {
		let items: Array<{ target: string; prompt: string }> = [];
		if (Array.isArray(rawBatch)) {
			items = rawBatch
				.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
				.map((item) => ({
					target: asString(item.target) ?? "",
					prompt: asRawString(item.prompt) ?? "",
				}))
				.filter((item) => item.target.length > 0);
		} else if (rawBatch && typeof rawBatch === "object") {
			items = Object.entries(rawBatch as Record<string, unknown>)
				.map(([target, value]) => ({
					target: target.trim(),
					prompt: typeof value === "string" ? value : "",
				}))
				.filter((item) => item.target.length > 0);
		}
		if (items.length === 0) {
			return { id, ok: false, error: "Parâmetro 'batch' vazio ou inválido." };
		}
		const results = await Promise.all(
			items.map((item) =>
				askSingleTarget(ctx, state, ws, item.target, item.prompt, {
					raw,
					noWait,
					timeoutMs,
					idleMs,
					callerNodeId,
				}),
			),
		);
		const allOk = results.every((r) => r.ok);
		return { id, ok: allOk, data: { batch: true, results } };
	}

	const targetRef = asString(params.target);
	const prompt = asRawString(params.prompt);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };
	if (prompt === undefined) return { id, ok: false, error: "Parâmetro 'prompt' é obrigatório." };

	const result = await askSingleTarget(ctx, state, ws, targetRef, prompt, {
		raw,
		noWait,
		timeoutMs,
		idleMs,
		callerNodeId,
	});
	if (!result.ok) return { id, ok: false, error: result.error };
	return { id, ok: true, data: result };
}

export async function handleCheck(ctx: IpcHandlerContext, 
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const targetRef = asString(params.target);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' é obrigatório." };

	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	const resolved = resolveNode(state, ws, targetRef, "terminal");
	if (!resolved) {
		return { id, ok: false, error: `Terminal '${targetRef}' não encontrado.` };
	}

	const pty = ctx.deps.ptyManager;
	const active = Boolean(pty?.listActive()[resolved.node.id]);
	const busy = pty?.isBusy(resolved.node.id) ?? false;
	const replay = pty?.getReplay(resolved.node.id) ?? "";
	const maxLines = Math.max(1, Math.floor(asNumber(params.lines) ?? 80));
	const lines = replay.split(/\r?\n/);
	const output = lines.slice(-maxLines).join("\n");

	return {
		id,
		ok: true,
		data: {
			targetId: resolved.node.id,
			targetName: resolved.node.name,
			active,
			busy,
			output,
		},
	};
}

export async function handleSay(ctx: IpcHandlerContext, 
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	const targetRef = asString(params.target) ?? callerNodeId;
	if (!targetRef) {
		return { id, ok: false, error: "Terminal chamador ou 'target' não informado." };
	}
	const resolved = resolveNode(state, ws, targetRef, "terminal");
	if (!resolved || resolved.node.kind !== "terminal") {
		return { id, ok: false, error: `Terminal '${targetRef}' não encontrado.` };
	}
	const node = resolved.node;
	const allowedRoots = ctx.allowedRoots(state);

	const isProgress = Boolean(params.progress);
	const filePath = asString(params.file);
	const rawAttachments = asStringArray(params.attachments);
	const questionPrompt = asString(params.question);

	if (questionPrompt && (isProgress || filePath || rawAttachments.length > 0)) {
		return {
			id,
			ok: false,
			error: "Parâmetro '--question' não pode ser combinado com '--progress', '--file' ou '--attach'.",
		};
	}
	if (isProgress && rawAttachments.length > 0) {
		return {
			id,
			ok: false,
			error: "Parâmetro '--attach' não pode ser combinado com '--progress'.",
		};
	}

	let text = asRawString(params.message) ?? asRawString(params.text) ?? "";
	if (filePath) {
		const safeFile = await assertInsideAllowedRoots(filePath, allowedRoots);
		const stat = await fs.stat(safeFile);
		if (!stat.isFile()) {
			return { id, ok: false, error: `Arquivo '--file' inválido: '${filePath}'.` };
		}
		if (stat.size > MAX_SAY_FILE_BYTES) {
			return {
				id,
				ok: false,
				error: `Arquivo '--file' excede o limite de 256 KB (${stat.size} bytes).`,
			};
		}
		text = await fs.readFile(safeFile, "utf8");
	}

	const attachments: string[] = [];
	for (const att of rawAttachments) {
		const safeAtt = await assertInsideAllowedRoots(att, allowedRoots);
		const stat = await fs.stat(safeAtt).catch(() => null);
		if (!stat || !stat.isFile()) {
			return { id, ok: false, error: `Anexo não encontrado ou não é arquivo regular: '${att}'.` };
		}
		attachments.push(safeAtt);
	}

	if (!text && !questionPrompt && attachments.length === 0) {
		return { id, ok: false, error: "Informe mensagem, --file, --attach ou --question." };
	}

	const thread = normalizeThread(params.thread, node.activeThread ?? "blue");
	let question: ChatMessage["question"];
	if (questionPrompt) {
		const rawOptions = Array.isArray(params.options) ? params.options : [];
		const options: ChatQuestionOption[] = rawOptions
			.filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
			.map((o) => ({
				label: asString(o.label) ?? "",
				...(asString(o.detail) ? { detail: asString(o.detail) } : {}),
				...(o.recommended ? { recommended: true } : {}),
			}))
			.filter((o) => o.label.length > 0);
		if (options.length < 2) {
			return {
				id,
				ok: false,
				error: "Parâmetro '--question' exige pelo menos 2 opções (--option).",
			};
		}
		question = { prompt: questionPrompt, options };
	}

	const message: ChatMessage = {
		id: makeId("msg"),
		role: "agent",
		thread,
		text: text || questionPrompt || "",
		createdAt: new Date().toISOString(),
		...(isProgress ? { progress: true } : {}),
		...(attachments.length > 0 ? { attachments } : {}),
		...(question ? { question } : {}),
	};

	const targetNodeId = node.id;
	const targetWsId = resolved.workspace.id;
	await ctx.commitMutation((fresh) => {
		const freshWs = fresh.workspaces.find((w) => w.id === targetWsId);
		const freshNode = freshWs?.nodes.find(
			(n): n is TerminalNode => n.id === targetNodeId && n.kind === "terminal",
		);
		if (!freshWs || !freshNode) return;
		freshNode.threads ??= {};
		const list = freshNode.threads[thread] ?? [];
		list.push(message);
		freshNode.threads[thread] = list;
		freshNode.activeThread = thread;
		freshWs.updatedAt = new Date().toISOString();
	});
	return { id, ok: true, data: { nodeId: targetNodeId, thread, message } };
}

export async function handleRecall(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	const targetRef = asString(params.target) ?? callerNodeId;
	if (!targetRef) {
		return { id, ok: false, error: "Terminal chamador ou 'target' não informado." };
	}
	const resolved = resolveNode(state, ws, targetRef, "terminal");
	if (!resolved || resolved.node.kind !== "terminal") {
		return { id, ok: false, error: `Terminal '${targetRef}' não encontrado.` };
	}
	const node = resolved.node;
	const threads = node.threads ?? {};

	if (subaction === "list") {
		// Sempre lista as 7 threads do Maestri Chat marcando as vazias.
		const summary = VALID_THREADS_LIST.map((color) => {
			const msgs = threads[color] ?? [];
			return {
				thread: color,
				count: msgs.length,
				empty: msgs.length === 0,
				lastAt: msgs.length > 0 ? msgs[msgs.length - 1]!.createdAt : null,
			};
		});
		return {
			id,
			ok: true,
			data: { nodeId: node.id, activeThread: node.activeThread ?? "blue", threads: summary },
		};
	}

	if (subaction === "attachment") {
		const attRef = asString(params.attachment);
		if (!attRef) {
			return { id, ok: false, error: "Parâmetro 'attachment' é obrigatório." };
		}
		const lower = attRef.toLowerCase();
		const allMsgs = Object.values(threads).flatMap((list) => list ?? []);
		for (const msg of allMsgs) {
			for (const att of msg.attachments ?? []) {
				if (
					att === attRef ||
					path.basename(att).toLowerCase() === lower ||
					att.toLowerCase().includes(lower)
				) {
					return {
						id,
						ok: true,
						data: {
							nodeId: node.id,
							messageId: msg.id,
							thread: msg.thread,
							createdAt: msg.createdAt,
							attachment: att,
						},
					};
				}
			}
		}
		return { id, ok: false, error: `Anexo '${attRef}' não encontrado no histórico.` };
	}

	let messages: ChatMessage[];
	if (params.all) {
		messages = Object.values(threads)
			.flatMap((list) => list ?? [])
			.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
	} else {
		const thread = normalizeThread(params.thread, node.activeThread ?? "blue");
		messages = [...(threads[thread] ?? [])];
	}

	// Por padrão omite atualizações provisórias (--progress), conforme Maestri recall.
	if (!params.includeProgress) {
		messages = messages.filter((m) => !m.progress);
	}

	const fromRaw = asString(params.from);
	if (fromRaw) {
		const fromMs = parseLocalDateBoundary(fromRaw, false);
		if (Number.isNaN(fromMs)) return { id, ok: false, error: `Data '--from' inválida: '${fromRaw}'.` };
		messages = messages.filter((m) => Date.parse(m.createdAt) >= fromMs);
	}
	const toRaw = asString(params.to);
	if (toRaw) {
		const toMs = parseLocalDateBoundary(toRaw, true);
		if (Number.isNaN(toMs)) return { id, ok: false, error: `Data '--to' inválida: '${toRaw}'.` };
		messages = messages.filter((m) => Date.parse(m.createdAt) <= toMs);
	}

	const sliceLastTurns = (list: ChatMessage[], turnsCount: number): ChatMessage[] => {
		if (list.length === 0) return [];
		const turns: ChatMessage[][] = [];
		for (const msg of list) {
			if (msg.role === "user" || turns.length === 0) {
				turns.push([msg]);
			} else if (turns[turns.length - 1]![0]!.role !== "user") {
				turns.push([msg]);
			} else {
				turns[turns.length - 1]!.push(msg);
			}
		}
		return turns.slice(-turnsCount).flat();
	};

	const lastRaw = params.last;
	const turnsRaw = asNumber(params.turns);
	if (turnsRaw !== undefined && (turnsRaw < 1 || turnsRaw > 500)) {
		return { id, ok: false, error: "Parâmetro '--turns' deve estar entre 1 e 500." };
	}

	const nowMs = Date.now();
	if (typeof lastRaw === "string") {
		const token = lastRaw.trim().toLowerCase();
		if (token === "day") {
			messages = messages.filter((m) => Date.parse(m.createdAt) >= nowMs - 86_400_000);
		} else if (token === "week") {
			messages = messages.filter((m) => Date.parse(m.createdAt) >= nowMs - 7 * 86_400_000);
		} else if (token === "month") {
			messages = messages.filter((m) => Date.parse(m.createdAt) >= nowMs - 30 * 86_400_000);
		} else {
			const parsed = Number(token);
			if (Number.isFinite(parsed) && parsed > 0) {
				messages = messages.slice(-Math.floor(parsed));
			}
		}
	} else if (asNumber(lastRaw) !== undefined && asNumber(lastRaw)! > 0) {
		messages = messages.slice(-Math.floor(asNumber(lastRaw)!));
	} else if (turnsRaw !== undefined) {
		messages = sliceLastTurns(messages, Math.floor(turnsRaw));
	} else if (!params.all && !fromRaw && !toRaw) {
		// Padrão Maestri: últimos 10 turnos quando nenhum filtro de janela é informado.
		messages = sliceLastTurns(messages, 10);
	}

	return {
		id,
		ok: true,
		data: {
			nodeId: node.id,
			thread: params.all ? "all" : normalizeThread(params.thread, node.activeThread ?? "blue"),
			total: messages.length,
			messages,
		},
	};
}

export async function handleNotify(ctx: IpcHandlerContext, 
	id: string | undefined,
	params: Record<string, unknown>,
): Promise<IpcResponse> {
	const body = asString(params.message) ?? asString(params.body);
	if (!body) return { id, ok: false, error: "Parâmetro 'message' é obrigatório." };
	if (body.length > MAX_NOTIFY_CHARS) {
		return {
			id,
			ok: false,
			error: `Mensagem de notificação excede o limite de ${MAX_NOTIFY_CHARS} caracteres.`,
		};
	}
	const title = asString(params.title) ?? "Orquestra";
	await ctx.deps.notify?.(title, body);
	return { id, ok: true, data: { title, body } };
}

/** Um agente informa o próprio estado; vale só para o terminal que fez a chamada. */
export function handleStatus(
	ctx: IpcHandlerContext,
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId: string | undefined,
): IpcResponse {
	if (!callerNodeId) {
		return { id, ok: false, error: "Execute dentro de um terminal do Orquestra (ORQUESTRA_NODE_ID)." };
	}
	if (!isAgentState(params.state)) {
		return { id, ok: false, error: "Estado inválido. Use working, waiting, done ou idle." };
	}
	if (!ctx.deps.ptyManager?.setAgentSignal?.(callerNodeId, params.state)) {
		return { id, ok: false, error: `Terminal '${callerNodeId}' não está em execução.` };
	}
	ctx.deps.onAgentSignal?.(callerNodeId);
	return { id, ok: true, data: { state: params.state } };
}

/** Aviso de um hook do agente deste terminal. */
export async function handleHook(
	ctx: IpcHandlerContext,
	id: string | undefined,
	params: Record<string, unknown>,
	callerNodeId: string | undefined,
	signal?: AbortSignal,
): Promise<IpcResponse> {
	const agent = AGENT_KINDS.find((kind) => kind === params.agent);
	const { event } = params;
	if (!callerNodeId || !agent || !event || typeof event !== "object" || Array.isArray(event)) {
		return { id, ok: false, error: "Aviso de agente inválido." };
	}
	const output = await ctx.deps.onAgentHook?.(
		callerNodeId,
		agent,
		event as Record<string, unknown>,
		signal,
	);
	return { id, ok: true, data: { output: output ?? null } };
}
