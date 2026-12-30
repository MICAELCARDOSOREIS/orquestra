/**
 * Handlers IPC de portais web, portais Android e apps Linux embutidos: portal e app.
 */

import {
	DEFAULT_PORTAL_HEIGHT,
	DEFAULT_PORTAL_WIDTH,
	findFreePosition,
	getPortalChromeHeight,
	MIN_NODE_HEIGHT,
	MIN_NODE_WIDTH,
} from "../../shared/canvas-math.ts";
import type { PortalNode } from "../../shared/types.ts";
import {
	androidHome,
	androidKey,
	androidLaunch,
	androidLock,
	androidRotate,
	androidScreenshot,
	androidShutdown,
	androidSnapshot,
	androidSwipe,
	androidTap,
	androidTerminate,
	androidType,
	listAndroidDevices,
} from "../android-portal.ts";
import { focusNiriWindow, listNiriWindows } from "../niri-ipc.ts";
import {
	addEdgeIfMissing,
	ANDROID_PORTAL_VERBS,
	asBoolean,
	asNumber,
	asRawString,
	asString,
	isValidProxyUrl,
	makeId,
	nextZIndex,
	normalizePortalUrl,
	PORTAL_BRIDGE_VERBS,
	resolveFloor,
	resolveNamedColor,
	resolveNode,
	resolveWorkspace,
	SAFE_PROXY_HOST_LIST_RE,
	savePrivateCapture,
} from "./helpers.ts";
import type { IpcHandlerContext, IpcResponse } from "./types.ts";

export async function handleNiri(
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
): Promise<IpcResponse> {
	const sub = (subaction ?? "windows").toLowerCase();
	if (sub === "windows" || sub === "list") {
		const res = await listNiriWindows();
		return res.available
			? { id, ok: true, data: { windows: res.windows } }
			: { id, ok: false, error: res.error ?? "Sessão Niri indisponível." };
	}
	if (sub === "focus" || sub === "toggle-orquestra") {
		const query = sub === "toggle-orquestra" ? "orquestra" : asString(params.target);
		if (!query) {
			return { id, ok: false, error: "Informe o id, app_id ou título da janela Niri." };
		}
		const res = await focusNiriWindow(query);
		return res.ok
			? { id, ok: true, data: { window: res.window } }
			: { id, ok: false, error: res.error ?? "Falha ao focar janela no Niri." };
	}
	return {
		id,
		ok: false,
		error: `Subação 'niri ${sub}' desconhecida. Use: windows, focus ou toggle-orquestra.`,
	};
}

