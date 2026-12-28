import { ArrowLeft, ArrowRight, Copy, Globe, Layers, Power, PowerOff, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MIN_NODE_HEIGHT, MIN_NODE_WIDTH } from "../../../shared/canvas-math.ts";
import type { PortalCommandRequest, PortalNode } from "../../../shared/types.ts";

interface ElectronWebview extends HTMLElement {
	src: string;
	partition?: string;
	useragent?: string;
	getURL(): string;
	getTitle(): string;
	goBack(): void;
	goForward(): void;
	reload(): void;
	executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
	capturePage?(): Promise<{ toDataURL(): string }>;
	setUserAgent?(ua: string): void;
}

const UA_PRESETS: Record<string, string> = {
	ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
	android:
		"Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36",
	chrome:
		"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
	firefox:
		"Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0",
	edge: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.0.0",
	desktop:
		"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
};

interface PortalCardProps {
	node: PortalNode;
	zoom: number;
	selected: boolean;
	connecting: boolean;
	renameSignal?: number;
	stackPeers?: readonly PortalNode[];
	onSelectStackPeer?: (nodeId: string) => void;
	onUnstack?: () => void;
	onDuplicate?: () => void;
	onSelect: () => void;
	onUpdate: (patch: Partial<PortalNode>) => void;
}

function normalizeUrl(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "https://example.com";
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(trimmed)) return `http://${trimmed}`;
	return `https://${trimmed}`;
}

