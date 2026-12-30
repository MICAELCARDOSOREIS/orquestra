import { useState } from "react";
import {
	AppWindow,
	Check,
	Globe,
	Smartphone,
	Sparkles,
	Star,
	Terminal as TerminalIcon,
	X,
} from "lucide-react";
import {
	type LinuxAppHistoryEntry,
	loadLinuxAppHistory,
	recordLinuxAppHistory,
	removeLinuxAppHistory,
	toggleLinuxAppFavorite,
} from "./linux-app-history.ts";
import type {
	CanvasNode,
	LinuxAppConfig,
	LinuxAppDependencyStatus,
	TerminalNode,
	TerminalOptions,
	TerminalPreset,
} from "../../../../shared/types.ts";
import { ModalDialog } from "../ModalDialog.tsx";
import { plural } from "../../shared/ui-format.ts";
import { renderPresetIcon } from "./canvas-helpers.tsx";

interface LinuxAppModalProps {
	open: boolean;
	linuxAppCmd: string;
	linuxAppName: string;
	linuxAppDeps: LinuxAppDependencyStatus | null;
	stageSize: { width: number; height: number };
	onChangeCmd: (cmd: string) => void;
	onChangeName: (name: string) => void;
	onClose: () => void;
	onAddPortal: (
		url: string,
		container: { width: number; height: number },
		mode?: "mobile" | "android" | "linux",
		simulatorId?: string,
		linuxApp?: LinuxAppConfig,
		portalName?: string,
	) => void;
}

const RESOLUTION_PRESETS: ReadonlyArray<{ label: string; width: number; height: number }> = [
	{ label: "1280×720", width: 1280, height: 720 },
	{ label: "1600×900", width: 1600, height: 900 },
	{ label: "1920×1080", width: 1920, height: 1080 },
	{ label: "1024×640", width: 1024, height: 640 },
	{ label: "390×844", width: 390, height: 844 },
];

const SINGLETON_APP_RE = /\b(?:spotify|firefox|chromium|google-chrome|chrome|brave)\b/i;