export async function handleLinuxApp(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	const mgr = ctx.deps.linuxAppManager;
	if (!mgr) {
		return { id, ok: false, error: "Portal de apps Linux indisponível nesta instância." };
	}
	const sub = (subaction ?? "list").toLowerCase();

	if (sub === "check") {
		return { id, ok: true, data: mgr.check() };
	}

	const state = await ctx.deps.getState();
	const workspaceRef = asString(params.workspaceId) ?? asString(params.workspace);

	if (sub === "list") {
		const ws = workspaceRef ? resolveWorkspace(state, workspaceRef, callerNodeId) : undefined;
		const activeSessions = new Map(mgr.list().map((s) => [s.nodeId, s]));
		const pools = ws ? [ws] : state.workspaces;
		const apps = pools.flatMap((w) =>
			w.nodes
				.filter((n): n is PortalNode => n.kind === "portal" && Boolean(n.linuxApp))
				.map((n) => ({
					nodeId: n.id,
					name: n.name,
					workspaceId: w.id,
					workspaceName: w.name,
					command: n.linuxApp!.command,
					status: activeSessions.get(n.id) ?? null,
				})),
		);
		return { id, ok: true, data: { apps, running: mgr.list() } };
	}

	const resolveAppPortal = (targetRef: string | undefined) => {
		if (!targetRef) return null;
		const ws = resolveWorkspace(state, workspaceRef, callerNodeId);
		const pools = ws
			? [ws, ...state.workspaces.filter((w) => w.id !== ws.id)]
			: state.workspaces;
		for (const w of pools) {
			const found = w.nodes.find(
				(n): n is PortalNode =>
					n.kind === "portal" &&
					Boolean(n.linuxApp) &&
					(n.id === targetRef || n.name.toLowerCase() === targetRef.toLowerCase()),
			);
			if (found) return { workspace: w, node: found };
		}
		return null;
	};

	if (sub === "start") {
		const rawCommand = asRawString(params.command)?.trim();
		const targetRef = asString(params.target);
		const existing = targetRef ? resolveAppPortal(targetRef) : null;
		if (!rawCommand && !existing) {
			return {
				id,
				ok: false,
				error: "Informe o comando para iniciar (ex.: `orquestra app start spotify`).",
			};
		}
		const width = Math.max(
			320,
			Math.min(3840, Math.round(asNumber(params.width) ?? existing?.node.linuxApp?.width ?? 1280)),
		);
		const height = Math.max(
			240,
			Math.min(2160, Math.round(asNumber(params.height) ?? existing?.node.linuxApp?.height ?? 720)),
		);
		let nodeId: string;
		let name: string;
		const command = rawCommand ?? existing!.node.linuxApp!.command;
		const isolatedProfile =
			asBoolean(params.isolatedProfile) ?? existing?.node.linuxApp?.isolatedProfile ?? false;
		const config = {
			command,
			width,
			height,
			...(isolatedProfile ? { isolatedProfile: true } : {}),
		};

		if (existing) {
			nodeId = existing.node.id;
			name = asString(params.name) ?? existing.node.name;
			await ctx.commitMutation((draft) => {
				const ws = draft.workspaces.find((w) => w.id === existing.workspace.id);
				const node = ws?.nodes.find((n): n is PortalNode => n.id === nodeId && n.kind === "portal");
				if (node) {
					node.name = name;
					node.unloaded = false;
					node.linuxApp = config;
				}
			});
		} else {
			const ws = resolveWorkspace(state, workspaceRef, callerNodeId);
			if (!ws) return { id, ok: false, error: "Workspace não encontrado." };
			nodeId = makeId("portal");
			name = asString(params.name) ?? command.split(/\s+/)[0] ?? "App Linux";
			const pos = findFreePosition(
				ws.nodes.filter((n) => !n.floorId || n.floorId === ws.activeFloorId),
				DEFAULT_PORTAL_WIDTH,
				DEFAULT_PORTAL_HEIGHT,
				ws.viewport,
				1280,
				720,
			);
			const maxZ = ws.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
			await ctx.commitMutation((draft) => {
				const targetWs = draft.workspaces.find((w) => w.id === ws.id);
				if (!targetWs) return;
				targetWs.nodes.push({
					id: nodeId,
					kind: "portal",
					floorId: targetWs.activeFloorId,
					name,
					url: "about:blank",
					partition: `persist:orquestra-portal-${nodeId}`,
					linuxApp: config,
					x: pos.x,
					y: pos.y,
					width: DEFAULT_PORTAL_WIDTH,
					height: DEFAULT_PORTAL_HEIGHT,
					zIndex: maxZ + 1,
					accent: "#a78bfa",
				});
			});
		}

		const result = await mgr.start(nodeId, config);
		return result.ok
			? { id, ok: true, data: { nodeId, name, session: result.session } }
			: { id, ok: false, error: result.error ?? "Falha ao iniciar app Linux." };
	}

	const targetRef = asString(params.target);
	const resolved = resolveAppPortal(targetRef);
	const nodeId = resolved?.node.id ?? targetRef;
	if (!nodeId) {
		return { id, ok: false, error: "Informe o nome ou ID do card de app Linux." };
	}

	switch (sub) {
		case "stop": {
			const stopped = await mgr.stop(nodeId);
			return { id, ok: true, data: { nodeId, stopped } };
		}
		case "maximize": {
			const ok = mgr.maximize(nodeId);
			return ok
				? { id, ok: true, data: { nodeId, maximized: true } }
				: { id, ok: false, error: "Sessão Linux não está em execução." };
		}
		case "status": {
			return { id, ok: true, data: mgr.getStatus(nodeId) };
		}
		case "screenshot": {
			const outPath = asString(params.out);
			const shot = await mgr.screenshot(nodeId, outPath);
			return shot.ok
				? { id, ok: true, data: shot }
				: { id, ok: false, error: shot.error ?? "Falha ao capturar tela." };
		}
		case "type": {
			const text = asRawString(params.text);
			if (!text) return { id, ok: false, error: "Informe o texto para digitar." };
			const res = await mgr.typeText(nodeId, text);
			return res.ok
				? { id, ok: true, data: { nodeId, typed: true } }
				: { id, ok: false, error: res.error ?? "Falha ao digitar texto." };
		}
		case "key": {
			const key = asString(params.key);
			if (!key) return { id, ok: false, error: "Informe a tecla (ex.: enter, esc, ctrl+l)." };
			const res = await mgr.sendKey(nodeId, key);
			return res.ok
				? { id, ok: true, data: { nodeId, key } }
				: { id, ok: false, error: res.error ?? "Falha ao enviar tecla." };
		}
		case "click": {
			const x = asNumber(params.x);
			const y = asNumber(params.y);
			if (x === undefined || y === undefined) {
				return { id, ok: false, error: "Informe coordenadas numéricas x e y para clicar." };
			}
			const button =
				params.button === "right" || params.button === "middle" ? params.button : "left";
			const double = asBoolean(params.double) ?? false;
			const res = await mgr.click(nodeId, x, y, { button, double });
			return res.ok
				? { id, ok: true, data: { nodeId, x, y, button, double } }
				: { id, ok: false, error: res.error ?? "Falha ao clicar no app Linux." };
		}
		case "move": {
			const x = asNumber(params.x);
			const y = asNumber(params.y);
			if (x === undefined || y === undefined) {
				return { id, ok: false, error: "Informe coordenadas numéricas x e y para mover." };
			}
			const res = await mgr.movePointer(nodeId, x, y);
			return res.ok
				? { id, ok: true, data: { nodeId, x, y } }
				: { id, ok: false, error: res.error ?? "Falha ao mover ponteiro no app Linux." };
		}
		case "drag": {
			const x1 = asNumber(params.x1);
			const y1 = asNumber(params.y1);
			const x2 = asNumber(params.x2);
			const y2 = asNumber(params.y2);
			if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) {
				return { id, ok: false, error: "Informe x1, y1, x2 e y2 numéricos para arrastar." };
			}
			const button =
				params.button === "right" || params.button === "middle" ? params.button : "left";
			const steps = asNumber(params.steps);
			const res = await mgr.drag(nodeId, x1, y1, x2, y2, { button, steps });
			return res.ok
				? { id, ok: true, data: { nodeId, x1, y1, x2, y2, button } }
				: { id, ok: false, error: res.error ?? "Falha ao arrastar no app Linux." };
		}
		case "resize": {
			const width = asNumber(params.width);
			const height = asNumber(params.height);
			if (width === undefined || height === undefined) {
				return { id, ok: false, error: "Informe largura e altura numéricas (ex.: 1280 720)." };
			}
			const res = await mgr.resize(nodeId, width, height);
			return res.ok
				? { id, ok: true, data: { nodeId, width: res.width, height: res.height, output: res.output } }
				: { id, ok: false, error: res.error ?? "Falha ao redimensionar app Linux." };
		}
		case "scroll": {
			const dy = asNumber(params.dy);
			if (dy === undefined) {
				return { id, ok: false, error: "Informe o deslocamento vertical dy (ex.: 5 ou -5)." };
			}
			const x = asNumber(params.x);
			const y = asNumber(params.y);
			const res = await mgr.scroll(nodeId, dy, { x, y });
			return res.ok
				? { id, ok: true, data: { nodeId, dy, ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}) } }
				: { id, ok: false, error: res.error ?? "Falha ao rolar no app Linux." };
		}
		case "wait": {
			const state = params.state === "stopped" ? "stopped" : "running";
			const timeoutMs = asNumber(params.timeoutMs) ?? 15_000;
			const res = await mgr.waitForState(nodeId, { state, timeoutMs });
			return res.ok
				? { id, ok: true, data: { nodeId, state, session: res.session } }
				: { id, ok: false, error: res.error ?? "Tempo esgotado aguardando o app Linux." };
		}
		default:
			return {
				id,
				ok: false,
				error: `Subação 'app ${sub}' desconhecida. Use: check, list, start, stop, status, maximize, resize, screenshot, type, key, click, move, drag, scroll ou wait.`,
			};
	}
}