export function PortalCard({
	node,
	zoom,
	selected,
	connecting,
	renameSignal = 0,
	stackPeers,
	onSelectStackPeer,
	onUnstack,
	onDuplicate,
	onSelect,
	onUpdate,
}: PortalCardProps) {
	const webviewRef = useRef<ElectronWebview | null>(null);
	const logsRef = useRef<string[]>([]);
	const loggingRef = useRef(false);
	const [urlDraft, setUrlDraft] = useState(node.url);
	const [dragging, setDragging] = useState(false);
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);
	const unloaded = Boolean(node.unloaded);
	const partition = node.partition || `persist:orquestra-portal-${node.id}`;
	const [androidFrame, setAndroidFrame] = useState<string | null>(null);
	const [androidBusy, setAndroidBusy] = useState(false);

	const refreshAndroidScreen = async () => {
		if (!node.simulatorId) return;
		setAndroidBusy(true);
		try {
			const res = await window.orquestra.androidScreenshot(node.simulatorId);
			if (res.ok && res.dataUrl) setAndroidFrame(res.dataUrl);
		} finally {
			setAndroidBusy(false);
		}
	};

	useEffect(() => {
		if (node.simulatorId && !unloaded) {
			void refreshAndroidScreen();
		}
	}, [node.simulatorId, unloaded]);
	const nodeRef = useRef(node);
	const onUpdateRef = useRef(onUpdate);
	const unloadedRef = useRef(unloaded);
	const partitionRef = useRef(partition);
	nodeRef.current = node;
	onUpdateRef.current = onUpdate;
	unloadedRef.current = unloaded;
	partitionRef.current = partition;

	useEffect(() => {
		setUrlDraft(node.url);
	}, [node.url]);

	useEffect(() => {
		if (renameSignal > 0) {
			setTitleDraft(node.name);
			setEditingTitle(true);
		}
	}, [renameSignal, node.name]);

	// Sincroniza URL real e console logs do <webview> sem recriar listeners a cada render
	useEffect(() => {
		const wv = webviewRef.current;
		if (!wv || unloaded) return;

		const handleNavigate = (ev: Event & { url?: string }) => {
			if (ev.url && ev.url !== nodeRef.current.url) {
				setUrlDraft(ev.url);
				onUpdateRef.current({ url: ev.url });
			}
		};
		const handleConsole = (ev: Event & { level?: number; message?: string }) => {
			if (!loggingRef.current) return;
			const entry = `[lvl:${ev.level ?? 0}] ${ev.message ?? ""}`;
			logsRef.current.push(entry);
			if (logsRef.current.length > 200) logsRef.current.shift();
		};

		wv.addEventListener("did-navigate", handleNavigate as EventListener);
		wv.addEventListener("did-navigate-in-page", handleNavigate as EventListener);
		wv.addEventListener("console-message", handleConsole as EventListener);
		return () => {
			wv.removeEventListener("did-navigate", handleNavigate as EventListener);
			wv.removeEventListener("did-navigate-in-page", handleNavigate as EventListener);
			wv.removeEventListener("console-message", handleConsole as EventListener);
		};
	}, [node.id, unloaded]);

	// Motor de automação de portal disparado pelo CLI via main IPC (contrato unificado)
	useEffect(() => {
		return window.orquestra.onPortalCommand(async (req: PortalCommandRequest) => {
			if (req.nodeId !== nodeRef.current.id) return;
			const reply = (ok: boolean, data?: unknown, error?: string) => {
				window.orquestra.sendPortalCommandResult({
					requestId: req.requestId,
					ok,
					...(data !== undefined ? { data } : {}),
					...(error ? { error } : {}),
				});
			};

			const rawArgs = Array.isArray(req.args.args) ? req.args.args : [];
			const resolveSelector = (): string => {
				if (typeof req.args.selector === "string" && req.args.selector.trim()) {
					return req.args.selector.trim();
				}
				if (typeof rawArgs[0] === "string" && rawArgs[0].trim()) {
					return rawArgs[0].trim();
				}
				if (
					typeof req.args.target === "string" &&
					req.args.target.trim() &&
					req.args.target !== nodeRef.current.name &&
					req.args.target !== nodeRef.current.id
				) {
					return req.args.target.trim();
				}
				return "";
			};

			if (req.verb === "resize") {
				const w = Number(req.args.width ?? rawArgs[0]);
				const h = Number(req.args.height ?? rawArgs[1]);
				if (Number.isFinite(w) && Number.isFinite(h)) {
					onUpdateRef.current({
						width: Math.max(320, Math.round(w)),
						height: Math.max(240, Math.round(h)),
					});
					reply(true, { width: Math.round(w), height: Math.round(h) });
					return;
				}
				reply(false, undefined, "Largura/altura inválidas.");
				return;
			}

			if (req.verb === "ua") {
				const rawPreset = req.args.preset ?? req.args.userAgent ?? rawArgs[0] ?? "desktop";
				const preset = String(rawPreset).toLowerCase();
				const ua = UA_PRESETS[preset] ?? String(rawPreset);
				onUpdateRef.current({ userAgent: ua });
				webviewRef.current?.setUserAgent?.(ua);
				reply(true, { userAgent: ua });
				return;
			}

			if (req.verb === "logs-start") {
				logsRef.current = [];
				loggingRef.current = true;
				reply(true, { capturing: true });
				return;
			}

			if (req.verb === "logs") {
				reply(true, { logs: [...logsRef.current] });
				return;
			}

			const wv = webviewRef.current;
			if (!wv || unloadedRef.current) {
				reply(false, undefined, "Portal está descarregado ou ainda não montou o <webview>.");
				return;
			}

			try {
				switch (req.verb) {
					case "back":
						wv.goBack();
						reply(true, { url: wv.getURL() });
						return;
					case "forward":
						wv.goForward();
						reply(true, { url: wv.getURL() });
						return;
					case "reload":
						wv.reload();
						reply(true, { url: wv.getURL() });
						return;
					case "info":
						reply(true, {
							id: nodeRef.current.id,
							name: nodeRef.current.name,
							url: wv.getURL() || nodeRef.current.url,
							title: wv.getTitle?.() ?? "",
							width: nodeRef.current.width,
							height: nodeRef.current.height,
							partition: partitionRef.current,
						});
						return;
					case "screenshot": {
						if (typeof wv.capturePage === "function") {
							const img = await wv.capturePage();
							reply(true, { dataUrl: img.toDataURL() });
							return;
						}
						reply(false, undefined, "capturePage indisponível neste webview.");
						return;
					}
					case "snapshot": {
						const maxNodes = Number(req.args.limit ?? rawArgs[0] ?? 120);
						const data = await wv.executeJavaScript(`(() => {
							const els = Array.from(document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],h1,h2,h3,label'));
							window.__orquestraRefs = {};
							const out = [];
							let idx = 1;
							for (const el of els) {
								if (out.length >= ${Math.min(300, Math.max(10, Number.isFinite(maxNodes) ? maxNodes : 120))}) break;
								const rect = el.getBoundingClientRect();
								if (rect.width === 0 && rect.height === 0) continue;
								const ref = '@e' + (idx++);
								window.__orquestraRefs[ref] = el;
								const tag = el.tagName.toLowerCase();
								const role = el.getAttribute('role') || tag;
								const text = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.value || '').trim().slice(0, 90);
								out.push({ ref, role, tag, text });
							}
							return { title: document.title, url: location.href, elements: out };
						})()`);
						reply(true, data);
						return;
					}
					case "click":
					case "hover":
					case "focus":
					case "clear":
					case "check":
					case "uncheck":
					case "scrollintoview": {
						const resolvedSel = resolveSelector();
						const target = JSON.stringify(resolvedSel);
						const verb = req.verb;
						const ok = await wv.executeJavaScript(`(() => {
							const sel = ${target};
							if (!sel) return false;
							const el = (sel.startsWith('@e') && window.__orquestraRefs && window.__orquestraRefs[sel]) || document.querySelector(sel);
							if (!el) return false;
							if ('${verb}' === 'scrollintoview') { el.scrollIntoView({ behavior: 'instant', block: 'center' }); return true; }
							if ('${verb}' === 'focus') { el.focus(); return true; }
							if ('${verb}' === 'hover') { el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); return true; }
							if ('${verb}' === 'clear') { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); return true; }
							if ('${verb}' === 'check' || '${verb}' === 'uncheck') { el.checked = '${verb}' === 'check'; el.dispatchEvent(new Event('change', { bubbles: true })); return true; }
							el.click();
							return true;
						})()`, true);
						reply(Boolean(ok), { target: resolvedSel }, ok ? undefined : "Elemento não encontrado.");
						return;
					}
					case "fill":
					case "type":
					case "select": {
						const resolvedSel = resolveSelector();
						const resolvedVal = String(req.args.value ?? rawArgs[1] ?? "");
						const target = JSON.stringify(resolvedSel);
						const value = JSON.stringify(resolvedVal);
						const verb = req.verb;
						const ok = await wv.executeJavaScript(`(() => {
							const sel = ${target};
							if (!sel) return false;
							const el = (sel.startsWith('@e') && window.__orquestraRefs && window.__orquestraRefs[sel]) || document.querySelector(sel);
							if (!el) return false;
							el.focus();
							el.value = '${verb}' === 'type' ? (el.value || '') + ${value} : ${value};
							el.dispatchEvent(new Event('input', { bubbles: true }));
							el.dispatchEvent(new Event('change', { bubbles: true }));
							return true;
						})()`, true);
						reply(Boolean(ok), { target: resolvedSel }, ok ? undefined : "Elemento não encontrado.");
						return;
					}
					case "key": {
						const rawKey = String(req.args.key ?? rawArgs[0] ?? "Enter");
						const parts = rawKey.split("+").map((p) => p.trim()).filter(Boolean);
						const mods = {
							ctrlKey: parts.some((p) => /^(ctrl|control)$/i.test(p)),
							shiftKey: parts.some((p) => /^shift$/i.test(p)),
							altKey: parts.some((p) => /^alt$/i.test(p)),
							metaKey: parts.some((p) => /^(meta|cmd|super)$/i.test(p)),
						};
						const mainKey = parts.filter((p) => !/^(ctrl|control|shift|alt|meta|cmd|super)$/i.test(p)).pop() ?? rawKey;
						const initJson = JSON.stringify({ key: mainKey, bubbles: true, cancelable: true, ...mods });
						await wv.executeJavaScript(`(() => {
							const el = document.activeElement || document.body;
							const init = ${initJson};
							if (init.ctrlKey && init.key.toLowerCase() === 'a') {
								if (el && typeof el.select === 'function') el.select();
								else document.execCommand('selectAll');
							}
							el.dispatchEvent(new KeyboardEvent('keydown', init));
							el.dispatchEvent(new KeyboardEvent('keyup', init));
						})()`, true);
						reply(true, { key: rawKey });
						return;
					}
					case "scroll": {
						const dir = String(rawArgs[0] ?? "").toLowerCase();
						const amount = Number(rawArgs[1] ?? rawArgs[0]);
						const dx =
							req.args.dx !== undefined
								? Number(req.args.dx)
								: dir === "right"
									? Number.isFinite(Number(rawArgs[1])) ? Number(rawArgs[1]) : 300
									: dir === "left"
										? -(Number.isFinite(Number(rawArgs[1])) ? Number(rawArgs[1]) : 300)
										: 0;
						const dy =
							req.args.dy !== undefined
								? Number(req.args.dy)
								: dir === "up"
									? -(Number.isFinite(Number(rawArgs[1])) ? Number(rawArgs[1]) : 400)
									: dir === "down"
										? Number.isFinite(Number(rawArgs[1])) ? Number(rawArgs[1]) : 400
										: dir === "left" || dir === "right"
											? 0
											: Number.isFinite(amount)
												? amount
												: 400;
						await wv.executeJavaScript(`window.scrollBy(${dx}, ${dy})`);
						reply(true, { dx, dy });
						return;
					}
					case "text": {
						const sel = resolveSelector();
						const target = sel ? JSON.stringify(sel) : "null";
						const text = await wv.executeJavaScript(`(() => {
							const sel = ${target};
							const el = !sel ? document.body : ((sel.startsWith('@e') && window.__orquestraRefs && window.__orquestraRefs[sel]) || document.querySelector(sel));
							return el ? (el.innerText || '').slice(0, 64000) : null;
						})()`);
						reply(text !== null, { text }, text === null ? "Elemento não encontrado." : undefined);
						return;
					}
					case "html": {
						const sel = resolveSelector();
						const target = sel ? JSON.stringify(sel) : "null";
						const html = await wv.executeJavaScript(`(() => {
							const sel = ${target};
							const el = !sel ? document.documentElement : ((sel.startsWith('@e') && window.__orquestraRefs && window.__orquestraRefs[sel]) || document.querySelector(sel));
							return el ? (el.outerHTML || '').slice(0, 64000) : null;
						})()`);
						reply(html !== null, { html }, html === null ? "Elemento não encontrado." : undefined);
						return;
					}
					case "evaluate": {
						const expr = String(req.args.expression ?? req.args.script ?? rawArgs.join(" ") ?? "");
						const result = await wv.executeJavaScript(`(() => (${expr}))()`, true);
						reply(true, { result });
						return;
					}
					case "wait": {
						const rawMs = Number(req.args.ms ?? rawArgs[0] ?? 1000);
						const ms = Math.min(15_000, Math.max(50, Number.isFinite(rawMs) ? rawMs : 1000));
						await new Promise((r) => setTimeout(r, ms));
						reply(true, { waitedMs: ms });
						return;
					}
					case "selectall": {
						await wv.executeJavaScript(`(() => {
							const el = document.activeElement;
							if (el && typeof el.select === 'function') { el.select(); return true; }
							return document.execCommand('selectAll');
						})()`, true);
						reply(true, { selectedAll: true });
						return;
					}
					case "drag": {
						const fromSel = JSON.stringify(resolveSelector());
						const toSel = JSON.stringify(String(req.args.to ?? rawArgs[1] ?? ""));
						const ok = await wv.executeJavaScript(`(() => {
							const getEl = (s) => (s.startsWith('@e') && window.__orquestraRefs && window.__orquestraRefs[s]) || document.querySelector(s);
							const from = getEl(${fromSel});
							const to = getEl(${toSel});
							if (!from || !to) return false;
							const fr = from.getBoundingClientRect();
							const tr = to.getBoundingClientRect();
							from.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: fr.left + fr.width / 2, clientY: fr.top + fr.height / 2 }));
							from.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: tr.left + tr.width / 2, clientY: tr.top + tr.height / 2 }));
							to.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: tr.left + tr.width / 2, clientY: tr.top + tr.height / 2 }));
							return true;
						})()`, true);
						reply(Boolean(ok), { from: resolveSelector(), to: req.args.to ?? rawArgs[1] }, ok ? undefined : "Origem ou destino não encontrado.");
						return;
					}
					case "upload": {
						const target = JSON.stringify(resolveSelector());
						const filePath = String(req.args.value ?? req.args.file ?? rawArgs[1] ?? "");
						if (!filePath) {
							reply(false, undefined, "Caminho do arquivo não informado.");
							return;
						}
						const ok = await wv.executeJavaScript(`(() => {
							const sel = ${target};
							const el = (sel.startsWith('@e') && window.__orquestraRefs && window.__orquestraRefs[sel]) || document.querySelector(sel);
							if (!el || el.tagName.toLowerCase() !== 'input') return false;
							el.setAttribute('data-orquestra-upload', ${JSON.stringify(filePath)});
							el.dispatchEvent(new Event('change', { bubbles: true }));
							return true;
						})()`, true);
						reply(Boolean(ok), { target: resolveSelector(), file: filePath }, ok ? undefined : "Input de arquivo não encontrado.");
						return;
					}
					default:
						reply(false, undefined, `Verbo de portal não suportado: ${req.verb}`);
				}
			} catch (err) {
				reply(false, undefined, err instanceof Error ? err.message : String(err));
			}
		});
	}, [node.id]);

	const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0 || editingTitle) return;
		if ((e.target as HTMLElement).closest("button, input")) return;
		e.stopPropagation();
		onSelect();
		if (connecting) return;

		setDragging(true);
		const startX = e.clientX;
		const startY = e.clientY;
		const originX = node.x;
		const originY = node.y;

		const onMove = (ev: PointerEvent) => {
			onUpdate({
				x: Math.round(originX + (ev.clientX - startX) / zoom),
				y: Math.round(originY + (ev.clientY - startY) / zoom),
			});
		};
		const onUp = () => {
			setDragging(false);
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		onSelect();
		setDragging(true);
		const startX = e.clientX;
		const startY = e.clientY;
		const originW = node.width;
		const originH = node.height;

		const onMove = (ev: PointerEvent) => {
			onUpdate({
				width: Math.max(MIN_NODE_WIDTH + 100, Math.round(originW + (ev.clientX - startX) / zoom)),
				height: Math.max(MIN_NODE_HEIGHT + 80, Math.round(originH + (ev.clientY - startY) / zoom)),
			});
		};
		const onUp = () => {
			setDragging(false);
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	return (
		<section
			className={`canvas-card portal-card ${selected ? "selected" : ""} ${connecting ? "connect-target" : ""}`}
			aria-label={`Portal ${node.name}`}
			style={{
				left: node.x,
				top: node.y,
				width: node.width,
				height: node.height,
				zIndex: node.zIndex,
			}}
			onPointerDown={(e) => {
				e.stopPropagation();
				onSelect();
			}}
		>
			{stackPeers && stackPeers.length > 1 && (
				<div className="fichario-tabs" onPointerDown={(e) => e.stopPropagation()}>
					<Layers size={11} style={{ opacity: 0.7, flexShrink: 0 }} />
					<span className="fichario-name">{node.stackName}</span>
					<div className="fichario-tab-list">
						{stackPeers.map((peer) => (
							<button
								key={peer.id}
								type="button"
								className={`fichario-tab ${peer.id === node.id ? "active" : ""}`}
								onClick={() => onSelectStackPeer?.(peer.id)}
							>
								{peer.name}
							</button>
						))}
					</div>
					{onUnstack && (
						<button
							type="button"
							className="card-mini-btn"
							title="Retirar este portal do fichário"
							onClick={onUnstack}
						>
							×
						</button>
					)}
				</div>
			)}

			<div
				className="card-header portal-header"
				onPointerDown={handleHeaderPointerDown}
				onDoubleClick={() => {
					setTitleDraft(node.name);
					setEditingTitle(true);
				}}
			>
				<div className="portal-nav">
					<Globe size={13} style={{ color: node.accent, flexShrink: 0 }} />
					{editingTitle && (
						<input
							type="text"
							className="inline-title-input"
							style={{ width: 120 }}
							value={titleDraft}
							autoFocus
							onChange={(e) => setTitleDraft(e.target.value)}
							onBlur={() => {
								if (titleDraft.trim()) onUpdate({ name: titleDraft.trim() });
								setEditingTitle(false);
							}}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									if (titleDraft.trim()) onUpdate({ name: titleDraft.trim() });
									setEditingTitle(false);
								} else if (e.key === "Escape") {
									setEditingTitle(false);
								}
							}}
						/>
					)}
					<button
						type="button"
						className="card-mini-btn"
						title="Voltar"
						disabled={unloaded}
						onClick={() => webviewRef.current?.goBack()}
					>
						<ArrowLeft size={12} />
					</button>
					<button
						type="button"
						className="card-mini-btn"
						title="Avançar"
						disabled={unloaded}
						onClick={() => webviewRef.current?.goForward()}
					>
						<ArrowRight size={12} />
					</button>
					<button
						type="button"
						className="card-mini-btn"
						title="Recarregar"
						disabled={unloaded}
						onClick={() => webviewRef.current?.reload()}
					>
						<RotateCw size={12} />
					</button>
				</div>

				<form
					className="portal-url-form"
					onSubmit={(e) => {
						e.preventDefault();
						const next = normalizeUrl(urlDraft);
						setUrlDraft(next);
						onUpdate({ url: next, unloaded: false });
					}}
				>
					<input
						type="text"
						className="portal-url-input"
						value={urlDraft}
						aria-label="Endereço do portal"
						onChange={(e) => setUrlDraft(e.target.value)}
					/>
				</form>

				{onDuplicate && (
					<button
						type="button"
						className="card-mini-btn"
						title="Duplicar portal compartilhando sessão autenticada"
						aria-label="Duplicar portal"
						onClick={onDuplicate}
					>
						<Copy size={12} />
					</button>
				)}

				<button
					type="button"
					className="card-mini-btn"
					title={unloaded ? "Recarregar portal na memória" : "Descarregar portal (economizar RAM)"}
					aria-label={unloaded ? "Recarregar portal" : "Descarregar portal"}
					onClick={() => onUpdate({ unloaded: !unloaded })}
				>
					{unloaded ? <Power size={12} /> : <PowerOff size={12} />}
				</button>
			</div>

			<div className="portal-body">
				{node.simulatorId ? (
					<div
						style={{
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							justifyContent: "space-between",
							height: "100%",
							gap: 8,
							background: "#0d0d10",
							color: "var(--text-primary)",
							padding: 10,
						}}
					>
						<div style={{ display: "flex", alignItems: "center", gap: 6, width: "100%" }}>
							<strong style={{ fontSize: 12, flex: 1 }}>Android: {node.simulatorId}</strong>
							<button
								type="button"
								className="btn"
								style={{ height: 24, fontSize: 11, padding: "0 8px" }}
								onClick={() => void window.orquestra.androidKey(node.simulatorId!, "back")}
							>
								Voltar
							</button>
							<button
								type="button"
								className="btn"
								style={{ height: 24, fontSize: 11, padding: "0 8px" }}
								onClick={() => void window.orquestra.androidKey(node.simulatorId!, "home")}
							>
								Home
							</button>
							<button
								type="button"
								className="btn accent"
								style={{ height: 24, fontSize: 11, padding: "0 8px" }}
								disabled={androidBusy}
								onClick={() => void refreshAndroidScreen()}
							>
								{androidBusy ? "Atualizando…" : "Capturar tela"}
							</button>
						</div>
						{androidFrame ? (
							<img
								src={androidFrame}
								alt={`Tela Android ${node.simulatorId}`}
								style={{
									flex: 1,
									minHeight: 0,
									maxWidth: "100%",
									objectFit: "contain",
									borderRadius: 8,
									border: "1px solid var(--border-subtle)",
								}}
							/>
						) : (
							<div
								style={{
									flex: 1,
									display: "flex",
									flexDirection: "column",
									alignItems: "center",
									justifyContent: "center",
									gap: 8,
									color: "var(--text-secondary)",
									fontSize: 12,
									textAlign: "center",
								}}
							>
								<Globe size={26} style={{ color: "#34d399" }} />
								<span>
									Use <code>orquestra portal snapshot "{node.name}"</code>, <code>tap</code>,{" "}
									<code>swipe</code>, <code>type</code> ou clique em <strong>Capturar tela</strong>.
								</span>
							</div>
						)}
					</div>
				) : unloaded ? (
					<div
						style={{
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							justifyContent: "center",
							height: "100%",
							gap: 10,
							background: "#141414",
							color: "var(--text-secondary)",
						}}
					>
						<Globe size={24} style={{ opacity: 0.6 }} />
						<div>Portal descarregado para economizar RAM</div>
						<button type="button" className="btn accent" onClick={() => onUpdate({ unloaded: false })}>
							Recarregar {node.url}
						</button>
					</div>
				) : (
					<webview
						ref={(el: HTMLElement | null) => {
							webviewRef.current = el as ElectronWebview | null;
						}}
						src={node.url}
						partition={partition}
						useragent={node.userAgent}
						className="portal-webview"
					/>
				)}
				{(dragging || connecting) && <div className="portal-drag-shield" />}
			</div>

			<div className="resize-handle" onPointerDown={handleResizePointerDown} />
		</section>
	);
}
