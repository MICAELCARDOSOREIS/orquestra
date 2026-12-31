import type { ITheme } from "@xterm/xterm";
import { useSyncExternalStore } from "react";
import { XTERM_THEME } from "./terminal-helpers.ts";

const STORAGE_KEY = "orquestra.terminal";

type Ansi = readonly [string, string, string, string, string, string, string, string];

function theme(background: string, foreground: string, cursor: string, selection: string, normal: Ansi, bright: Ansi): ITheme {
	const [black, red, green, yellow, blue, magenta, cyan, white] = normal;
	const [brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite] = bright;
	return {
		background, foreground, cursor, selectionBackground: selection,
		black, red, green, yellow, blue, magenta, cyan, white,
		brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite,
	};
}

/** Paletas publicadas de cada tema; são cores do conteúdo do terminal, não da interface. */
export const TERMINAL_THEMES = {
	orquestra: { label: "Orquestra", theme: { ...XTERM_THEME } as ITheme },
	dracula: {
		label: "Dracula",
		theme: theme("#282a36", "#f8f8f2", "#f8f8f2", "#44475a",
			["#21222c", "#ff5555", "#50fa7b", "#f1fa8c", "#bd93f9", "#ff79c6", "#8be9fd", "#f8f8f2"],
			["#6272a4", "#ff6e6e", "#69ff94", "#ffffa5", "#d6acff", "#ff92df", "#a4ffff", "#ffffff"]),
	},
	nord: {
		label: "Nord",
		theme: theme("#2e3440", "#d8dee9", "#d8dee9", "#434c5e",
			["#3b4252", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#88c0d0", "#e5e9f0"],
			["#4c566a", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#8fbcbb", "#eceff4"]),
	},
	gruvbox: {
		label: "Gruvbox",
		theme: theme("#282828", "#ebdbb2", "#ebdbb2", "#504945",
			["#282828", "#cc241d", "#98971a", "#d79921", "#458588", "#b16286", "#689d6a", "#a89984"],
			["#928374", "#fb4934", "#b8bb26", "#fabd2f", "#83a598", "#d3869b", "#8ec07c", "#ebdbb2"]),
	},
	claro: {
		label: "Claro",
		theme: theme("#fafafa", "#383a42", "#526fff", "#d4d9e4",
			["#383a42", "#c43a2f", "#3f8a3e", "#986801", "#3266d1", "#a626a4", "#0b7285", "#8b8d94"],
			["#5c5f66", "#d64a3f", "#357a34", "#8a5d00", "#2a5bc0", "#951f93", "#08616f", "#5c5f66"]),
	},
} as const;

export type TerminalThemeId = keyof typeof TERMINAL_THEMES;

export interface TerminalPrefs {
	theme: TerminalThemeId;
	copyOnSelect: boolean;
	gpu: boolean;
}

const DEFAULTS: TerminalPrefs = { theme: "orquestra", copyOnSelect: false, gpu: false };

export function parseTerminalPrefs(raw: string | null): TerminalPrefs {
	try {
		const data = JSON.parse(raw ?? "{}") as Partial<TerminalPrefs>;
		return {
			theme: data.theme && Object.hasOwn(TERMINAL_THEMES, data.theme) ? data.theme : DEFAULTS.theme,
			copyOnSelect: data.copyOnSelect === true,
			gpu: data.gpu === true,
		};
	} catch {
		return DEFAULTS;
	}
}

const listeners = new Set<() => void>();
let current: TerminalPrefs | null = null;

const read = (): TerminalPrefs => {
	current ??= parseTerminalPrefs(globalThis.localStorage?.getItem(STORAGE_KEY) ?? null);
	return current;
};

export function setTerminalPrefs(patch: Partial<TerminalPrefs>): void {
	current = { ...read(), ...patch };
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
	} catch {
		// sem armazenamento, vale até fechar
	}
	for (const listener of listeners) listener();
}

export const currentTerminalPrefs = read;

export function useTerminalPrefs(): TerminalPrefs {
	return useSyncExternalStore((listener) => {
		listeners.add(listener);
		return () => listeners.delete(listener);
	}, read);
}
