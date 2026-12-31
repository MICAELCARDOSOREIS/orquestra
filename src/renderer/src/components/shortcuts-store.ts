export type ShortcutId =
	| "settings"
	| "palette"
	| "sidebar"
	| "nextAgent"
	| "workspaceBack"
	| "workspaceForward"
	| "workspaceNext"
	| "workspacePrev"
	| "spaceNext"
	| "spacePrev"
	| "chatMode"
	| "composer"
	| "fitCanvas"
	| "zoomReset"
	| "zoomIn"
	| "zoomOut"
	| "renameCard"
	| "deleteCard";

export type ShortcutGroup = "Geral" | "Navegação" | "Canvas e cards";

export interface ShortcutDefinition {
	id: ShortcutId;
	label: string;
	group: ShortcutGroup;
	defaultCombo: string;
	canvasEvent?: KeyboardEventInit;
	allowInInput?: boolean;
	requireNoModal?: boolean;
}

export const SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = [
	{
		id: "settings",
		label: "Configurações",
		group: "Geral",
		defaultCombo: "Ctrl+,",
		canvasEvent: { key: ",", code: "Comma", ctrlKey: true },
		allowInInput: true,
		requireNoModal: true,
	},
	{
		id: "palette",
		label: "Paleta de comandos",
		group: "Geral",
		defaultCombo: "Ctrl+K",
		allowInInput: true,
	},
	{
		id: "sidebar",
		label: "Barra lateral",
		group: "Geral",
		defaultCombo: "Ctrl+B",
		allowInInput: true,
	},
	{
		id: "nextAgent",
		label: "Próximo agente que precisa de você",
		group: "Navegação",
		defaultCombo: "Ctrl+Shift+A",
		allowInInput: true,
		requireNoModal: true,
	},
	{
		id: "workspaceBack",
		label: "Voltar no histórico",
		group: "Navegação",
		defaultCombo: "Alt+ArrowLeft",
		allowInInput: false,
		requireNoModal: true,
	},
	{
		id: "workspaceForward",
		label: "Avançar no histórico",
		group: "Navegação",
		defaultCombo: "Alt+ArrowRight",
		allowInInput: false,
		requireNoModal: true,
	},
	{
		id: "workspaceNext",
		label: "Próximo workspace",
		group: "Navegação",
		defaultCombo: "Alt+PageDown",
		allowInInput: false,
		requireNoModal: true,
	},
	{
		id: "workspacePrev",
		label: "Workspace anterior",
		group: "Navegação",
		defaultCombo: "Alt+PageUp",
		allowInInput: false,
		requireNoModal: true,
	},
	{
		id: "spaceNext",
		label: "Próximo espaço",
		group: "Navegação",
		defaultCombo: "Ctrl+Alt+ArrowRight",
		allowInInput: false,
		requireNoModal: true,
	},
	{
		id: "spacePrev",
		label: "Espaço anterior",
		group: "Navegação",
		defaultCombo: "Ctrl+Alt+ArrowLeft",
		allowInInput: false,
		requireNoModal: true,
	},
	{
		id: "chatMode",
		label: "Alternar modo chat",
		group: "Canvas e cards",
		defaultCombo: "Ctrl+Shift+J",
		canvasEvent: { key: "J", code: "KeyJ", ctrlKey: true, shiftKey: true },
		allowInInput: true,
		requireNoModal: true,
	},
	{
		id: "composer",
		label: "Campo de mensagem",
		group: "Canvas e cards",
		defaultCombo: "Ctrl+Shift+P",
		canvasEvent: { key: "P", code: "KeyP", ctrlKey: true, shiftKey: true },
		allowInInput: true,
		requireNoModal: true,
	},
	{
		id: "fitCanvas",
		label: "Enquadrar tudo",
		group: "Canvas e cards",
		defaultCombo: "Ctrl+Shift+F",
		canvasEvent: { key: "F", code: "KeyF", ctrlKey: true, shiftKey: true },
		allowInInput: true,
		requireNoModal: true,
	},
	{
		id: "zoomReset",
		label: "Zoom original (100%)",
		group: "Canvas e cards",
		defaultCombo: "Ctrl+0",
		canvasEvent: { key: "0", code: "Digit0", ctrlKey: true },
		allowInInput: true,
		requireNoModal: true,
	},
	{
		id: "zoomIn",
		label: "Aumentar zoom",
		group: "Canvas e cards",
		defaultCombo: "Ctrl+=",
		canvasEvent: { key: "=", code: "Equal", ctrlKey: true },
		allowInInput: true,
		requireNoModal: true,
	},
	{
		id: "zoomOut",
		label: "Reduzir zoom",
		group: "Canvas e cards",
		defaultCombo: "Ctrl+-",
		canvasEvent: { key: "-", code: "Minus", ctrlKey: true },
		allowInInput: true,
		requireNoModal: true,
	},
	{
		id: "renameCard",
		label: "Renomear card",
		group: "Canvas e cards",
		defaultCombo: "F2",
		canvasEvent: { key: "F2", code: "F2" },
		allowInInput: false,
		requireNoModal: true,
	},
	{
		id: "deleteCard",
		label: "Remover card",
		group: "Canvas e cards",
		defaultCombo: "Delete",
		canvasEvent: { key: "Delete", code: "Delete" },
		allowInInput: false,
		requireNoModal: true,
	},
];

