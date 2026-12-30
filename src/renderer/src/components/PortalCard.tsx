import { ChoiceField } from "./ChoiceField.tsx";
import { LinuxAppView } from "./LinuxAppView.tsx";
import {
	AlertTriangle,
	ArrowLeft,
	ArrowRight,
	Copy,
	Globe,
	Layers,
	Maximize2,
	Monitor,
	Power,
	PowerOff,
	RotateCw,
	Smartphone,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PortalCommandRequest, PortalNode } from "../../../shared/types.ts";
import { handleRovingKeyDown } from "../shared/ui-format.ts";
import "./PortalCard.css";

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
	getUserAgent?(): string;
	setUserAgent?(ua: string): void;
}

export type PortalDeviceProfileId = "desktop" | "android" | "ios";
export type PortalUaPresetId = "desktop" | "android" | "ios" | "chrome" | "firefox" | "edge";

export const PORTAL_HEADER_HEIGHT = 36;
export const PORTAL_DEVICE_BAR_HEIGHT = 28;
export const PORTAL_STACK_TABS_HEIGHT = 26;
export const PORTAL_MIN_WIDTH = 320;
export const PORTAL_MIN_VIEWPORT_HEIGHT = 240;

export const UA_PRESETS: Record<PortalUaPresetId, string> = {
	ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
	android:
		"Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36",
	chrome:
		"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
	firefox:
		"Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0",
	edge: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.0.0",
	desktop:
		"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
};

export interface PortalDeviceProfile {
	id: PortalDeviceProfileId;
	label: string;
	viewportWidth: number;
	viewportHeight: number;
	userAgent: string;
	isMobile: boolean;
}

export const PORTAL_DEVICE_PROFILES: readonly PortalDeviceProfile[] = [
	{
		id: "desktop",
		label: "Desktop",
		viewportWidth: 1280,
		viewportHeight: 800,
		userAgent: UA_PRESETS.desktop,
		isMobile: false,
	},
	{
		id: "android",
		label: "Android",
		viewportWidth: 390,
		viewportHeight: 844,
		userAgent: UA_PRESETS.android,
		isMobile: true,
	},
	{
		id: "ios",
		label: "iOS",
		viewportWidth: 393,
		viewportHeight: 852,
		userAgent: UA_PRESETS.ios,
		isMobile: true,
	},
];

export const UA_OPTIONS: ReadonlyArray<{ id: PortalUaPresetId; label: string }> = [
	{ id: "desktop", label: "Desktop (padrão)" },
	{ id: "android", label: "Android (Pixel 9)" },
	{ id: "ios", label: "iOS (iPhone 18)" },
	{ id: "chrome", label: "Chrome Linux" },
	{ id: "firefox", label: "Firefox Linux" },
	{ id: "edge", label: "Edge Linux" },
];

export function resolveUserAgent(raw?: string): {
	id: PortalUaPresetId | "custom";
	value: string;
	isMobile: boolean;
} {
	const trimmed = (raw ?? "").trim();
	if (!trimmed) {
		return { id: "desktop", value: UA_PRESETS.desktop, isMobile: false };
	}
	const key = trimmed.toLowerCase() as PortalUaPresetId;
	if (Object.hasOwn(UA_PRESETS, key)) {
		const isMobile = key === "android" || key === "ios";
		return { id: key, value: UA_PRESETS[key], isMobile };
	}
	if (/iPhone|iPad|CPU OS/i.test(trimmed)) {
		return { id: "ios", value: trimmed, isMobile: true };
	}
	if (/Android/i.test(trimmed)) {
		return { id: "android", value: trimmed, isMobile: true };
	}
	if (/Edg\//i.test(trimmed)) {
		return { id: "edge", value: trimmed, isMobile: false };
	}
	if (/Firefox\//i.test(trimmed)) {
		return { id: "firefox", value: trimmed, isMobile: false };
	}
	if (/Chrome\//i.test(trimmed) && trimmed === UA_PRESETS.desktop) {
		return { id: "desktop", value: trimmed, isMobile: false };
	}
	if (/Chrome\//i.test(trimmed)) {
		return { id: "chrome", value: trimmed, isMobile: false };
	}
	return { id: "custom", value: trimmed, isMobile: /Mobile/i.test(trimmed) };
}