export function LinuxAppModal({
	open,
	linuxAppCmd,
	linuxAppName,
	linuxAppDeps,
	stageSize,
	onChangeCmd,
	onChangeName,
	onClose,
	onAddPortal,
}: LinuxAppModalProps) {
	const [resolution, setResolution] = useState<{ width: number; height: number }>({
		width: 1280,
		height: 720,
	});
	const [isolatedProfile, setIsolatedProfile] = useState(false);
	const [history, setHistory] = useState<LinuxAppHistoryEntry[]>(() => loadLinuxAppHistory());

	return (
		<ModalDialog
			open={open}
			size="md"
			title="Abrir app Linux dentro do Orquestra"
			ariaLabel="Abrir app Linux embutido"
			closeLabel="Fechar app Linux"
			icon={<AppWindow size={17} />}
			onRequestClose={onClose}
			onClose={onClose}
			autoFocusSelector="#linux-app-cmd-modal"
		>
			<form
				className="orq-form-card"
				onSubmit={(e) => {
					e.preventDefault();
					const cmd = linuxAppCmd.trim();
					if (!cmd) return;
					const presetMatch = linuxAppDeps?.presets.find((p) => p.command === cmd);
					const resolvedName =
						linuxAppName.trim() || presetMatch?.label || cmd.split(/\s+/)[0];
					setHistory(
						recordLinuxAppHistory({
							command: cmd,
							name: resolvedName,
							width: resolution.width,
							height: resolution.height,
							...(isolatedProfile ? { isolatedProfile: true } : {}),
						}),
					);
					onAddPortal(
						"about:blank",
						stageSize,
						"linux",
						undefined,
						{
							command: cmd,
							preset: presetMatch?.label,
							width: resolution.width,
							height: resolution.height,
							...(isolatedProfile ? { isolatedProfile: true } : {}),
						},
						resolvedName,
					);
					onChangeName("");
					setIsolatedProfile(false);
					onClose();
				}}
			>
				{linuxAppDeps && !linuxAppDeps.ok && (
					<div className="orq-alert orq-alert-warning" role="status">
						<span className="orq-alert-text">
							Para abrir apps sem janela externa no Niri, instale:{" "}
							<code>{linuxAppDeps.installCommand ?? "sudo pacman -S labwc wayvnc"}</code>
						</span>
					</div>
				)}
				{linuxAppDeps && linuxAppDeps.presets.length > 0 && (
					<div className="orq-field">
						<span className="orq-field-label">Atalhos rápidos</span>
						<div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
							{linuxAppDeps.presets.map((preset) => (
								<button
									key={preset.id}
									type="button"
									className={`btn ${linuxAppCmd === preset.command ? "accent" : ""}`}
									onClick={() => {
										onChangeCmd(preset.command);
										onChangeName(preset.label);
										if (SINGLETON_APP_RE.test(preset.command)) {
											setIsolatedProfile(true);
										}
									}}
									title={
										preset.installed
											? `Detectado: ${preset.command}`
											: `Não encontrado no PATH (${preset.command})`
									}
								>
									{preset.label}
									{!preset.installed ? " · não instalado" : ""}
								</button>
							))}
						</div>
					</div>
				)}
				<div className="orq-field">
					<label className="orq-field-label" htmlFor="linux-app-cmd-modal">
						Comando ou aplicativo
					</label>
					<input
						id="linux-app-cmd-modal"
						type="text"
						className="orq-input orq-input-mono"
						spellCheck={false}
						placeholder="spotify, blender, godot, firefox…"
						value={linuxAppCmd}
						data-autofocus
						onChange={(e) => onChangeCmd(e.target.value)}
					/>
					<span className="orq-field-hint">
						Abre em sessão Wayland/Xwayland isolada (sem janela externa no Niri), mantendo o áudio
						no sistema.
					</span>
				</div>
				<div className="orq-field">
					<label className="orq-field-label" htmlFor="linux-app-name-modal">
						Nome do card (opcional)
					</label>
					<input
						id="linux-app-name-modal"
						type="text"
						className="orq-input"
						placeholder="Ex.: Spotify, Blender cena 1…"
						value={linuxAppName}
						onChange={(e) => onChangeName(e.target.value)}
					/>
				</div>
				{history.length > 0 && (
					<div className="orq-field">
						<span className="orq-field-label">Favoritos e recentes</span>
						<div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
							{history.map((entry) => (
								<div
									key={entry.command}
									style={{ display: "inline-flex", alignItems: "center", gap: 2 }}
								>
									<button
										type="button"
										className={`btn btn-sm ${linuxAppCmd === entry.command ? "accent" : ""}`}
										onClick={() => {
											onChangeCmd(entry.command);
											if (entry.name) onChangeName(entry.name);
											setResolution({ width: entry.width, height: entry.height });
											setIsolatedProfile(Boolean(entry.isolatedProfile));
										}}
										title={`${entry.command} (${entry.width}×${entry.height}${entry.isolatedProfile ? " · isolado" : ""})`}
									>
										{entry.favorite ? "★ " : ""}
										{entry.name || entry.command.split(/\s+/)[0]}
									</button>
									<button
										type="button"
										className="btn btn-sm"
										aria-label={
											entry.favorite
												? `Remover ${entry.command} dos favoritos`
												: `Favoritar ${entry.command}`
										}
										title={entry.favorite ? "Desfavoritar" : "Fixar como favorito"}
										onClick={() => setHistory(toggleLinuxAppFavorite(entry.command))}
									>
										<Star
											size={11}
											fill={entry.favorite ? "currentColor" : "none"}
											aria-hidden="true"
										/>
									</button>
									<button
										type="button"
										className="btn btn-sm"
										aria-label={`Remover ${entry.command} do histórico`}
										title="Remover do histórico"
										onClick={() => setHistory(removeLinuxAppHistory(entry.command))}
									>
										<X size={11} aria-hidden="true" />
									</button>
								</div>
							))}
						</div>
					</div>
				)}
				<div className="orq-field">
					<span className="orq-field-label">Resolução inicial</span>
					<div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
						{RESOLUTION_PRESETS.map((preset) => {
							const active =
								resolution.width === preset.width && resolution.height === preset.height;
							return (
								<button
									key={preset.label}
									type="button"
									className={`btn ${active ? "accent" : ""}`}
									aria-pressed={active}
									onClick={() =>
										setResolution({ width: preset.width, height: preset.height })
									}
								>
									{preset.label}
								</button>
							);
						})}
					</div>
				</div>
				<div className="orq-field">
					<label
						htmlFor="linux-app-isolated-modal"
						style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}
					>
						<input
							id="linux-app-isolated-modal"
							type="checkbox"
							checked={isolatedProfile}
							onChange={(e) => setIsolatedProfile(e.target.checked)}
						/>
						<span className="orq-field-label" style={{ margin: 0 }}>
							Perfil isolado (evita conflito com outra instância aberta fora do Orquestra)
						</span>
					</label>
					<span className="orq-field-hint">
						Útil para Spotify, Chrome, Chromium, Brave, Firefox e VS Code.
					</span>
				</div>
				<div className="orq-form-actions">
					<button type="button" className="btn" onClick={onClose}>
						Cancelar
					</button>
					<button type="submit" className="btn accent" disabled={!linuxAppCmd.trim()}>
						Abrir dentro do Orquestra
					</button>
				</div>
			</form>
		</ModalDialog>
	);
}

