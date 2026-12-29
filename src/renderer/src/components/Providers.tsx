import { ChoiceField } from "./ChoiceField.tsx";
import {
	CheckCircle2,
	ExternalLink,
	FolderOpen,
	GitPullRequest,
	Globe,
	RefreshCw,
	Terminal,
	XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import "./Providers.css";

type GitProviderId = "github" | "gitlab" | "bitbucket" | "custom" | "none";

interface CliBinaryStatus {
	name: "gh" | "glab";
	found: boolean;
	path: string | null;
}

interface LocalProviderConfigSummary {
	fileName: string;
	id: string;
	name: string;
	host: string | null;
	provider: GitProviderId;
	cli: "gh" | "glab" | null;
	valid: boolean;
	error?: string;
}

interface FloorPrLink {
	floorId: string;
	floorName: string;
	branch?: string;
	prNumber?: number;
	prUrl: string | null;
}

interface WorkspaceProviderInfo {
	workspaceId: string;
	workspaceName: string;
	rootDir: string;
	remoteUrl: string | null;
	host: string | null;
	ownerRepo: string | null;
	provider: GitProviderId;
	cliRecommended: "gh" | "glab" | null;
	floorsWithPr: FloorPrLink[];
}

interface ProvidersSnapshot {
	schemaVersion: 1;
	configDir: string;
	clis: {
		gh: CliBinaryStatus;
		glab: CliBinaryStatus;
	};
	configs: LocalProviderConfigSummary[];
	workspaces: WorkspaceProviderInfo[];
	generatedAt: string;
	limitations: string[];
}

const PROVIDER_LABEL: Record<GitProviderId, string> = {
	github: "GitHub",
	gitlab: "GitLab",
	bitbucket: "Bitbucket",
	custom: "Host customizado",
	none: "Sem remoto",
};

export function Providers() {
	const [data, setData] = useState<ProvidersSnapshot | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [selectedHost, setSelectedHost] = useState<string>("all");

	const reload = useCallback(async () => {
		const api = typeof window !== "undefined" ? window.orquestra : undefined;
		if (!api?.providers) {
			setError("Ponte IPC de provedores não está disponível neste ambiente.");
			return;
		}
		setLoading(true);
		setError(null);
		setActionError(null);
		try {
			const raw = await api.providers();
			const parsed = JSON.parse(raw) as ProvidersSnapshot;
			setData(parsed);
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Não foi possível carregar os provedores Git.",
			);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void reload();
	}, [reload]);

	const handleOpenFolder = async () => {
		const api = typeof window !== "undefined" ? window.orquestra : undefined;
		if (!api?.openProviders) {
			setActionError("Abertura de pasta não está disponível neste ambiente.");
			return;
		}
		setActionError(null);
		try {
			const errMsg = await api.openProviders();
			if (errMsg) setActionError(errMsg);
		} catch (err) {
			setActionError(
				err instanceof Error ? err.message : "Não foi possível abrir a pasta de provedores.",
			);
		}
	};

	const availableHosts = useMemo(() => {
		if (!data) return [];
		const set = new Set<string>();
		for (const ws of data.workspaces) {
			if (ws.host) set.add(ws.host);
		}
		for (const cfg of data.configs) {
			if (cfg.host) set.add(cfg.host);
		}
		return Array.from(set).sort((a, b) => a.localeCompare(b, "pt-BR"));
	}, [data]);

	const filteredWorkspaces = useMemo(() => {
		if (!data) return [];
		if (selectedHost === "all") return data.workspaces;
		return data.workspaces.filter((ws) => ws.host === selectedHost);
	}, [data, selectedHost]);

	const filteredConfigs = useMemo(() => {
		if (!data) return [];
		if (selectedHost === "all") return data.configs;
		return data.configs.filter((cfg) => cfg.host === selectedHost);
	}, [data, selectedHost]);

	return (
		<section className="providers-panel" aria-label="Provedores Git">
			<header className="providers-header">
				<div className="providers-title-group">
					<Globe size={16} className="providers-title-icon" aria-hidden="true" />
					<div>
						<h4 className="providers-title">Provedores Git</h4>
						<p className="providers-subtitle">
							Verificação local de <code>gh</code>/<code>glab</code> e configurações JSON
						</p>
					</div>
				</div>
				<div className="providers-actions">
					<button
						type="button"
						className="providers-btn"
						onClick={() => void handleOpenFolder()}
						title="Abrir pasta local de configurações de provedores"
					>
						<FolderOpen size={13} />
						<span>Abrir pasta</span>
					</button>
					<button
						type="button"
						className="providers-btn"
						onClick={() => void reload()}
						disabled={loading}
						aria-label="Recarregar provedores Git"
					>
						<RefreshCw size={13} className={loading ? "providers-spin" : ""} />
						<span>Recarregar</span>
					</button>
				</div>
			</header>

			{error && (
				<div className="providers-alert is-error" role="alert">
					{error}
				</div>
			)}

			{actionError && (
				<div className="providers-alert is-error" role="alert">
					{actionError}
				</div>
			)}

			{!data && loading && (
				<div className="providers-empty">Verificando CLIs locais e remotos Git...</div>
			)}

			{data && (
				<>
					<div className="providers-cli-grid" aria-label="CLIs Git localizadas">
						{[data.clis.gh, data.clis.glab].map((cli) => (
							<div key={cli.name} className={`providers-cli-card ${cli.found ? "is-ok" : ""}`}>
								<div className="providers-cli-top">
									<Terminal size={13} aria-hidden="true" />
									<strong className="providers-mono">{cli.name}</strong>
									<span className={`providers-status ${cli.found ? "is-ok" : ""}`}>
										{cli.found ? (
											<>
												<CheckCircle2 size={11} aria-hidden="true" /> Localizada
											</>
										) : (
											<>
												<XCircle size={11} aria-hidden="true" /> Ausente
											</>
										)}
									</span>
								</div>
								<div className="providers-cli-path providers-mono" title={cli.path ?? undefined}>
									{cli.path ?? "Não encontrada no PATH (sem verificação de token)"}
								</div>
							</div>
						))}
					</div>

					<div className="providers-filter-row">
						<label htmlFor="providers-host-select" className="providers-label">
							Host do remoto Git
						</label>
						<ChoiceField
							id="providers-host-select"
							className="providers-select"
							value={selectedHost}
							onChange={(e) => setSelectedHost(e.target.value)}
						>
							<option value="all">Todos os hosts ({availableHosts.length})</option>
							{availableHosts.map((host) => (
								<option key={host} value={host}>
									{host}
								</option>
							))}
						</ChoiceField>
					</div>

					<div className="providers-section">
						<div className="providers-section-title">
							<span>Configurações locais (JSON)</span>
							<span className="providers-count">{filteredConfigs.length}</span>
						</div>
						{filteredConfigs.length === 0 ? (
							<div className="providers-empty">
								Nenhum arquivo JSON encontrado em <code className="providers-mono">{data.configDir}</code>.
							</div>
						) : (
							<ul className="providers-list">
								{filteredConfigs.map((cfg) => (
									<li key={cfg.fileName} className="providers-card">
										<div className="providers-card-top">
											<strong className="providers-card-name">{cfg.name}</strong>
											<span className={`providers-badge ${cfg.valid ? "" : "is-error"}`}>
												{cfg.valid ? PROVIDER_LABEL[cfg.provider] : "Inválido"}
											</span>
											{cfg.cli && <span className="providers-badge providers-mono">{cfg.cli}</span>}
										</div>
										<div className="providers-card-meta providers-mono">
											{cfg.fileName}
											{cfg.host ? ` · ${cfg.host}` : ""}
										</div>
										{cfg.error && <div className="providers-card-error">{cfg.error}</div>}
									</li>
								))}
							</ul>
						)}
					</div>

					<div className="providers-section">
						<div className="providers-section-title">
							<span>Workspaces e links de PR/MR</span>
							<span className="providers-count">{filteredWorkspaces.length}</span>
						</div>
						{filteredWorkspaces.length === 0 ? (
							<div className="providers-empty">Nenhum workspace corresponde ao host selecionado.</div>
						) : (
							<ul className="providers-list">
								{filteredWorkspaces.map((ws) => (
									<li key={ws.workspaceId} className="providers-card">
										<div className="providers-card-top">
											<strong className="providers-card-name">{ws.workspaceName}</strong>
											<span className={`providers-badge is-${ws.provider}`}>
												{PROVIDER_LABEL[ws.provider]}
											</span>
											{ws.cliRecommended && (
												<span className="providers-badge providers-mono">
													CLI: {ws.cliRecommended}
												</span>
											)}
										</div>
										<div className="providers-card-meta providers-mono">
											{ws.host && ws.ownerRepo
												? `${ws.host}/${ws.ownerRepo}`
												: ws.remoteUrl ?? ws.rootDir}
										</div>
										{ws.floorsWithPr.length > 0 && (
											<div className="providers-pr-list">
												{ws.floorsWithPr.map((pr) => (
													<div key={pr.floorId} className="providers-pr-row">
														<GitPullRequest size={12} aria-hidden="true" />
														<span className="providers-pr-label">
															{pr.floorName}
															{pr.prNumber ? ` #${pr.prNumber}` : ""}
														</span>
														{pr.prUrl && (
															<a
																href={pr.prUrl}
																target="_blank"
																rel="noreferrer noopener"
																className="providers-pr-link"
															>
																<span>Abrir</span>
																<ExternalLink size={11} aria-hidden="true" />
															</a>
														)}
													</div>
												))}
											</div>
										)}
									</li>
								))}
							</ul>
						)}
					</div>

					<p className="providers-footnote">
						Verificação estritamente local: nenhuma chamada de rede é feita e nenhum token ou arquivo
						dos provedores é lido/executado.
					</p>
				</>
			)}
		</section>
	);
}