export async function handlePortal(ctx: IpcHandlerContext, 
	id: string | undefined,
	subaction: string | undefined,
	params: Record<string, unknown>,
	callerNodeId?: string,
): Promise<IpcResponse> {
	if (subaction === "devices") {
		const devices = await listAndroidDevices(ctx.deps.androidOptions);
		return { id, ok: true, data: { devices } };
	}

	const state = await ctx.deps.getState();
	const ws = resolveWorkspace(state, asString(params.workspaceId), callerNodeId);
	if (!ws) return { id, ok: false, error: "Workspace não encontrado." };

	if (subaction === "create") {
		const simulatorId = asString(params.simulator) ?? asString(params.simulatorId);
		const rawUrl = asString(params.url);
		let resolvedUrl = "about:blank";
		if (rawUrl) {
			const normalized = normalizePortalUrl(rawUrl);
			if (!normalized.ok) return { id, ok: false, error: normalized.error };
			resolvedUrl = normalized.url;
		} else if (!simulatorId) {
			return { id, ok: false, error: "Parâmetro 'url' (ou '--simulator <id>') é obrigatório." };
		}

		// Senha de proxy deve vir resolvida do cliente CLI (nunca ler process.env do Electron).
		if (asString(params.proxyPasswordEnv)) {
			return {
				id,
				ok: false,
				error: "Resolva '--proxy-password-env' na CLI antes de enviar (o servidor não lê variáveis de ambiente do processo principal).",
			};
		}
		const resolvedProxySecret =
			typeof params.proxyPassword === "string" && params.proxyPassword.length > 0
				? params.proxyPassword
				: undefined;

		const rawProxy = asString(params.proxy);
		if (rawProxy && !isValidProxyUrl(rawProxy)) {
			return {
				id,
				ok: false,
				error: `Proxy inválido: '${rawProxy}'. Use http://, https:// ou socks5:// com host:porta e sem senha embutida.`,
			};
		}
		const rawProxyBypass = asString(params.proxyBypass);
		if (rawProxyBypass && !SAFE_PROXY_HOST_LIST_RE.test(rawProxyBypass)) {
			return { id, ok: false, error: "Lista '--proxy-bypass' contém caracteres inválidos." };
		}
		const rawProxyOnly = typeof params.proxyOnly === "string" ? params.proxyOnly.trim() : undefined;
		if (rawProxyOnly && !SAFE_PROXY_HOST_LIST_RE.test(rawProxyOnly)) {
			return { id, ok: false, error: "Lista '--proxy-only' contém caracteres inválidos." };
		}

		const floor = resolveFloor(ws, asString(params.floorId));
		const resolvedColor = resolveNamedColor(params.color ?? params.accent, "note");
		const accent = typeof resolvedColor === "string" ? resolvedColor : "#38bdf8";
		const portalId = makeId("portal");
		const partition = asString(params.partition) ?? `persist:orquestra-portal-${portalId}`;

		let stackName = asString(params.stackName);
		if (!stackName && params.stack === true) {
			const existingStacks = [
				...new Set(ws.nodes.filter((n) => n.kind === "portal" && n.stackName).map((n) => n.stackName!)),
			];
			if (existingStacks.length === 1) stackName = existingStacks[0];
		}

		let width = asNumber(params.width) ?? DEFAULT_PORTAL_WIDTH;
		let height = asNumber(params.height) ?? DEFAULT_PORTAL_HEIGHT;
		const sizeStr = asString(params.size);
		if (sizeStr) {
			const sizeMatch = /^(\d+)x(\d+)$/i.exec(sizeStr);
			if (!sizeMatch) {
				return { id, ok: false, error: "Formato de '--size' inválido (use WxH, ex.: 390x844)." };
			}
			const chromeHeight = getPortalChromeHeight({
				hasDeviceBar: !simulatorId,
				hasStackTabs: Boolean(stackName),
			});
			width = Math.min(4000, Math.max(MIN_NODE_WIDTH, Number(sizeMatch[1])));
			height = Math.min(4000, Math.max(MIN_NODE_HEIGHT, Number(sizeMatch[2]) + chromeHeight));
		}

		const pos = findFreePosition(ws.nodes, width, height, ws.viewport, 1280, 760);
		const proxyAllowDirect = rawProxyOnly ? false : Boolean(params.proxyAllowDirect);

		const portal: PortalNode = {
			id: portalId,
			kind: "portal",
			floorId: floor?.id ?? ws.activeFloorId,
			name: asString(params.name) ?? (simulatorId ? `Android ${simulatorId}` : new URL(resolvedUrl).hostname),
			url: resolvedUrl,
			partition,
			...(simulatorId ? { simulatorId } : {}),
			...(asString(params.userAgent) ? { userAgent: asString(params.userAgent) } : {}),
			...(rawProxy ? { proxy: rawProxy } : {}),
			...(rawProxyBypass ? { proxyBypass: rawProxyBypass } : {}),
			...(rawProxyOnly ? { proxyOnly: rawProxyOnly } : {}),
			...(proxyAllowDirect ? { proxyAllowDirect: true } : {}),
			...(stackName ? { stackName } : {}),
			x: asNumber(params.x) ?? pos.x,
			y: asNumber(params.y) ?? pos.y,
			width: Math.round(width),
			height: Math.round(height),
			zIndex: nextZIndex(ws.nodes),
			accent,
		};
		if (resolvedProxySecret && ctx.deps.setProxyAuth) {
			ctx.deps.setProxyAuth(
				partition,
				asString(params.proxyUser) ?? asString(params.proxyUsername) ?? "",
				resolvedProxySecret,
			);
		}
		ws.nodes.push(portal);
		if (callerNodeId && asBoolean(params.connectToCaller) !== false && ws.nodes.some((n) => n.id === callerNodeId)) {
			addEdgeIfMissing(ws, callerNodeId, portal.id);
		}
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return {
			id,
			ok: true,
			data: {
				node: portal,
				...(resolvedProxySecret ? { proxyAuthConfigured: true } : {}),
			},
		};
	}

	if (subaction === "close" && params.stack) {
		const stackName = asString(params.target) ?? asString(params.stackName);
		if (!stackName) return { id, ok: false, error: "Informe o nome do fichário (--stack)." };
		const removedIds = new Set(
			ws.nodes.filter((n) => n.kind === "portal" && n.stackName === stackName).map((n) => n.id),
		);
		ws.nodes = ws.nodes.filter((n) => !removedIds.has(n.id));
		ws.edges = ws.edges.filter((e) => !removedIds.has(e.fromId) && !removedIds.has(e.toId));
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { stackName, closedCount: removedIds.size } };
	}

	if ((subaction === "unload" || subaction === "load") && params.stack) {
		const stackName = asString(params.target) ?? asString(params.stackName);
		if (!stackName) return { id, ok: false, error: "Informe o nome do fichário (--stack)." };
		const matched = ws.nodes.filter(
			(n): n is PortalNode => n.kind === "portal" && n.stackName === stackName,
		);
		if (matched.length === 0) {
			return { id, ok: false, error: `Fichário de portais '${stackName}' não encontrado.` };
		}
		for (const p of matched) {
			p.unloaded = subaction === "unload";
		}
		ws.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return {
			id,
			ok: true,
			data: {
				stackName,
				affectedCount: matched.length,
				unloaded: subaction === "unload",
			},
		};
	}

	const targetRef = asString(params.target);
	if (!targetRef) return { id, ok: false, error: "Parâmetro 'target' do portal é obrigatório." };
	const resolved = resolveNode(state, ws, targetRef, "portal");
	if (!resolved || resolved.node.kind !== "portal") {
		return { id, ok: false, error: `Portal '${targetRef}' não encontrado.` };
	}
	const portal = resolved.node;

	if (subaction === "navigate") {
		const rawUrl = asString(params.url);
		if (!rawUrl) return { id, ok: false, error: "Parâmetro 'url' é obrigatório." };
		const normalized = normalizePortalUrl(rawUrl);
		if (!normalized.ok) return { id, ok: false, error: normalized.error };
		portal.url = normalized.url;
		portal.unloaded = false;
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: portal } };
	}

	if (subaction === "duplicate") {
		const partition = portal.partition ?? `persist:orquestra-portal-${portal.id}`;
		portal.partition = partition;
		let dupStack = asString(params.stackName) ?? portal.stackName;
		if (params.stack === true && !asString(params.stackName)) {
			const existingStacks = [
				...new Set(
					resolved.workspace.nodes
						.filter((n) => n.kind === "portal" && n.stackName)
						.map((n) => n.stackName!),
				),
			];
			if (existingStacks.length === 1) dupStack = existingStacks[0];
		}
		const copy: PortalNode = {
			...portal,
			id: makeId("portal"),
			name: asString(params.name) ?? `${portal.name} (cópia)`,
			...(dupStack ? { stackName: dupStack } : {}),
			x: portal.x + 40,
			y: portal.y + 40,
			zIndex: nextZIndex(resolved.workspace.nodes),
			partition,
		};
		resolved.workspace.nodes.push(copy);
		if (
			callerNodeId &&
			asBoolean(params.connectToCaller) !== false &&
			resolved.workspace.nodes.some((n) => n.id === callerNodeId)
		) {
			addEdgeIfMissing(resolved.workspace, callerNodeId, copy.id);
		}
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: copy } };
	}

	if (subaction === "unload") {
		portal.unloaded = true;
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: portal } };
	}

	if (subaction === "load") {
		portal.unloaded = false;
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: portal } };
	}

	if (subaction === "stack") {
		const stackName = asString(params.stackName);
		if (!stackName) return { id, ok: false, error: "Parâmetro 'stackName' é obrigatório." };
		portal.stackName = stackName;
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: portal } };
	}

	if (subaction === "unstack") {
		portal.stackName = undefined;
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { node: portal } };
	}

	if (subaction === "edit") {
		const rawUrl = asString(params.url);
		if (rawUrl) {
			const normalized = normalizePortalUrl(rawUrl);
			if (!normalized.ok) return { id, ok: false, error: normalized.error };
			portal.url = normalized.url;
		}
		if (asString(params.proxyPasswordEnv)) {
			return {
				id,
				ok: false,
				error: "Resolva '--proxy-password-env' na CLI antes de enviar (o servidor não lê variáveis de ambiente do processo principal).",
			};
		}
		const resolvedProxySecret =
			typeof params.proxyPassword === "string" && params.proxyPassword.length > 0
				? params.proxyPassword
				: undefined;

		const partition = portal.partition ?? `persist:orquestra-portal-${portal.id}`;
		if (params.noProxy) {
			portal.proxy = undefined;
			portal.proxyBypass = undefined;
			portal.proxyOnly = undefined;
			portal.proxyAllowDirect = undefined;
			ctx.deps.clearProxyAuth?.(partition);
		} else {
			if (params.proxy !== undefined) {
				const nextProxy = asString(params.proxy);
				if (nextProxy && !isValidProxyUrl(nextProxy)) {
					return {
						id,
						ok: false,
						error: `Proxy inválido: '${nextProxy}'. Use http://, https:// ou socks5:// com host:porta e sem senha embutida.`,
					};
				}
				portal.proxy = nextProxy;
				if (!nextProxy) ctx.deps.clearProxyAuth?.(partition);
			}
			if (params.proxyOnly !== undefined) {
				const nextOnly = typeof params.proxyOnly === "string" ? params.proxyOnly.trim() : "";
				if (nextOnly && !SAFE_PROXY_HOST_LIST_RE.test(nextOnly)) {
					return { id, ok: false, error: "Lista '--proxy-only' contém caracteres inválidos." };
				}
				portal.proxyOnly = nextOnly || undefined;
				if (nextOnly) portal.proxyAllowDirect = false;
			}
			if (params.proxyBypass !== undefined) {
				const nextBypass = typeof params.proxyBypass === "string" ? params.proxyBypass.trim() : "";
				if (nextBypass && !SAFE_PROXY_HOST_LIST_RE.test(nextBypass)) {
					return { id, ok: false, error: "Lista '--proxy-bypass' contém caracteres inválidos." };
				}
				portal.proxyBypass = nextBypass || undefined;
			}
			if (params.noProxyAllowDirect) {
				portal.proxyAllowDirect = undefined;
			} else if (params.proxyAllowDirect !== undefined) {
				portal.proxyAllowDirect = Boolean(params.proxyAllowDirect) || undefined;
			}
		}

		if (params.noProxyPassword) {
			ctx.deps.clearProxyAuth?.(partition);
		} else if (resolvedProxySecret && ctx.deps.setProxyAuth) {
			portal.partition = partition;
			ctx.deps.setProxyAuth(partition, asString(params.proxyUser) ?? "", resolvedProxySecret);
		}

		if (params.userAgent !== undefined) portal.userAgent = asString(params.userAgent);
		if (params.simulator !== undefined || params.simulatorId !== undefined) {
			portal.simulatorId = asString(params.simulator) ?? asString(params.simulatorId);
		}
		if (params.name !== undefined && asString(params.name)) portal.name = asString(params.name)!;
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return {
			id,
			ok: true,
			data: {
				node: portal,
				...(resolvedProxySecret ? { proxyAuthConfigured: true } : {}),
			},
		};
	}

	if (subaction === "close") {
		const partition = portal.partition ?? `persist:orquestra-portal-${portal.id}`;
		resolved.workspace.nodes = resolved.workspace.nodes.filter((n) => n.id !== portal.id);
		resolved.workspace.edges = resolved.workspace.edges.filter(
			(e) => e.fromId !== portal.id && e.toId !== portal.id,
		);
		const stillUsesPartition = resolved.workspace.nodes.some(
			(n) => n.kind === "portal" && (n.partition ?? `persist:orquestra-portal-${n.id}`) === partition,
		);
		if (!stillUsesPartition) {
			ctx.deps.clearProxyAuth?.(partition);
		}
		resolved.workspace.updatedAt = new Date().toISOString();
		await ctx.deps.saveState(state);
		return { id, ok: true, data: { closedId: portal.id, name: portal.name } };
	}

	// `portal info` nunca acorda portais descarregados e também suporta portais Android.
	if (subaction === "info") {
		const stackCount = portal.stackName
			? resolved.workspace.nodes.filter(
					(n) => n.kind === "portal" && n.stackName === portal.stackName,
				).length
			: 0;
		const chromeHeight = getPortalChromeHeight({
			hasDeviceBar: !portal.simulatorId,
			hasStackTabs: stackCount > 1,
		});
		const baseInfo: Record<string, unknown> = {
			id: portal.id,
			name: portal.name,
			url: portal.url,
			unloaded: Boolean(portal.unloaded),
			state: portal.unloaded ? "unloaded" : "loaded",
			width: portal.width,
			height: portal.height,
			viewportWidth: Math.max(0, Math.round(portal.width)),
			viewportHeight: Math.max(0, Math.round(portal.height - chromeHeight)),
			partition: portal.partition ?? `persist:orquestra-portal-${portal.id}`,
			...(portal.userAgent ? { userAgent: portal.userAgent } : {}),
			...(portal.proxy ? { proxy: portal.proxy } : {}),
			...(portal.proxyBypass ? { proxyBypass: portal.proxyBypass } : {}),
			...(portal.proxyOnly ? { proxyOnly: portal.proxyOnly } : {}),
			...(portal.proxyAllowDirect ? { proxyAllowDirect: true } : {}),
			...(portal.simulatorId ? { simulatorId: portal.simulatorId, kind: "android" } : { kind: "web" }),
		};
		if (!portal.unloaded && !portal.simulatorId && ctx.deps.executePortalCommand) {
			const live = await ctx.deps.executePortalCommand(portal.id, "info", params).catch(() => null);
			if (live?.ok && live.data && typeof live.data === "object") {
				return { id, ok: true, data: { ...baseInfo, ...(live.data as Record<string, unknown>) } };
			}
		}
		return { id, ok: true, data: baseInfo };
	}

	const checkArgsList = Array.isArray(params.args) ? params.args : [];
	const isCheckScreenshot =
		subaction === "check" && checkArgsList.length === 0 && !asString(params.selector);
	const effectiveSubaction = isCheckScreenshot ? "screenshot" : subaction;
	const shouldSaveCapture = Boolean(params.saveCapture) || isCheckScreenshot;

	if (effectiveSubaction && portal.simulatorId && ANDROID_PORTAL_VERBS.has(effectiveSubaction)) {
		const dev = portal.simulatorId;
		const argsList = Array.isArray(params.args) ? params.args.map(String) : [];
		const opts = ctx.deps.androidOptions;
		const parseAndroidPoint = async (
			rawX: unknown,
			rawY: unknown,
			token?: string,
		): Promise<{ x: number; y: number } | null> => {
			if (typeof rawX === "number" && Number.isFinite(rawX) && typeof rawY === "number" && Number.isFinite(rawY)) {
				return { x: rawX, y: rawY };
			}
			if (token && token.includes(",")) {
				const [cx, cy] = token.split(",").map((v) => Number(v.trim()));
				if (Number.isFinite(cx) && Number.isFinite(cy)) return { x: cx!, y: cy! };
			}
			if (token && /^@e\d+$/i.test(token)) {
				const snap = await androidSnapshot(dev, opts);
				const el = snap.elements.find((e) => e.ref.toLowerCase() === token.toLowerCase());
				if (el) return { x: el.x, y: el.y };
			}
			return null;
		};

		switch (effectiveSubaction) {
			case "snapshot":
			case "a11y": {
				const snap = await androidSnapshot(dev, opts);
				return { id, ok: true, data: { deviceId: dev, elements: snap.elements } };
			}
			case "tap": {
				let pt = await parseAndroidPoint(asNumber(params.x), asNumber(params.y), argsList[0]);
				if (!pt) {
					const x = Number(argsList[0]);
					const y = Number(argsList[1]);
					if (Number.isFinite(x) && Number.isFinite(y)) pt = { x, y };
				}
				if (!pt) {
					return { id, ok: false, error: "Informe coordenadas x,y (ou x y / @ref) válidas para tap." };
				}
				await androidTap(dev, pt.x, pt.y, opts);
				return { id, ok: true, data: { deviceId: dev, x: pt.x, y: pt.y } };
			}
			case "swipe": {
				let p1 = await parseAndroidPoint(asNumber(params.x1), asNumber(params.y1), argsList[0]);
				let p2 = p1 ? await parseAndroidPoint(asNumber(params.x2), asNumber(params.y2), argsList[1]) : null;
				let ms = asNumber(params.ms);
				if (p1 && p2) {
					ms ??= argsList[2] ? Number(argsList[2]) : 250;
				} else {
					const x1 = asNumber(params.x1) ?? Number(argsList[0]);
					const y1 = asNumber(params.y1) ?? Number(argsList[1]);
					const x2 = asNumber(params.x2) ?? Number(argsList[2]);
					const y2 = asNumber(params.y2) ?? Number(argsList[3]);
					ms ??= argsList[4] ? Number(argsList[4]) : 250;
					if ([x1, y1, x2, y2].every((n) => Number.isFinite(n))) {
						p1 = { x: x1, y: y1 };
						p2 = { x: x2, y: y2 };
					}
				}
				if (!p1 || !p2) {
					return { id, ok: false, error: "Informe x1,y1 x2,y2 (ou @ref1 @ref2 / x1 y1 x2 y2) válidos para swipe." };
				}
				await androidSwipe(dev, p1.x, p1.y, p2.x, p2.y, Number.isFinite(ms) ? ms : 250, opts);
				return { id, ok: true, data: { deviceId: dev, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, ms: Number.isFinite(ms) ? ms : 250 } };
			}
			case "button": {
				const key = asString(params.key) ?? argsList[0] ?? "back";
				await androidKey(dev, key, opts);
				return { id, ok: true, data: { deviceId: dev, key } };
			}
			case "home":
				await androidHome(dev, opts);
				return { id, ok: true, data: { deviceId: dev, action: "home" } };
			case "lock":
				await androidLock(dev, opts);
				return { id, ok: true, data: { deviceId: dev, action: "lock" } };
			case "type": {
				const text = asRawString(params.text) ?? asRawString(params.value) ?? argsList.join(" ");
				await androidType(dev, text, opts);
				return { id, ok: true, data: { deviceId: dev, typed: text.length } };
			}
			case "launch": {
				const pkg = asString(params.packageName) ?? argsList[0];
				if (!pkg) return { id, ok: false, error: "Informe o nome do pacote Android." };
				await androidLaunch(dev, pkg, opts);
				return { id, ok: true, data: { deviceId: dev, packageName: pkg } };
			}
			case "terminate": {
				const pkg = asString(params.packageName) ?? argsList[0];
				if (!pkg) return { id, ok: false, error: "Informe o nome do pacote Android." };
				await androidTerminate(dev, pkg, opts);
				return { id, ok: true, data: { deviceId: dev, packageName: pkg } };
			}
			case "rotate": {
				const orientation = asString(params.orientation) ?? argsList[0];
				const rotInfo = await androidRotate(dev, orientation, opts);
				return { id, ok: true, data: { deviceId: dev, ...(orientation ? { orientation } : {}), ...rotInfo } };
			}
			case "screenshot": {
				const imageBase64 = await androidScreenshot(dev, opts);
				const saved = shouldSaveCapture
					? await savePrivateCapture(imageBase64, "android")
					: undefined;
				return {
					id,
					ok: true,
					data: {
						deviceId: dev,
						format: "png",
						base64: imageBase64,
						...(saved ? { path: saved.path, savedBytes: saved.savedBytes } : {}),
					},
				};
			}
			case "shutdown":
				await androidShutdown(dev, opts);
				return { id, ok: true, data: { deviceId: dev, action: "shutdown" } };
		}
	}

	if (effectiveSubaction && PORTAL_BRIDGE_VERBS.has(effectiveSubaction)) {
		if (!ctx.deps.executePortalCommand) {
			return { id, ok: false, error: "Ponte de comandos do portal indisponível." };
		}
		const bridgeRes = await ctx.deps.executePortalCommand(portal.id, effectiveSubaction, params);
		let savedCapture: { path: string; savedBytes: number } | undefined;
		if (
			bridgeRes.ok &&
			shouldSaveCapture &&
			effectiveSubaction === "screenshot" &&
			bridgeRes.data &&
			typeof bridgeRes.data === "object"
		) {
			const rec = bridgeRes.data as Record<string, unknown>;
			const rawImg =
				typeof rec.dataUrl === "string"
					? rec.dataUrl
					: typeof rec.base64 === "string"
						? rec.base64
						: undefined;
			if (rawImg) {
				savedCapture = await savePrivateCapture(rawImg, "portal");
			}
		}
		const finalData =
			savedCapture && bridgeRes.data && typeof bridgeRes.data === "object"
				? { ...(bridgeRes.data as Record<string, unknown>), path: savedCapture.path, savedBytes: savedCapture.savedBytes }
				: bridgeRes.data;
		return {
			id,
			ok: bridgeRes.ok,
			...(finalData !== undefined ? { data: finalData } : {}),
			...(bridgeRes.error ? { error: bridgeRes.error } : {}),
		};
	}

	return { id, ok: false, error: `Subação de portal inválida: '${subaction ?? ""}'.` };
}