export function getPortalChromeHeight(options: {
	hasDeviceBar: boolean;
	hasStackTabs: boolean;
}): number {
	return (
		PORTAL_HEADER_HEIGHT +
		(options.hasDeviceBar ? PORTAL_DEVICE_BAR_HEIGHT : 0) +
		(options.hasStackTabs ? PORTAL_STACK_TABS_HEIGHT : 0)
	);
}

export function getPortalViewportSize(
	cardWidth: number,
	cardHeight: number,
	chromeHeight: number,
): { width: number; height: number } {
	return {
		width: Math.max(0, Math.round(cardWidth)),
		height: Math.max(0, Math.round(cardHeight - chromeHeight)),
	};
}

export function getPortalCardSizeForViewport(
	viewportWidth: number,
	viewportHeight: number,
	chromeHeight: number,
): { width: number; height: number } {
	return {
		width: Math.max(PORTAL_MIN_WIDTH, Math.round(viewportWidth)),
		height: Math.max(PORTAL_MIN_VIEWPORT_HEIGHT, Math.round(viewportHeight)) + chromeHeight,
	};
}

export function rotatePortalDimensions(
	cardWidth: number,
	cardHeight: number,
	chromeHeight: number,
): { width: number; height: number } {
	const current = getPortalViewportSize(cardWidth, cardHeight, chromeHeight);
	return getPortalCardSizeForViewport(current.height, current.width, chromeHeight);
}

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
	onFocusCard?: () => void;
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
	onFocusCard,
	onSelect,
	onUpdate,
}: PortalCardProps) {
	const webviewRef = useRef<ElectronWebview | null>(null);
	const logsRef = useRef<string[]>([]);
	const loggingRef = useRef(false);
	const previousRenameRef = useRef(renameSignal);
	const cancelRenameRef = useRef(false);
	const [urlDraft, setUrlDraft] = useState(node.url);
	const [dragging, setDragging] = useState(false);
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);
	const [pageLoading, setPageLoading] = useState(false);
	const [pageError, setPageError] = useState<{ code: number; description: string; url: string } | null>(null);
	const unloaded = Boolean(node.unloaded);
	const isAndroidPortal = Boolean(node.simulatorId);
	const isLinuxAppPortal = Boolean(node.linuxApp);
	const webNavDisabled = unloaded || isAndroidPortal || isLinuxAppPortal;
	const partition = node.partition || `persist:orquestra-portal-${node.id}`;
	const hasStackTabs = Boolean(stackPeers && stackPeers.length > 1);
	const hasDeviceBar = !node.simulatorId && !node.linuxApp;
	const chromeHeight = getPortalChromeHeight({ hasDeviceBar, hasStackTabs });
	const resolvedUa = resolveUserAgent(node.userAgent);
	const viewportSize = getPortalViewportSize(node.width, node.height, chromeHeight);
	const activeProfileId: PortalDeviceProfileId | null =
		resolvedUa.id === "android" || resolvedUa.id === "ios"
			? resolvedUa.id
			: resolvedUa.id === "desktop"
				? "desktop"
				: null;
	const [androidFrame, setAndroidFrame] = useState<string | null>(null);
	const [androidBusy, setAndroidBusy] = useState(false);
	const [androidError, setAndroidError] = useState<string | null>(null);
	const lastAppliedUaRef = useRef<string>(resolvedUa.value);

	const refreshAndroidScreen = async () => {
		if (!node.simulatorId) return;
		setAndroidBusy(true);
		setAndroidError(null);
		try {
			const res = await window.orquestra.androidScreenshot(node.simulatorId);
			if (res.ok && res.dataUrl) setAndroidFrame(res.dataUrl);
			else setAndroidError(res.error || "Não foi possível capturar a tela do dispositivo Android.");
		} catch (err) {
			setAndroidError(err instanceof Error ? err.message : "Erro ao comunicar com o ADB.");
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
		if (renameSignal > previousRenameRef.current) {
			previousRenameRef.current = renameSignal;
			cancelRenameRef.current = false;
			setTitleDraft(node.name);
			setEditingTitle(true);
		}
	}, [renameSignal, node.name]);

	// Aplica userAgent real no <webview> ao montar e quando o perfil muda
	useEffect(() => {
		const wv = webviewRef.current;
		if (!wv || unloaded || node.simulatorId || node.linuxApp) return;
		if (lastAppliedUaRef.current !== resolvedUa.value) {
			lastAppliedUaRef.current = resolvedUa.value;
			try {
				wv.setUserAgent?.(resolvedUa.value);
				wv.reload();
			} catch {
				// Aguarda dom-ready se o webview ainda estiver inicializando.
			}
		}
		const handleDomReady = () => {
			try {
				const current = wv.getUserAgent?.();
				if (current !== resolvedUa.value) {
					wv.setUserAgent?.(resolvedUa.value);
				}
			} catch {
				// Ignora se getUserAgent/setUserAgent ainda não estiverem disponíveis.
			}
		};
		wv.addEventListener("dom-ready", handleDomReady);
		return () => wv.removeEventListener("dom-ready", handleDomReady);
	}, [node.id, node.simulatorId, unloaded, resolvedUa.value]);

	// Sincroniza URL real, carregamento, erros e console logs do <webview>
	useEffect(() => {
		const wv = webviewRef.current;
		if (!wv || unloaded || isAndroidPortal) {
			setPageLoading(false);
			setPageError(null);
			return;
		}

		const handleNavigate = (ev: Event & { url?: string }) => {
			if (ev.url && ev.url !== nodeRef.current.url) {
				setUrlDraft(ev.url);
				onUpdateRef.current({ url: ev.url });
			}
		};
		const handleStartLoading = () => {
			setPageLoading(true);
			setPageError(null);
		};
		const handleStopLoading = () => {
			setPageLoading(false);
		};
		const handleFinishLoad = () => {
			setPageLoading(false);
			setPageError(null);
		};
		const handleFailLoad = (
			ev: Event & { errorCode?: number; errorDescription?: string; validatedURL?: string; isMainFrame?: boolean },
		) => {
			if (ev.isMainFrame === false || ev.errorCode === -3) return;
			setPageLoading(false);
			setPageError({
				code: ev.errorCode ?? -1,
				description: ev.errorDescription || "Não foi possível carregar a página.",
				url: ev.validatedURL || nodeRef.current.url,
			});
		};
		const handleConsole = (ev: Event & { level?: number; message?: string }) => {
			if (!loggingRef.current) return;
			const entry = `[lvl:${ev.level ?? 0}] ${ev.message ?? ""}`;
			logsRef.current.push(entry);
			if (logsRef.current.length > 200) logsRef.current.shift();
		};

		wv.addEventListener("did-navigate", handleNavigate as EventListener);
		wv.addEventListener("did-navigate-in-page", handleNavigate as EventListener);
		wv.addEventListener("did-start-loading", handleStartLoading);
		wv.addEventListener("did-stop-loading", handleStopLoading);
		wv.addEventListener("did-finish-load", handleFinishLoad);
		wv.addEventListener("did-fail-load", handleFailLoad as EventListener);
		wv.addEventListener("console-message", handleConsole as EventListener);
		return () => {
			wv.removeEventListener("did-navigate", handleNavigate as EventListener);
			wv.removeEventListener("did-navigate-in-page", handleNavigate as EventListener);
			wv.removeEventListener("did-start-loading", handleStartLoading);
			wv.removeEventListener("did-stop-loading", handleStopLoading);
			wv.removeEventListener("did-finish-load", handleFinishLoad);
			wv.removeEventListener("did-fail-load", handleFailLoad as EventListener);
			wv.removeEventListener("console-message", handleConsole as EventListener);
		};
	}, [node.id, unloaded, isAndroidPortal]);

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
				const resolved = resolveUserAgent(String(rawPreset));
				lastAppliedUaRef.current = resolved.value;
				onUpdateRef.current({ userAgent: resolved.value });
				webviewRef.current?.setUserAgent?.(resolved.value);
				reply(true, { userAgent: resolved.value, preset: resolved.id, isMobile: resolved.isMobile });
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
					case "info": {
						const infoUa = resolveUserAgent(nodeRef.current.userAgent);
						const infoChrome = getPortalChromeHeight({
							hasDeviceBar: !nodeRef.current.simulatorId,
							hasStackTabs: Boolean(stackPeers && stackPeers.length > 1),
						});
						const infoViewport = getPortalViewportSize(
							nodeRef.current.width,
							nodeRef.current.height,
							infoChrome,
						);
						reply(true, {
							id: nodeRef.current.id,
							name: nodeRef.current.name,
							url: wv.getURL() || nodeRef.current.url,
							title: wv.getTitle?.() ?? "",
							width: nodeRef.current.width,
							height: nodeRef.current.height,
							viewportWidth: infoViewport.width,
							viewportHeight: infoViewport.height,
							userAgent: infoUa.value,
							isMobile: infoUa.isMobile,
							partition: partitionRef.current,
						});
						return;
					}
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
				width: Math.max(PORTAL_MIN_WIDTH, Math.round(originW + (ev.clientX - startX) / zoom)),
				height: Math.max(
					PORTAL_MIN_VIEWPORT_HEIGHT + chromeHeight,
					Math.round(originH + (ev.clientY - startY) / zoom),
				),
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

	const applyDeviceProfile = (profile: PortalDeviceProfile) => {
		const size = getPortalCardSizeForViewport(
			profile.viewportWidth,
			profile.viewportHeight,
			chromeHeight,
		);
		onUpdate({
			width: size.width,
			height: size.height,
			userAgent: profile.userAgent,
		});
	};

	const handleRotate = () => {
		onUpdate(rotatePortalDimensions(node.width, node.height, chromeHeight));
	};

	const isLandscape = viewportSize.width > viewportSize.height;

	return (
		<section
			className={`canvas-card portal-card ${resolvedUa.isMobile ? "is-mobile" : ""} ${selected ? "selected" : ""} ${connecting ? "connect-target" : ""}`}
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
					<Layers size={11} style={{ opacity: 0.7, flexShrink: 0 }} aria-hidden="true" />
					<span className="fichario-name">{node.stackName}</span>
					<div
						className="fichario-tab-list"
						role="tablist"
						aria-label={`Fichário ${node.stackName}`}
						onKeyDown={(e) =>
							handleRovingKeyDown(e, '[role="tab"]', {
								onSelect: (el) => {
									const peerId = el.dataset.peerId;
									if (peerId) onSelectStackPeer?.(peerId);
								},
							})
						}
					>
						{stackPeers.map((peer) => {
							const active = peer.id === node.id;
							return (
								<button
									key={peer.id}
									data-peer-id={peer.id}
									type="button"
									role="tab"
									tabIndex={active ? 0 : -1}
									aria-selected={active}
									className={`fichario-tab ${active ? "active" : ""}`}
									onClick={() => onSelectStackPeer?.(peer.id)}
								>
									{peer.name}
								</button>
							);
						})}
					</div>
					{onUnstack && (
						<button
							type="button"
							className="card-mini-btn"
							title="Retirar este portal do fichário"
							aria-label={`Retirar ${node.name} do fichário`}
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
				onDoubleClick={(e) => {
					if ((e.target as Element).closest("button, input, select")) return;
					if (onFocusCard) {
						onFocusCard();
						return;
					}
					cancelRenameRef.current = false;
					setTitleDraft(node.name);
					setEditingTitle(true);
				}}
			>
				<div className="portal-nav">
					<Globe size={13} style={{ color: node.accent, flexShrink: 0 }} aria-hidden="true" />
					{editingTitle && (
						<input
							type="text"
							aria-label={`Renomear portal ${node.name}`}
							className="inline-title-input"
							style={{ width: 120 }}
							value={titleDraft}
							autoFocus
							spellCheck={false}
							onPointerDown={(e) => e.stopPropagation()}
							onFocus={(e) => {
								cancelRenameRef.current = false;
								e.currentTarget.select();
							}}
							onChange={(e) => setTitleDraft(e.target.value)}
							onBlur={() => {
								if (!cancelRenameRef.current && titleDraft.trim()) {
									onUpdate({ name: titleDraft.trim() });
								}
								cancelRenameRef.current = false;
								setEditingTitle(false);
							}}
							onKeyDown={(e) => {
								e.stopPropagation();
								if (e.key === "Enter") {
									e.preventDefault();
									if (titleDraft.trim()) onUpdate({ name: titleDraft.trim() });
									cancelRenameRef.current = true;
									setEditingTitle(false);
								} else if (e.key === "Escape") {
									e.preventDefault();
									cancelRenameRef.current = true;
									setEditingTitle(false);
								}
							}}
						/>
					)}
					<button
						type="button"
						className="card-mini-btn"
						title={isAndroidPortal ? "Navegação web indisponível no espelho Android" : "Voltar"}
						aria-label="Voltar página no portal"
						disabled={webNavDisabled}
						onClick={() => webviewRef.current?.goBack()}
					>
						<ArrowLeft size={12} aria-hidden="true" />
					</button>
					<button
						type="button"
						className="card-mini-btn"
						title={isAndroidPortal ? "Navegação web indisponível no espelho Android" : "Avançar"}
						aria-label="Avançar página no portal"
						disabled={webNavDisabled}
						onClick={() => webviewRef.current?.goForward()}
					>
						<ArrowRight size={12} aria-hidden="true" />
					</button>
					<button
						type="button"
						className="card-mini-btn"
						title={isAndroidPortal ? "Use Capturar tela para atualizar o Android" : "Recarregar"}
						aria-label="Recarregar portal"
						disabled={webNavDisabled}
						onClick={() => {
							setPageError(null);
							webviewRef.current?.reload();
						}}
					>
						<RotateCw size={12} className={pageLoading ? "portal-spin" : undefined} aria-hidden="true" />
					</button>
				</div>

				<form
					className="portal-url-form"
					onSubmit={(e) => {
						e.preventDefault();
						if (isAndroidPortal) return;
						const next = normalizeUrl(urlDraft);
						setPageError(null);
						setUrlDraft(next);
						onUpdate({ url: next, unloaded: false });
					}}
				>
					<input
						type="text"
						className="portal-url-input"
						spellCheck={false}
						disabled={isAndroidPortal || isLinuxAppPortal}
						value={
							isLinuxAppPortal
								? `linux://${node.linuxApp!.command}`
								: isAndroidPortal
									? `adb://${node.simulatorId}`
									: urlDraft
						}
						aria-label="Endereço do portal"
						onChange={(e) => setUrlDraft(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Escape") {
								e.stopPropagation();
								setUrlDraft(node.url);
								e.currentTarget.blur();
							}
						}}
					/>
				</form>

				{onDuplicate && !isLinuxAppPortal && (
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

				{onFocusCard && (
					<button
						type="button"
						className="card-mini-btn"
						title="Ampliar ou restaurar portal (clique duplo no cabeçalho)"
						aria-label="Ampliar ou restaurar portal"
						onClick={onFocusCard}
					>
						<Maximize2 size={12} aria-hidden="true" />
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

			{hasDeviceBar && (
				<div
					className="portal-device-bar"
					role="toolbar"
					aria-label="Perfil de dispositivo e User-Agent"
					onPointerDown={(e) => e.stopPropagation()}
				>
					<div className="portal-profile-group" role="group" aria-label="Perfis rápidos">
						{PORTAL_DEVICE_PROFILES.map((profile) => {
							const active = activeProfileId === profile.id;
							return (
								<button
									key={profile.id}
									type="button"
									className={`portal-profile-btn ${active ? "active" : ""}`}
									aria-pressed={active}
									title={`${profile.label} (${profile.viewportWidth} × ${profile.viewportHeight} úteis)`}
									onClick={() => applyDeviceProfile(profile)}
								>
									{profile.isMobile ? <Smartphone size={11} /> : <Monitor size={11} />}
									<span>{profile.label}</span>
								</button>
							);
						})}
					</div>

					<button
						type="button"
						className="portal-rotate-btn"
						title={
							isLandscape
								? `Girar para retrato (${viewportSize.height} × ${viewportSize.width})`
								: `Girar para paisagem (${viewportSize.height} × ${viewportSize.width})`
						}
						aria-label="Rotacionar orientação do portal"
						onClick={handleRotate}
					>
						<RotateCw size={12} />
					</button>

					<ChoiceField
						className="portal-ua-select"
						aria-label="User-Agent do portal"
						value={resolvedUa.id}
						onChange={(e) => {
							const nextId = e.target.value as PortalUaPresetId;
							if (Object.hasOwn(UA_PRESETS, nextId)) {
								onUpdate({ userAgent: UA_PRESETS[nextId] });
							}
						}}
					>
						{UA_OPTIONS.map((opt) => (
							<option key={opt.id} value={opt.id}>
								{opt.label}
							</option>
						))}
						{resolvedUa.id === "custom" && <option value="custom">Personalizado</option>}
					</ChoiceField>

					<span
						className={`portal-viewport-badge ${resolvedUa.isMobile ? "is-mobile" : ""}`}
						title={`Área útil (viewport): ${viewportSize.width} × ${viewportSize.height} px (card ${node.width} × ${node.height} px)`}
					>
						{viewportSize.width}×{viewportSize.height}
					</span>
				</div>
			)}

			<div className="portal-body">
				{node.linuxApp ? (
					<LinuxAppView
						nodeId={node.id}
						name={node.name}
						config={node.linuxApp}
						unloaded={unloaded}
						onUpdateConfig={(next) => onUpdate({ linuxApp: next })}
					/>
				) : node.simulatorId ? (
					<div className="portal-android-view">
						<div className="portal-android-toolbar">
							<strong className="portal-android-title">Android: {node.simulatorId}</strong>
							<button
								type="button"
								className="btn portal-android-btn"
								onClick={() => void window.orquestra.androidKey(node.simulatorId!, "back")}
							>
								Voltar
							</button>
							<button
								type="button"
								className="btn portal-android-btn"
								onClick={() => void window.orquestra.androidKey(node.simulatorId!, "home")}
							>
								Home
							</button>
							<button
								type="button"
								className="btn accent portal-android-btn"
								disabled={androidBusy}
								onClick={() => void refreshAndroidScreen()}
							>
								{androidBusy ? "Atualizando…" : "Capturar tela"}
							</button>
						</div>
						{androidError && (
							<div role="alert" className="orq-alert orq-alert-error" style={{ width: "100%" }}>
								<span className="orq-alert-text">{androidError}</span>
							</div>
						)}
						{androidFrame ? (
							<img
								src={androidFrame}
								alt={`Tela Android ${node.simulatorId}`}
								className="portal-android-frame"
							/>
						) : (
							<div className="portal-android-empty">
								<Globe size={26} style={{ color: "#34d399" }} />
								<span>
									Use <code>orquestra portal snapshot "{node.name}"</code>, <code>tap</code>,{" "}
									<code>swipe</code>, <code>type</code> ou clique em <strong>Capturar tela</strong>.
								</span>
							</div>
						)}
					</div>
				) : unloaded ? (
					<div className="portal-unloaded-view">
						<Globe size={24} style={{ opacity: 0.6 }} />
						<div>Portal descarregado para economizar RAM</div>
						<button type="button" className="btn accent" onClick={() => onUpdate({ unloaded: false })}>
							Recarregar {node.url}
						</button>
					</div>
				) : (
					<>
						<webview
							ref={(el: HTMLElement | null) => {
								webviewRef.current = el as ElectronWebview | null;
							}}
							src={node.url}
							partition={partition}
							useragent={resolvedUa.value}
							className="portal-webview"
						/>
						{pageLoading && (
							<div className="portal-loading-bar" role="status" aria-label="Carregando página" />
						)}
						{pageError && (
							<div className="portal-error-view" role="alert">
								<AlertTriangle size={22} aria-hidden="true" />
								<strong>Não foi possível carregar a página</strong>
								<span className="portal-error-url">{pageError.url}</span>
								<span className="portal-error-desc">
									{pageError.description} (código {pageError.code})
								</span>
								<button
									type="button"
									className="btn accent"
									onClick={() => {
										setPageError(null);
										webviewRef.current?.reload();
									}}
								>
									<RotateCw size={13} aria-hidden="true" />
									Recarregar
								</button>
							</div>
						)}
					</>
				)}
				{(dragging || connecting) && <div className="portal-drag-shield" />}
			</div>

			<div className="resize-handle" onPointerDown={handleResizePointerDown} />
		</section>
	);
}
