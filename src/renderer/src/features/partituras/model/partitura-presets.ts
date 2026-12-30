import type {
	AppState,
	NoteNode,
	Partitura,
	PortalNode,
	TerminalNode,
} from "../../../../../shared/types.ts";
import { instantiatePartitura } from "./partitura-model.ts";

type BuiltinNode = (
	| Omit<TerminalNode, "id" | "floorId">
	| Omit<NoteNode, "id" | "floorId">
	| Omit<PortalNode, "id" | "floorId">
) & { templateKey: string };

type BuiltinPartitura = Omit<Partitura, "nodes"> & { nodes: BuiltinNode[] };

const BUILTIN_LIST: readonly BuiltinPartitura[] = [
	{
		id: "builtin-gamedev-godot",
		name: "Game Dev (Godot + Terminal)",
		description: "Terminal principal, Godot embutido (1280×720) e nota de tarefas da build.",
		scope: "global",
		createdAt: "2026-12-29T00:00:00.000Z",
		nodes: [
			{
				templateKey: "term-1",
				kind: "terminal",
				name: "Terminal",
				preset: "shell",
				command: "",
				x: 0,
				y: 0,
				width: 560,
				height: 460,
				zIndex: 1,
				accent: "#38bdf8",
			},
			{
				templateKey: "godot-1",
				kind: "portal",
				name: "Godot",
				url: "about:blank",
				linuxApp: {
					command: "godot",
					preset: "Godot",
					width: 1280,
					height: 720,
				},
				x: 590,
				y: 0,
				width: 680,
				height: 460,
				zIndex: 2,
				accent: "#a78bfa",
			},
			{
				templateKey: "note-1",
				kind: "note",
				name: "Tarefas da Build",
				content:
					"# Checklist da Build\n\n- [ ] Testar cena principal\n- [ ] Ajustar controles\n- [ ] Conferir FPS e áudio\n",
				locked: false,
				x: 1300,
				y: 0,
				width: 340,
				height: 460,
				zIndex: 3,
				accent: "#facc15",
			},
		],
		edges: [
			{ fromKey: "term-1", toKey: "godot-1" },
			{ fromKey: "term-1", toKey: "note-1" },
		],
	},
	{
		id: "builtin-devweb-firefox-mobile",
		name: "Dev Web (Firefox isolado + Mobile)",
		description: "Terminal, Firefox em perfil isolado e preview móvel 390×844 conectados.",
		scope: "global",
		createdAt: "2026-12-29T00:00:00.000Z",
		nodes: [
			{
				templateKey: "term-1",
				kind: "terminal",
				name: "Dev Server",
				preset: "shell",
				command: "",
				x: 0,
				y: 0,
				width: 520,
				height: 480,
				zIndex: 1,
				accent: "#34d399",
			},
			{
				templateKey: "ff-1",
				kind: "portal",
				name: "Firefox",
				url: "about:blank",
				linuxApp: {
					command: "firefox",
					preset: "Firefox",
					width: 1280,
					height: 720,
					isolatedProfile: true,
				},
				x: 550,
				y: 0,
				width: 680,
				height: 480,
				zIndex: 2,
				accent: "#fb923c",
			},
			{
				templateKey: "mob-1",
				kind: "portal",
				name: "Mobile 390×844",
				url: "http://localhost:3000",
				x: 1260,
				y: 0,
				width: 390,
				height: 480,
				zIndex: 3,
				accent: "#60a5fa",
			},
		],
		edges: [
			{ fromKey: "term-1", toKey: "ff-1" },
			{ fromKey: "term-1", toKey: "mob-1" },
		],
	},
	{
		id: "builtin-foco-spotify-web",
		name: "Foco & Música (Terminal + Spotify Web)",
		description: "Terminal, Spotify Web nativo (60 FPS sem VNC) e nota rápida de sessão.",
		scope: "global",
		createdAt: "2026-12-29T00:00:00.000Z",
		nodes: [
			{
				templateKey: "term-1",
				kind: "terminal",
				name: "Terminal",
				preset: "shell",
				command: "",
				x: 0,
				y: 0,
				width: 660,
				height: 460,
				zIndex: 1,
				accent: "#38bdf8",
			},
			{
				templateKey: "spot-1",
				kind: "portal",
				name: "Spotify Web",
				url: "https://open.spotify.com",
				x: 690,
				y: 0,
				width: 540,
				height: 460,
				zIndex: 2,
				accent: "#22c55e",
			},
			{
				templateKey: "note-1",
				kind: "note",
				name: "Notas da Sessão",
				content: "# Foco de hoje\n\n- \n",
				locked: false,
				x: 1260,
				y: 0,
				width: 340,
				height: 460,
				zIndex: 3,
				accent: "#38bdf8",
			},
		],
		edges: [{ fromKey: "term-1", toKey: "note-1" }],
	},
];

/**
 * Modelos prontos de 1 clique com Apps Linux embutidos e Portal Web nativo.
 * Não alteram o estado salvo até o usuário clicar em "Aplicar".
 */
export const BUILTIN_LINUX_PARTITURAS: readonly Partitura[] =
	BUILTIN_LIST as unknown as readonly Partitura[];

export function applyBuiltinPartituraToState(
	state: AppState,
	workspaceId: string,
	preset: Partitura,
	generateId: (prefix: string) => string = (prefix) =>
		`${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
): AppState {
	const ws = state.workspaces.find((w) => w.id === workspaceId);
	if (!ws) return state;

	const { nodes, edges, bands } = instantiatePartitura(preset, ws, generateId);
	const now = new Date().toISOString();

	return {
		...state,
		workspaces: state.workspaces.map((item) =>
			item.id === workspaceId
				? {
						...item,
						nodes: [...item.nodes, ...nodes],
						edges: [...item.edges, ...edges],
						bands: [...(item.bands ?? []), ...bands],
						updatedAt: now,
					}
				: item,
		),
	};
}
