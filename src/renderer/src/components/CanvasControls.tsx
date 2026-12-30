import { useRef, useState } from "react";
import {
	Activity,
	Columns3,
	Copy,
	Grid2X2,
	Hand,
	Layers,
	Lock,
	Magnet,
	Maximize2,
	Palette,
	Redo2,
	RotateCcw,
	ScanSearch,
	Undo2,
	Unlock,
	ZoomIn,
} from "lucide-react";
import {
	CANVAS_PREF_KEYS,
	safeReadStorageJson,
	safeWriteStorage,
} from "../../../shared/preferences.ts";
import type { CanvasNode } from "../../../shared/types.ts";
import { ModalDialog } from "./ModalDialog.tsx";
import "./CanvasControls.css";

export type Mode = "assist" | "free" | "grid";
export type ControlsTab = "layout" | "zoom" | "memory" | "appearance";

export const ACCENT_SWATCHES = [
	{ label: "Azul", value: "#80baff" },
	{ label: "Esmeralda", value: "#34d399" },
	{ label: "Lavanda", value: "#a78bfa" },
	{ label: "Âmbar", value: "#f59e0b" },
	{ label: "Rosa", value: "#f472b6" },
] as const;

export const GRID_GAP_OPTIONS = [16, 28, 48] as const;
export const AUTO_SLEEP_OPTIONS = [0, 15, 30, 60] as const;
export const AGENT_SLEEP_OPTIONS = [0, 30, 60, 120] as const;

export const defaults = {
	mode: "assist" as Mode,
	snap: true,
	guides: true,
	split: true,
	hide: false,
	scale: 100,
	tone: "Grafite",
	color: "#80baff",
	topX: 0,
	topY: 0,
	bottomX: 0,
	bottomY: 0,
	lodEnabled: true,
	lodThreshold: 72,
	liteMode: false,
	gridGap: 28,
	autoSleepMinutes: 0,
	/** Agentes parados entram em repouso e retomam a conversa ao abrir o card. */
	agentSleepMinutes: 60,
	lowMemoryAlert: true,
	sharedPortalSession: false,
};
export type Preferences = typeof defaults;

export function useCanvasPreferences() {
	const [prefs, set] = useState<Preferences>(() => {
		const saved = safeReadStorageJson<Partial<Preferences>>(
			window.localStorage,
			CANVAS_PREF_KEYS.layout,
			{},
		);
		return { ...defaults, ...(typeof saved === "object" && saved !== null ? saved : {}) };
	});
	function update(patch: Partial<Preferences>) {
		set((current) => {
			const next = { ...current, ...patch };
			safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.layout, JSON.stringify(next));
			return next;
		});
	}
	function reset() {
		const next = { ...defaults };
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.layout, JSON.stringify(next));
		set(next);
	}
	return { prefs, update, reset };
}

const modes = [
	["assist", "Assistido", Magnet, "Evita sobreposições ao soltar."],
	["free", "Livre", Hand, "Posicione e sobreponha à vontade."],
	["grid", "Grade", Grid2X2, "Distribui os cards em linhas e colunas."],
	["focus", "Foco", Maximize2, "Amplia o card atual. Esc para voltar."],
] as const;

const tabs: ReadonlyArray<{ id: ControlsTab; label: string; Icon: typeof Grid2X2 }> = [
	{ id: "layout", label: "Layout", Icon: Grid2X2 },
	{ id: "zoom", label: "Zoom & Nitidez", Icon: ZoomIn },
	{ id: "memory", label: "Memória", Icon: Activity },
	{ id: "appearance", label: "Aparência", Icon: Palette },
];

export interface CanvasControlsProps {
	prefs: Preferences;
	update: (patch: Partial<Preferences>) => void;
	onResetPrefs?: () => void;
	node: CanvasNode | null;
	close: () => void;
	mode: (name: Mode) => void;
	focus: (() => void) | undefined;
	limits: [number, number];
	limit: (range: [number, number]) => void;
	undo?: () => void;
	redo?: () => void;
	lock: () => void;
	duplicate: () => void;
	layouts: () => void;
	group?: (name: string) => void;
	grid: boolean;
	toggleGrid: () => void;
	font: number;
	changeFont: (value: number | undefined) => void;
	globalFont: number;
	changeGlobalFont: (value: number) => void;
	showMinimap: boolean;
	toggleMinimap: () => void;
	showComposer: boolean;
	toggleComposer: () => void;
	onFitAll: () => void;
	onResetZoom: () => void;
	onArrangeColumns: () => void;
	onArrangeTwoByTwo: () => void;
	canArrange: boolean;
}