export type ShortcutMap = Record<ShortcutId, string>;

const STORAGE_KEY = "orquestra.shortcuts";
const CHANGE_EVENT = "orquestra:shortcuts-changed";
const MODIFIER_KEYS = new Set([
	"Control",
	"Shift",
	"Alt",
	"Meta",
	"AltGraph",
	"CapsLock",
	"NumLock",
	"ScrollLock",
]);
const FUNCTION_KEY_RE = /^F([1-9]|1[0-2])$/;

const dispatchedEvents = new WeakSet<KeyboardEvent>();
let recordingActive = false;

export function isMarkedCanvasEvent(event: KeyboardEvent): boolean {
	return dispatchedEvents.has(event);
}

export function isRecordingShortcut(): boolean {
	return recordingActive;
}

export function setRecordingShortcut(active: boolean): void {
	recordingActive = active;
}

export function getDefaultShortcuts(): ShortcutMap {
	const map = {} as ShortcutMap;
	for (const def of SHORTCUT_DEFINITIONS) {
		map[def.id] = def.defaultCombo;
	}
	return map;
}

export function loadShortcuts(): ShortcutMap {
	const defaults = getDefaultShortcuts();
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return defaults;
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		if (!parsed || typeof parsed !== "object") return defaults;
		for (const def of SHORTCUT_DEFINITIONS) {
			const value = parsed[def.id];
			if (typeof value === "string") {
				defaults[def.id] = value;
			}
		}
	} catch {
		return defaults;
	}
	return defaults;
}

export function saveShortcuts(map: ShortcutMap): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
	} catch {
		// Ignora falha de armazenamento local (ex.: cota excedida).
	}
	window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeShortcuts(listener: (map: ShortcutMap) => void): () => void {
	const onLocal = () => listener(loadShortcuts());
	const onStorage = (e: StorageEvent) => {
		if (e.key === STORAGE_KEY || e.key === null) listener(loadShortcuts());
	};
	window.addEventListener(CHANGE_EVENT, onLocal);
	window.addEventListener("storage", onStorage);
	return () => {
		window.removeEventListener(CHANGE_EVENT, onLocal);
		window.removeEventListener("storage", onStorage);
	};
}

export function normalizeShortcutKey(e: KeyboardEvent): string {
	if (e.code.startsWith("Key") && e.code.length === 4) {
		return e.code.slice(3).toUpperCase();
	}
	if (e.code.startsWith("Digit") && e.code.length === 6) {
		return e.code.slice(5);
	}
	if (e.code === "Comma") return ",";
	if (e.code === "Minus") return "-";
	if (e.code === "Equal") return "=";
	if (e.code === "Space") return "Space";
	if (e.key === "+") return "=";
	return e.key.length === 1 ? e.key.toUpperCase() : e.key;
}