interface PortalWebModalProps {
	open: boolean;
	mobilePortal: boolean;
	portalUrl: string;
	stageSize: { width: number; height: number };
	onChangeUrl: (url: string) => void;
	onClose: () => void;
	onAddPortal: (
		url: string,
		container: { width: number; height: number },
		mode?: "mobile" | "android" | "linux",
	) => void;
}

export function PortalWebModal({
	open,
	mobilePortal,
	portalUrl,
	stageSize,
	onChangeUrl,
	onClose,
	onAddPortal,
}: PortalWebModalProps) {
	return (
		<ModalDialog
			open={open}
			size="sm"
			title={mobilePortal ? "Portal móvel · 390 × 844" : "Abrir portal web"}
			ariaLabel="Novo portal web"
			closeLabel="Fechar novo portal"
			icon={mobilePortal ? <Smartphone size={17} /> : <Globe size={17} />}
			onRequestClose={onClose}
			onClose={onClose}
			autoFocusSelector="#portal-url-modal"
		>
			<form
				className="orq-form-card"
				onSubmit={(e) => {
					e.preventDefault();
					onAddPortal(
						portalUrl.trim() || "https://example.com",
						stageSize,
						mobilePortal ? "mobile" : undefined,
					);
					onClose();
				}}
			>
				<div className="orq-field">
					<label className="orq-field-label" htmlFor="portal-url-modal">
						URL
					</label>
					<input
						id="portal-url-modal"
						name="portalUrl"
						type="text"
						inputMode="url"
						className="orq-input orq-input-mono"
						spellCheck={false}
						placeholder="http://localhost:3000 ou https://..."
						value={portalUrl}
						data-autofocus
						onChange={(e) => onChangeUrl(e.target.value)}
					/>
				</div>
				<div className="orq-form-actions">
					<button type="button" className="btn" onClick={onClose}>
						Cancelar
					</button>
					<button type="submit" className="btn accent">
						Abrir portal
					</button>
				</div>
			</form>
		</ModalDialog>
	);
}

interface ConfirmCloseCardModalProps {
	node: CanvasNode | null;
	onCancel: () => void;
	onConfirm: (id: string) => void;
}

export function ConfirmCloseCardModal({
	node,
	onCancel,
	onConfirm,
}: ConfirmCloseCardModalProps) {
	return (
		<ModalDialog
			open={Boolean(node)}
			size="sm"
			title={node ? `Fechar “${node.name}”?` : ""}
			ariaLabel="Confirmar remoção do card"
			closeLabel="Cancelar remoção"
			onRequestClose={onCancel}
			onClose={onCancel}
			autoFocusSelector="button[data-cancel-close]"
		>
			{node && (
				<>
					<p style={{ color: "var(--text-secondary)", margin: 0, lineHeight: 1.55 }}>
						{node.kind === "terminal"
							? "A sessão PTY deste terminal será encerrada imediatamente."
							: "Este portal será fechado e desconectado dos cabos no canvas."}
					</p>
					<div className="orq-form-actions">
						<button type="button" className="btn" data-cancel-close onClick={onCancel}>
							Cancelar
						</button>
						<button
							type="button"
							className="btn danger"
							onClick={() => onConfirm(node.id)}
						>
							Remover card
						</button>
					</div>
				</>
			)}
		</ModalDialog>
	);
}

interface ConfirmBatchDeleteModalProps {
	open: boolean;
	count: number;
	onCancel: () => void;
	onConfirm: () => void;
}