export function CanvasControls({
	prefs,
	update,
	onResetPrefs,
	node,
	close,
	mode,
	focus,
	limits,
	limit,
	undo,
	redo,
	lock,
	duplicate,
	layouts,
	group,
	grid,
	toggleGrid,
	font,
	changeFont,
	globalFont,
	changeGlobalFont,
	showMinimap,
	toggleMinimap,
	showComposer,
	toggleComposer,
	onFitAll,
	onResetZoom,
	onArrangeColumns,
	onArrangeTwoByTwo,
	canArrange,
}: CanvasControlsProps) {
	const [name, setName] = useState("");
	const [activeTab, setActiveTab] = useState<ControlsTab>("layout");
	const [resetDone, setResetDone] = useState(false);
	const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

	const isDefaultPrefs = (Object.keys(defaults) as Array<keyof Preferences>).every(
		(key) => prefs[key] === defaults[key],
	);
	const lodEnabled = prefs.lodEnabled !== false;
	const lodThreshold = prefs.lodThreshold ?? defaults.lodThreshold;
	const gridGap = prefs.gridGap ?? defaults.gridGap;
	const isAssist = prefs.mode === "assist";

	const handleTabKeyDown = (event: React.KeyboardEvent, index: number) => {
		if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
		event.preventDefault();
		const nextIndex =
			event.key === "Home"
				? 0
				: event.key === "End"
					? tabs.length - 1
					: event.key === "ArrowRight"
						? (index + 1) % tabs.length
						: (index - 1 + tabs.length) % tabs.length;
		setActiveTab(tabs[nextIndex]!.id);
		tabRefs.current[nextIndex]?.focus();
	};

	const handleReset = () => {
		if (onResetPrefs) onResetPrefs();
		else update(defaults);
		setResetDone(true);
		window.setTimeout(() => setResetDone(false), 1800);
	};

	return (
		<ModalDialog
			open
			title="Organização do canvas"
			size="lg"
			onClose={close}
			onRequestClose={close}
			footer={
				<div className="layout-footer">
					<button
						type="button"
						className="btn ghost layout-reset-btn"
						disabled={isDefaultPrefs && !resetDone}
						onClick={handleReset}
					>
						<RotateCcw size={14} aria-hidden="true" />
						{resetDone ? "Padrões restaurados" : "Restaurar padrões"}
					</button>
					<button type="button" className="btn accent" onClick={close}>
						Concluir
					</button>
				</div>
			}
		>
			<div className="layout-controls">
				<div className="layout-tabs" role="tablist" aria-label="Categorias de organização">
					{tabs.map(({ id, label, Icon }, index) => (
						<button
							key={id}
							ref={(el) => {
								tabRefs.current[index] = el;
							}}
							id={`layout-tab-${id}`}
							type="button"
							role="tab"
							aria-selected={activeTab === id}
							aria-controls={`layout-panel-${id}`}
							tabIndex={activeTab === id ? 0 : -1}
							className="layout-tab"
							onClick={() => setActiveTab(id)}
							onKeyDown={(e) => handleTabKeyDown(e, index)}
						>
							<Icon size={15} aria-hidden="true" />
							<span>{label}</span>
						</button>
					))}
				</div>

				{activeTab === "layout" && (
					<div
						id="layout-panel-layout"
						role="tabpanel"
						aria-labelledby="layout-tab-layout"
						className="layout-panel"
					>
						<div className="layout-modes">
							{modes.map(([key, title, Icon, hint]) => {
								const disabled = key === "focus" && !focus;
								return (
									<button
										type="button"
										key={key}
										aria-pressed={prefs.mode === key}
										disabled={disabled}
										title={disabled ? "Selecione um card no canvas para focar" : undefined}
										onClick={() => (key === "focus" ? focus?.() : mode(key))}
									>
										<Icon size={18} aria-hidden="true" />
										<strong>{title}</strong>
										<small>{disabled ? "Selecione um card para focar." : hint}</small>
									</button>
								);
							})}
						</div>

						<section className="layout-section">
							<h3>Ações rápidas</h3>
							<div className="layout-actions">
								<button type="button" disabled={!undo} onClick={undo}>
									<Undo2 aria-hidden="true" /> Desfazer
								</button>
								<button type="button" disabled={!redo} onClick={redo}>
									<Redo2 aria-hidden="true" /> Refazer
								</button>
								<button type="button" onClick={layouts}>
									<Layers aria-hidden="true" /> Partituras
								</button>
							</div>
							<div className="layout-actions">
								<button type="button" disabled={!canArrange} onClick={onFitAll}>
									<ScanSearch aria-hidden="true" /> Enquadrar tudo
								</button>
								<button type="button" onClick={onResetZoom}>
									<ZoomIn aria-hidden="true" /> Zoom 100%
								</button>
								<button type="button" disabled={!canArrange} onClick={onArrangeColumns}>
									<Columns3 aria-hidden="true" /> Colunas
								</button>
								<button type="button" disabled={!canArrange} onClick={onArrangeTwoByTwo}>
									<Grid2X2 aria-hidden="true" /> Grade 2×2
								</button>
							</div>
							<div className="layout-inline-row">
								<span className="layout-row-label">Espaçamento da grade</span>
								<div className="layout-segmented" role="group" aria-label="Espaçamento da grade">
									{GRID_GAP_OPTIONS.map((gap) => (
										<button
											type="button"
											key={gap}
											aria-pressed={gridGap === gap}
											onClick={() => update({ gridGap: gap })}
										>
											{gap} px
										</button>
									))}
								</div>
							</div>
						</section>

						{node && (
							<section className="layout-section">
								<h3>Card selecionado: {node.name}</h3>
								<div className="layout-actions">
									<button type="button" onClick={lock}>
										{node.positionLocked ? (
											<Unlock aria-hidden="true" />
										) : (
											<Lock aria-hidden="true" />
										)}
										{node.positionLocked ? "Desbloquear posição" : "Bloquear posição"}
									</button>
									{node.kind === "terminal" && (
										<button type="button" onClick={duplicate}>
											<Copy aria-hidden="true" /> Duplicar terminal
										</button>
									)}
								</div>
								{node.kind === "terminal" && (
									<label className="layout-range-row">
										<span>Fonte deste terminal</span>
										<input
											type="range"
											min="10"
											max="32"
											value={font}
											onChange={(e) => changeFont(+e.target.value)}
										/>
										<output>{font} px</output>
										<button
											type="button"
											className="layout-mini-icon-btn"
											aria-label="Usar fonte global"
											title="Usar fonte global"
											onClick={() => changeFont(undefined)}
										>
											<RotateCcw aria-hidden="true" />
										</button>
									</label>
								)}
							</section>
						)}

						{group && (
							<section className="layout-section">
								<h3>Agrupar seleção</h3>
								<form
									onSubmit={(e) => {
										e.preventDefault();
										if (name.trim()) group(name.trim());
									}}
								>
									<input
										className="orq-input"
										required
										aria-label="Nome do projeto"
										placeholder="Nome do projeto"
										value={name}
										onChange={(e) => setName(e.target.value)}
									/>
									<button type="submit">Agrupar seleção</button>
								</form>
							</section>
						)}
					</div>
				)}

				{activeTab === "zoom" && (
					<div
						id="layout-panel-zoom"
						role="tabpanel"
						aria-labelledby="layout-tab-zoom"
						className="layout-panel"
					>
						<section className="layout-section">
							<div className="layout-section-head">
								<h3>Movimento e encaixe</h3>
								{!isAssist && (
									<span className="layout-hint">
										Disponível no modo Assistido ·{" "}
										<button
											type="button"
											className="layout-link-btn"
											onClick={() => mode("assist")}
										>
											Ativar
										</button>
									</span>
								)}
							</div>
							<div className="layout-checks-grid">
								<label>
									<input type="checkbox" checked={grid} onChange={toggleGrid} />
									<span>Grade de pontos</span>
								</label>
								{(
									[
										["snap", "Alinhamento magnético"],
										["guides", "Linhas-guia"],
										["split", "Dividir tela ao arrastar até a borda"],
									] as const
								).map(([key, label]) => (
									<label key={key} className={!isAssist ? "is-disabled" : undefined}>
										<input
											type="checkbox"
											disabled={!isAssist}
											checked={isAssist && prefs[key]}
											onChange={() => update({ [key]: !prefs[key] })}
										/>
										<span>{label}</span>
									</label>
								))}
							</div>
						</section>

						<section className="layout-section">
							<h3>Limites de zoom</h3>
							{limits.map((value, i) => (
								<label key={i} className="layout-range-row">
									<span>{i ? "Zoom máximo" : "Zoom mínimo"}</span>
									<input
										type="range"
										min={i ? 100 : 25}
										max={i ? 200 : 100}
										step="5"
										value={Math.round(value * 100)}
										onChange={(e) => {
											const next = +e.target.value / 100;
											limit(
												i
													? [Math.min(limits[0], next), next]
													: [next, Math.max(limits[1], next)],
											);
										}}
									/>
									<output>{Math.round(value * 100)}%</output>
								</label>
							))}
						</section>

						<section className="layout-section">
							<h3>Nitidez e desempenho</h3>
							<label>
								<input
									type="checkbox"
									checked={lodEnabled}
									onChange={() => update({ lodEnabled: !lodEnabled })}
								/>
								<span>Rótulos legíveis no zoom longe (LOD)</span>
							</label>
							<label className={`layout-range-row ${!lodEnabled ? "is-disabled" : ""}`}>
								<span>Limiar do zoom longe</span>
								<input
									type="range"
									min="50"
									max="85"
									step="1"
									disabled={!lodEnabled}
									value={lodThreshold}
									onChange={(e) => update({ lodThreshold: +e.target.value })}
								/>
								<output>{lodThreshold}%</output>
							</label>
							{!lodEnabled && (
								<p className="layout-hint">
									Ative os rótulos acima para ajustar quando eles aparecem.
								</p>
							)}
							<div className="layout-checks-grid">
								<label>
									<input type="checkbox" checked={showMinimap} onChange={toggleMinimap} />
									<span>Mostrar minimapa</span>
								</label>
								<label>
									<input
										type="checkbox"
										checked={Boolean(prefs.liteMode)}
										onChange={() => update({ liteMode: !prefs.liteMode })}
									/>
									<span>Modo leve (menos sombras/blur e scrollback 2k)</span>
								</label>
							</div>
						</section>
					</div>
				)}

				{activeTab === "memory" && (
					<div
						id="layout-panel-memory"
						role="tabpanel"
						aria-labelledby="layout-tab-memory"
						className="layout-panel"
					>
						<section className="layout-section">
							<h3>Economia automática (11 GiB RAM)</h3>
							<div className="layout-inline-row">
								<span className="layout-row-label">Descarregar andares após</span>
								<div className="layout-segmented" role="group" aria-label="Tempo para descarregar andares inativos">
									{AUTO_SLEEP_OPTIONS.map((mins) => (
										<button
											type="button"
											key={mins}
											aria-pressed={(prefs.autoSleepMinutes ?? 0) === mins}
											onClick={() => update({ autoSleepMinutes: mins })}
										>
											{mins === 0 ? "Off" : `${mins}m`}
										</button>
									))}
								</div>
							</div>
							<div className="layout-inline-row">
								<span className="layout-row-label">Repousar agentes após</span>
								<div className="layout-segmented" role="group" aria-label="Tempo parado até o agente repousar">
									{AGENT_SLEEP_OPTIONS.map((mins) => (
										<button
											type="button"
											key={mins}
											aria-pressed={prefs.agentSleepMinutes === mins}
											onClick={() => update({ agentSleepMinutes: mins })}
										>
											{mins === 0 ? "Off" : `${mins}m`}
										</button>
									))}
								</div>
							</div>
							<div className="layout-checks-grid">
								<label>
									<input
										type="checkbox"
										checked={prefs.lowMemoryAlert !== false}
										onChange={() => update({ lowMemoryAlert: prefs.lowMemoryAlert === false })}
									/>
									<span>Alertar RAM livre &lt; 1,5 GiB</span>
								</label>
								<label>
									<input
										type="checkbox"
										checked={Boolean(prefs.sharedPortalSession)}
										onChange={() => update({ sharedPortalSession: !prefs.sharedPortalSession })}
									/>
									<span>Sessão compartilhada nos portais</span>
								</label>
							</div>
							<p className="layout-hint">
								Um agente em repouso libera a RAM e retoma a conversa ao abrir o card.
								Terminais no Modo leve usam scrollback de 2.000 linhas (5.000 no padrão).
								O Electron limita processos renderer (máx. 6) e cache em disco (64 MiB).
							</p>
						</section>
					</div>
				)}

				{activeTab === "appearance" && (
					<div
						id="layout-panel-appearance"
						role="tabpanel"
						aria-labelledby="layout-tab-appearance"
						className="layout-panel"
					>
						<section className="layout-section">
							<h3>Interface e cores</h3>
							<label className="layout-range-row">
								<span>Escala da interface</span>
								<input
									type="range"
									value={prefs.scale}
									min={85}
									max={130}
									step={5}
									onChange={(e) => update({ scale: +e.target.value })}
								/>
								<output>{prefs.scale}%</output>
							</label>
							<div className="layout-inline-row">
								<span className="layout-row-label">Tom do canvas</span>
								<div className="layout-segmented" role="group" aria-label="Tom do canvas">
									{["Grafite", "Marinho", "Ameixa"].map((tone) => (
										<button
											type="button"
											key={tone}
											aria-pressed={prefs.tone === tone}
											onClick={() => update({ tone })}
										>
											{tone}
										</button>
									))}
								</div>
							</div>
							<div className="layout-inline-row">
								<span className="layout-row-label">Cor de destaque</span>
								<div className="layout-swatches" role="group" aria-label="Cores rápidas de destaque">
									{ACCENT_SWATCHES.map((swatch) => (
										<button
											type="button"
											key={swatch.value}
											className="layout-swatch"
											aria-label={`Usar cor ${swatch.label}`}
											aria-pressed={prefs.color.toLowerCase() === swatch.value}
											title={`${swatch.label} (${swatch.value})`}
											style={{ backgroundColor: swatch.value }}
											onClick={() => update({ color: swatch.value })}
										/>
									))}
									<label className="layout-color-picker" title="Escolher cor personalizada">
										<input
											type="color"
											aria-label="Cor de destaque personalizada"
											value={prefs.color}
											onChange={(e) => update({ color: e.target.value })}
										/>
									</label>
								</div>
							</div>
						</section>

						<section className="layout-section">
							<h3>Terminais e barras</h3>
							<label className="layout-range-row">
								<span>Fonte global do terminal</span>
								<input
									type="range"
									min="10"
									max="22"
									step="1"
									value={globalFont}
									onChange={(e) => changeGlobalFont(+e.target.value)}
								/>
								<output>{globalFont} px</output>
							</label>
							<div className="layout-checks-grid">
								<label>
									<input
										type="checkbox"
										checked={prefs.hide}
										onChange={() => update({ hide: !prefs.hide })}
									/>
									<span>Ocultar barras inativas</span>
								</label>
								<label>
									<input type="checkbox" checked={showComposer} onChange={toggleComposer} />
									<span>Mostrar barra de mensagem</span>
								</label>
							</div>
							<div className="layout-actions">
								<button
									type="button"
									disabled={
										prefs.topX === 0 &&
										prefs.topY === 0 &&
										prefs.bottomX === 0 &&
										prefs.bottomY === 0
									}
									onClick={() => update({ topX: 0, topY: 0, bottomX: 0, bottomY: 0 })}
								>
									<RotateCcw aria-hidden="true" /> Repor posição das barras
								</button>
							</div>
						</section>
					</div>
				)}
			</div>
		</ModalDialog>
	);
}