export function eventToCombo(e: KeyboardEvent): string | null {
	if (MODIFIER_KEYS.has(e.key)) return null;
	const parts: string[] = [];
	if (e.ctrlKey) parts.push("Ctrl");
	if (e.altKey) parts.push("Alt");
	if (e.shiftKey) parts.push("Shift");
	if (e.metaKey) parts.push("Meta");
	parts.push(normalizeShortcutKey(e));
	return parts.join("+");
}

export type ShortcutValidationResult =
	| { status: "ignore" }
	| { status: "ok"; combo: string }
	| { status: "error"; error: string };

/**
 * Valida uma tecla capturada durante a gravação de atalho.
 * Bloqueia teclas simples sem modificador (A, Space, Enter, Tab, etc.),
 * permitindo apenas F1–F12 e Delete sem modificador quando `allowInInput === false`.
 */
export function validateRecordedShortcut(
	def: ShortcutDefinition | undefined,
	e: KeyboardEvent,
): ShortcutValidationResult {
	if (MODIFIER_KEYS.has(e.key)) return { status: "ignore" };
	const combo = eventToCombo(e);
	if (!combo) return { status: "ignore" };

	const hasPrimaryModifier = e.ctrlKey || e.altKey || e.metaKey;
	if (hasPrimaryModifier) {
		return { status: "ok", combo };
	}

	const key = normalizeShortcutKey(e);
	const canUseBareKey =
		def?.allowInInput === false && !e.shiftKey && (FUNCTION_KEY_RE.test(key) || key === "Delete");
	if (canUseBareKey) {
		return { status: "ok", combo };
	}

	return {
		status: "error",
		error:
			def?.allowInInput === false
				? "Tecla simples bloqueada. Use Ctrl, Alt ou Meta (ou F1–F12 / Delete)."
				: "Tecla simples bloqueada. Inclua Ctrl, Alt ou Meta no atalho.",
	};
}

const KEY_LABELS: Record<string, string> = {
	ArrowLeft: "←",
	ArrowRight: "→",
	ArrowUp: "↑",
	ArrowDown: "↓",
	PageUp: "PgUp",
	PageDown: "PgDn",
	Space: "Espaço",
	Delete: "Del",
	Backspace: "Bksp",
};

export function formatCombo(combo: string): string {
	if (!combo) return "Sem atalho";
	return combo
		.split("+")
		.map((part) => KEY_LABELS[part] ?? part)
		.join(" + ");
}

export function findShortcutConflicts(map: ShortcutMap): Map<ShortcutId, ShortcutId[]> {
	const byCombo = new Map<string, ShortcutId[]>();
	for (const def of SHORTCUT_DEFINITIONS) {
		const combo = map[def.id];
		if (!combo) continue;
		const list = byCombo.get(combo) ?? [];
		list.push(def.id);
		byCombo.set(combo, list);
	}
	const conflicts = new Map<ShortcutId, ShortcutId[]>();
	for (const ids of byCombo.values()) {
		if (ids.length < 2) continue;
		for (const id of ids) {
			conflicts.set(
				id,
				ids.filter((other) => other !== id),
			);
		}
	}
	return conflicts;
}

export function matchesDefaultCanvasShortcut(
	e: KeyboardEvent,
	id: ShortcutId,
): boolean {
	if (id === "settings")
		return e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === "," || e.code === "Comma");
	if (id === "chatMode")
		return e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === "KeyJ";
	if (id === "composer")
		return e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === "KeyP";
	if (id === "fitCanvas")
		return e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "f";
	if (id === "zoomReset")
		return e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key === "0";
	if (id === "zoomIn")
		return e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "=" || e.key === "+");
	if (id === "zoomOut")
		return e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key === "-";
	if (id === "renameCard")
		return !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.key === "F2";
	if (id === "deleteCard")
		return !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.key === "Delete";
	return false;
}

export function dispatchCanvasShortcut(id: ShortcutId): boolean {
	const def = SHORTCUT_DEFINITIONS.find((item) => item.id === id);
	if (!def?.canvasEvent) return false;
	const synthetic = new KeyboardEvent("keydown", {
		...def.canvasEvent,
		bubbles: true,
		cancelable: true,
	});
	dispatchedEvents.add(synthetic);
	window.dispatchEvent(synthetic);
	return true;
}