export function ConfirmBatchDeleteModal({
	open,
	count,
	onCancel,
	onConfirm,
}: ConfirmBatchDeleteModalProps) {
	return (
		<ModalDialog
			open={open}
			size="sm"
			title={`Remover ${plural(count, "card", "cards")}?`}
			ariaLabel="Confirmar remoção em lote"
			closeLabel="Cancelar remoção em lote"
			onRequestClose={onCancel}
			onClose={onCancel}
			autoFocusSelector="button[data-cancel-batch]"
		>
			<p style={{ color: "var(--text-secondary)", margin: 0, lineHeight: 1.55 }}>
				Todos os {plural(count, "card selecionado", "cards selecionados")} serão fechados e
				desconectados. Sessões PTY abertas serão encerradas.
			</p>
			<div className="orq-form-actions">
				<button type="button" className="btn" data-cancel-batch onClick={onCancel}>
					Cancelar
				</button>
				<button type="button" className="btn danger" onClick={onConfirm}>
					Remover {plural(count, "card", "cards")}
				</button>
			</div>
		</ModalDialog>
	);
}

export function NewTerminal({
	duplicate,
	primaryCli,
	presets,
	directory,
	remote,
	close,
	create,
}: {
	duplicate?: TerminalNode;
	primaryCli?: TerminalPreset;
	presets: readonly TerminalPreset[];
	directory: string;
	remote: boolean;
	close: () => void;
	create: (id: string, command: string, options: TerminalOptions) => void;
}) {
	const [tab, setTab] = useState("Detalhes");
	const [name, setName] = useState(duplicate ? duplicate.name + " · cópia" : "");
	const [command, setCommand] = useState(duplicate?.command ?? primaryCli?.command ?? "");
	const [cwd, setCwd] = useState(duplicate?.cwd ?? "");
	const [accent, setAccent] = useState(duplicate?.accent ?? primaryCli?.accent ?? "#60a5fa");
	const [monitor, setMonitor] = useState(duplicate ? !!duplicate.monitorActivity : true);
	const [maestro, setMaestro] = useState(duplicate ? !!duplicate.maestro : !!primaryCli?.maestro);
	const [preset, setPreset] = useState<TerminalPreset | undefined>(
		duplicate
			? presets.find((p) => p.id === duplicate.preset && p.command === duplicate.command)
			: primaryCli,
	);
	const [error, setError] = useState("");
	function choose(item: TerminalPreset) {
		setPreset(item);
		setCommand(item.command || "");
		setAccent(item.accent || "#60a5fa");
		setMaestro(!!item.maestro);
	}
	return (
		<ModalDialog
			open
			icon={<TerminalIcon size={18} />}
			title="Novo Terminal"
			onRequestClose={close}
			onClose={close}
			autoFocusSelector="#terminal-name"
			closeLabel="Fechar novo terminal"
			footer={
				<>
					<button type="button" className="btn" onClick={close}>
						Cancelar
					</button>
					<button type="submit" form="new-terminal" className="btn accent">
						Criar terminal
					</button>
				</>
			}
		>
			<form
				id="new-terminal"
				onSubmit={(event) => {
					event.preventDefault();
					create(preset?.id ?? (command.trim() ? "custom" : "shell"), command.trim(), {
						...(name.trim() && { name: name.trim() }),
						cwd: cwd.trim() || undefined,
						accent,
						maestro,
						monitorActivity: monitor,
						...(duplicate && command === duplicate.command
							? {
									terminalFont: duplicate.terminalFont,
									account: duplicate.account,
									roleId: duplicate.roleId,
									chatMode: duplicate.chatMode,
								}
							: {}),
					});
					close();
				}}
			>
				{tab !== "Agente" && (
					<div className="nt-presets" role="group" aria-label="Início rápido">
						{presets
							.filter((item) => item.quickStart !== false)
							.map((item) => (
								<button
									key={item.id}
									type="button"
									aria-pressed={preset?.id === item.id}
									onClick={() => choose(item)}
								>
									{renderPresetIcon(item)}
									{item.label}
								</button>
							))}
					</div>
				)}
				<div className="nt-tabs">
					{["Detalhes", "Aparência", "Agente"].map((label) => (
						<button
							key={label}
							type="button"
							aria-pressed={tab === label}
							onClick={() => setTab(label)}
						>
							{label}
						</button>
					))}
				</div>
				{tab === "Detalhes" && (
					<>
						<label>
							Nome do terminal
							<input
								id="terminal-name"
								className="orq-input"
								placeholder={preset?.label || "Nome do terminal"}
								value={name}
								onChange={(e) => setName(e.target.value)}
							/>
						</label>
						<label>
							Comando
							<input
								className="orq-input"
								placeholder="Ex. claude, codex ou deixe vazio para o shell"
								value={command}
								onChange={(e) => {
									setCommand(e.target.value);
									setPreset(undefined);
								}}
							/>
						</label>
						<div className="nt-row">
							Executa em <span>{remote ? "Remoto" : "Local"} · padrão do espaço de trabalho</span>
						</div>
						<label htmlFor="terminal-dir">Diretório de trabalho</label>
						<div className="nt-row">
							<input
								id="terminal-dir"
								className="orq-input"
								placeholder={directory}
								value={cwd}
								onChange={(e) => setCwd(e.target.value)}
							/>
							{!remote && (
								<button
									type="button"
									className="btn"
									onClick={async () => {
										setError("");
										try {
											const path = await window.orquestra.pickDirectory(cwd || directory);
											if (path) setCwd(path);
										} catch {
											setError("Não foi possível abrir o seletor de pasta.");
										}
									}}
								>
									Procurar…
								</button>
							)}
						</div>
						{error && <span role="alert">{error}</span>}
						<label className="nt-row">
							<span>
								Monitorar atividade<small>Avisa quando a sessão do terminal termina.</small>
							</span>
							<input
								role="switch"
								type="checkbox"
								checked={monitor}
								onChange={(e) => setMonitor(e.target.checked)}
							/>
						</label>
						<label className="nt-row">
							<span>
								Maestro<small>Permite reger os demais terminais do canvas.</small>
							</span>
							<input
								role="switch"
								type="checkbox"
								checked={maestro}
								onChange={(e) => setMaestro(e.target.checked)}
							/>
						</label>
					</>
				)}
				{tab === "Aparência" && (
					<>
						<div className="nt-sample" aria-label="Prévia do terminal">
							<div>
								{!command && (!preset || preset.id === "shell") ? (
									<TerminalIcon size={16} color={accent} />
								) : (
									<Sparkles size={16} color={accent} />
								)}
								<strong>
									{name.trim() || preset?.label || command.trim().split(/\s+/)[0] || "Terminal"}
								</strong>
								<small>{remote ? "Remoto" : "Local"}</small>
							</div>
							<code>
								<span>{(cwd.trim() || directory).split("/").filter(Boolean).pop() || "/"}</span>
								<b>❯</b>
								{command.trim()}
								<i />
							</code>
						</div>
						<div className="nt-row">
							<span>Cor de destaque</span>
							<label className="nt-custom">
								<i style={{ backgroundColor: accent }} />
								{accent.toUpperCase()}
								<input
									aria-label="Cor personalizada"
									type="color"
									value={accent}
									onChange={(e) => setAccent(e.target.value)}
								/>
							</label>
						</div>
						<div className="nt-colors" role="group" aria-label="Cores de destaque">
							{Object.entries({
								Azul: "#60a5fa",
								Ciano: "#22d3ee",
								Verde: "#34d399",
								Amarelo: "#facc15",
								Laranja: "#fb923c",
								Coral: "#fb7185",
								Rosa: "#f472b6",
								Violeta: "#a78bfa",
								Cinza: "#a3a3a3",
							}).map(([label, color]) => (
								<button
									type="button"
									key={color}
									title={label}
									aria-label={label}
									aria-pressed={accent.toLowerCase() === color}
									style={{ backgroundColor: color }}
									onClick={() => setAccent(color)}
								>
									{accent.toLowerCase() === color && <Check size={16} strokeWidth={3} />}
								</button>
							))}
						</div>
					</>
				)}
				{tab === "Agente" && (
					<fieldset className="nt-profiles">
						<legend>Perfil do terminal</legend>
						{presets.map((item) => (
							<label key={item.id}>
								{renderPresetIcon(item)}
								<span>
									<strong>{item.label}</strong>
									<small>{item.description || item.command || "Shell padrão"}</small>
								</span>
								{item.command && <code>{item.command}</code>}
								<input
									type="radio"
									name="terminal-profile"
									value={item.id}
									checked={preset?.id === item.id}
									onChange={() => choose(item)}
								/>
							</label>
						))}
						<small>A CLI escolhida precisa estar instalada no ambiente de execução.</small>
					</fieldset>
				)}
			</form>
		</ModalDialog>
	);
}
