import type { NoteNode, TerminalNode, Workspace } from "../../../../shared/types.ts";

export const XTERM_FONT_FAMILY =
	'"JetBrainsMono Nerd Font Mono", "JetBrainsMono Nerd Font", "JetBrainsMono NF", "JetBrains Mono", monospace';

export const XTERM_THEME = {
	background: "#0a0a0a",
	foreground: "#e5e5e5",
	cursor: "#60a5fa",
	selectionBackground: "rgba(59, 130, 246, 0.30)",
	black: "#171717",
	brightBlack: "#737373",
	red: "#f87171",
	brightRed: "#fca5a5",
	green: "#34d399",
	brightGreen: "#6ee7b7",
	yellow: "#fbbf24",
	brightYellow: "#fde68a",
	blue: "#60a5fa",
	brightBlue: "#93c5fd",
	magenta: "#c084fc",
	brightMagenta: "#d8b4fe",
	cyan: "#38bdf8",
	brightCyan: "#7dd3fc",
	white: "#e5e5e5",
	brightWhite: "#fafafa",
} as const;

export interface MentionCandidate {
	label: string;
	insert: string;
	kind: string;
}

/** Constrói a lista de candidatos para menções `@` no composer. */
export function buildMentionCandidates(
	notes: readonly NoteNode[],
	peerAgents: readonly TerminalNode[],
	workspaces: readonly Workspace[],
): MentionCandidate[] {
	return [
		...notes.map((n) => ({ label: `@${n.name}`, insert: `@${n.name} `, kind: "nota" })),
		...peerAgents.map((a) => ({ label: `@${a.name}`, insert: `@${a.name} `, kind: "agente" })),
		...workspaces.map((w) => ({
			label: `@Workspace:${w.name}`,
			insert: `[Workspace ${w.name}: ${w.rootDir}] `,
			kind: "ws",
		})),
		{
			label: "@NovoFloor",
			insert: "crie um novo floor isolado com `orquestra floor create` ",
			kind: "ação",
		},
	];
}

/** Filtra candidatos de menção com base no sufixo `@...` ao final do texto. */
export function filterMentionCandidates(
	candidates: readonly MentionCandidate[],
	prompt: string,
): MentionCandidate[] {
	const mentionMatch = /@([^\s]*)$/.exec(prompt);
	const mentionFilter = mentionMatch ? mentionMatch[1]!.toLowerCase() : "";
	return candidates.filter(
		(m) => !mentionFilter || m.label.toLowerCase().includes(mentionFilter),
	);
}

/** Verifica se há uma consulta de menção ativa no final do prompt. */
export function hasActiveMentionQuery(prompt: string): boolean {
	return /@[^\s]*$/.test(prompt);
}

/** Substitui o sufixo `@...` pelo texto inserido da menção selecionada. */
export function applyMentionInsert(prompt: string, insert: string): string {
	return prompt.replace(/@[^\s]*$/, insert);
}

/** Formata o caminho exibido no rodapé substituindo o diretório home por `~`. */
export function formatFooterPath(effectiveCwd: string): string {
	return effectiveCwd.replace(/^\/home\/[^/]+/, "~");
}

/** Extrai o nome do arquivo de um caminho completo para exibição em chips. */
export function getAttachmentFileName(filePath: string): string {
	return filePath.split("/").pop() || filePath;
}

/** Verifica preferência de redução de movimento no documento ou sistema. */
export function isReducedMotionPreferred(): boolean {
	return (
		document.documentElement.classList.contains("reduce-motion") ||
		window.matchMedia("(prefers-reduced-motion: reduce)").matches
	);
}

/** Posiciona um popover alinhado à direita do gatilho, abaixo ou acima conforme espaço disponível. */
export function positionHeaderPopover(trigger: HTMLElement, popover: HTMLElement): void {
	const rect = trigger.getBoundingClientRect();
	const bottomClearance = window.innerHeight - 56;
	const fitsBelow = rect.bottom + 6 + popover.offsetHeight <= bottomClearance;
	const topPos = fitsBelow
		? rect.bottom + 6
		: Math.max(8, rect.top - popover.offsetHeight - 6);
	popover.style.left = `${
		Math.max(8, Math.min(rect.right, window.innerWidth - 8) - popover.offsetWidth)
	}px`;
	popover.style.top = `${topPos}px`;
}

/** Posiciona o menu de anexos acima ou abaixo do botão de clipe. */
export function positionAttachPopover(trigger: HTMLElement, menu: HTMLElement): void {
	const rect = trigger.getBoundingClientRect();
	const menuW = menu.offsetWidth || 224;
	const menuH = menu.offsetHeight || 180;
	const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
	const fitsAbove = rect.top - menuH - 8 >= 8;
	const top = fitsAbove
		? rect.top - menuH - 8
		: Math.min(window.innerHeight - menuH - 8, rect.bottom + 8);
	menu.style.left = `${Math.round(left)}px`;
	menu.style.top = `${Math.max(8, Math.round(top))}px`;
}

/** Posiciona o popover de menções `@` acima do container do composer. */
export function positionMentionsPopover(wrap: HTMLElement, popover: HTMLElement): void {
	const rect = wrap.getBoundingClientRect();
	const maxWidth = Math.min(720, Math.max(220, rect.width - 20));
	popover.style.width = `${Math.round(maxWidth)}px`;
	const popH = popover.offsetHeight || 40;
	const left = Math.max(8, Math.min(rect.left + 10, window.innerWidth - maxWidth - 8));
	const top = Math.max(8, rect.top - popH - 6);
	popover.style.left = `${Math.round(left)}px`;
	popover.style.top = `${Math.round(top)}px`;
}
