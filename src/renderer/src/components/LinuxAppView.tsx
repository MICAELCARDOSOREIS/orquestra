import {
	Copy,
	Pause,
	Play,
	RotateCw,
	Square,
	Terminal as TerminalIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type RFB from "@novnc/novnc";
import type {
	LinuxAppConfig,
	LinuxAppSessionInfo,
} from "../../../shared/types.ts";
import "./LinuxAppView.css";

interface LinuxAppViewProps {
	nodeId: string;
	name: string;
	config: LinuxAppConfig;
	unloaded: boolean;
}

type ViewState =
	| "idle"
	| "starting"
	| "connecting"
	| "running"
	| "paused"
	| "stopped"
	| "error"
	| "missing-deps";

export function LinuxAppView({ nodeId, name, config, unloaded }: LinuxAppViewProps) {
	const screenRef = useRef<HTMLDivElement | null>(null);
	const rfbRef = useRef<RFB | null>(null);
	const sessionRef = useRef<LinuxAppSessionInfo | null>(null);
	const startingRef = useRef(false);
	const [viewState, setViewState] = useState<ViewState>("idle");
	const [sessionInfo, setSessionInfo] = useState<LinuxAppSessionInfo | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [missingDeps, setMissingDeps] = useState<string[]>([]);
	const [installCmd, setInstallCmd] = useState<string>("sudo pacman -S labwc wayvnc");
	const [copied, setCopied] = useState(false);

	const disconnectRfb = useCallback(() => {
		const rfb = rfbRef.current;
		rfbRef.current = null;
		if (rfb) {
			try {
				rfb.disconnect();
			} catch {
				// já desconectado
			}
		}
	}, []);

	const connectRfb = useCallback(
		async (info: LinuxAppSessionInfo) => {
			const container = screenRef.current;
			if (!container || !info.wsUrl) return;
			disconnectRfb();
			setViewState("connecting");
			setErrorMsg(null);
			try {
				const mod = await import("@novnc/novnc");
				const RFBClass = mod.default;
				if (!screenRef.current) return;
				const rfb = new RFBClass(screenRef.current, info.wsUrl, {
					shared: true,
					wsProtocols: ["binary"],
					...(info.password
						? {
								credentials: {
									username: info.username ?? "orquestra",
									password: info.password,
								},
							}
						: {}),
				});
				rfb.scaleViewport = true;
				rfb.resizeSession = false;
				rfb.focusOnClick = true;
				rfb.background = "#0b0b0e";

				rfb.addEventListener("connect", () => {
					if (rfbRef.current !== rfb) return;
					setViewState("running");
					setErrorMsg(null);
				});
				rfb.addEventListener("credentialsrequired", () => {
					if (rfbRef.current !== rfb) return;
					rfb.sendCredentials({
						username: info.username ?? "orquestra",
						password: info.password ?? "",
					});
				});
				rfb.addEventListener("disconnect", (ev) => {
					if (rfbRef.current !== rfb) return;
					rfbRef.current = null;
					const clean = Boolean((ev.detail as { clean?: boolean } | undefined)?.clean);
					setViewState((prev) => (prev === "paused" || prev === "stopped" ? prev : clean ? "stopped" : "error"));
					if (!clean) {
						setErrorMsg("A conexão com a tela do aplicativo foi interrompida.");
					}
				});
				rfbRef.current = rfb;
			} catch (err) {
				setViewState("error");
				setErrorMsg(
					err instanceof Error
						? `Falha ao inicializar visualizador VNC: ${err.message}`
						: "Falha ao inicializar visualizador VNC.",
				);
			}
		},
		[disconnectRfb],
	);

	const startApp = useCallback(async () => {
		if (startingRef.current) return;
		startingRef.current = true;
		setViewState("starting");
		setErrorMsg(null);
		setMissingDeps([]);
		try {
			const res = await window.orquestra.linuxAppStart(nodeId, config);
			if (!res.ok || !res.session) {
				if (res.missingDeps && res.missingDeps.length > 0) {
					setMissingDeps(res.missingDeps);
					setInstallCmd(res.installCommand ?? "sudo pacman -S labwc wayvnc");
					setViewState("missing-deps");
				} else {
					setViewState("error");
				}
				setErrorMsg(res.error ?? "Não foi possível iniciar o aplicativo em segundo plano.");
				return;
			}
			sessionRef.current = res.session;
			setSessionInfo(res.session);
			await connectRfb(res.session);
		} catch (err) {
			setViewState("error");
			setErrorMsg(err instanceof Error ? err.message : "Erro ao iniciar o app Linux.");
		} finally {
			startingRef.current = false;
		}
	}, [nodeId, config, connectRfb]);

	const stopApp = useCallback(async () => {
		disconnectRfb();
		sessionRef.current = null;
		setSessionInfo(null);
		setViewState("stopped");
		try {
			await window.orquestra.linuxAppStop(nodeId);
		} catch {
			// ignora erro de parada
		}
	}, [nodeId, disconnectRfb]);

	const togglePause = useCallback(() => {
		if (viewState === "running" || viewState === "connecting") {
			setViewState("paused");
			disconnectRfb();
		} else if (viewState === "paused" && sessionRef.current) {
			void connectRfb(sessionRef.current);
		}
	}, [viewState, disconnectRfb, connectRfb]);

	// Ao montar, tenta reconectar em sessão existente ou inicia automaticamente
	useEffect(() => {
		if (unloaded) {
			void stopApp();
			return;
		}
		let cancelled = false;
		void (async () => {
			try {
				const existing = await window.orquestra.linuxAppStatus(nodeId);
				if (cancelled) return;
				if (existing && existing.state === "running" && existing.wsUrl) {
					sessionRef.current = existing;
					setSessionInfo(existing);
					await connectRfb(existing);
					return;
				}
			} catch {
				// segue para iniciar
			}
			if (!cancelled) {
				void startApp();
			}
		})();

		return () => {
			cancelled = true;
			disconnectRfb();
		};
	}, [nodeId, unloaded]);

	const handleCopyInstall = async () => {
		try {
			await navigator.clipboard.writeText(installCmd);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1800);
		} catch {
			// ignora
		}
	};

	const statusLabel =
		viewState === "starting"
			? "Iniciando sessão isolada…"
			: viewState === "connecting"
				? "Conectando tela…"
				: viewState === "running"
					? "Rodando"
					: viewState === "paused"
						? "Vídeo pausado"
						: viewState === "stopped"
							? "Encerrado"
							: viewState === "missing-deps"
								? "Dependências ausentes"
								: viewState === "error"
									? "Erro"
									: "Pronto";

	return (
		<div className="linux-app-view" onPointerDown={(e) => e.stopPropagation()}>
			<div className="linux-app-toolbar" role="toolbar" aria-label={`Controles de ${name}`}>
				<span className={`linux-app-dot ${viewState}`} aria-hidden="true" />
				<span className="linux-app-status">{statusLabel}</span>
				<span className="linux-app-cmd" title={config.command}>
					{config.command}
				</span>

				<div className="linux-app-actions">
					{viewState === "running" || viewState === "connecting" || viewState === "paused" ? (
						<button
							type="button"
							className="linux-app-btn"
							onClick={togglePause}
							title={viewState === "paused" ? "Retomar streaming" : "Pausar vídeo (mantém app rodando)"}
							aria-label={viewState === "paused" ? "Retomar vídeo" : "Pausar vídeo"}
						>
							{viewState === "paused" ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
							<span>{viewState === "paused" ? "Retomar" : "Pausar"}</span>
						</button>
					) : (
						<button
							type="button"
							className="linux-app-btn primary"
							onClick={() => void startApp()}
							disabled={viewState === "starting"}
							aria-label="Iniciar aplicativo"
						>
							<Play size={12} aria-hidden="true" />
							<span>Iniciar</span>
						</button>
					)}

					<button
						type="button"
						className="linux-app-btn icon"
						onClick={() => void startApp()}
						disabled={viewState === "starting"}
						title="Reiniciar aplicativo"
						aria-label="Reiniciar aplicativo"
					>
						<RotateCw size={12} aria-hidden="true" />
					</button>

					{(viewState === "running" || viewState === "connecting" || viewState === "paused") && (
						<button
							type="button"
							className="linux-app-btn icon danger"
							onClick={() => void stopApp()}
							title="Encerrar aplicativo e liberar RAM"
							aria-label="Encerrar aplicativo"
						>
							<Square size={11} aria-hidden="true" />
						</button>
					)}
				</div>
			</div>

			<div className="linux-app-stage">
				<div
					ref={screenRef}
					className="linux-app-screen"
					style={{
						display: viewState === "running" || viewState === "connecting" ? "block" : "none",
					}}
				/>

				{viewState === "missing-deps" && (
					<div className="linux-app-overlay" role="alert">
						<TerminalIcon size={24} aria-hidden="true" />
						<strong>Faltam pacotes para isolar a janela</strong>
						<p>
							Instale <code>{missingDeps.join(" ")}</code> para abrir apps Linux sem janela externa no Niri.
						</p>
						<div className="linux-app-install-row">
							<code>{installCmd}</code>
							<button type="button" className="btn" onClick={() => void handleCopyInstall()}>
								<Copy size={12} aria-hidden="true" />
								{copied ? "Copiado!" : "Copiar"}
							</button>
						</div>
						<button type="button" className="btn accent" onClick={() => void startApp()}>
							Verificar novamente
						</button>
					</div>
				)}

				{viewState === "starting" && (
					<div className="linux-app-overlay" role="status">
						<RotateCw size={22} className="linux-app-spin" aria-hidden="true" />
						<strong>Subindo sessão isolada…</strong>
						<span>{config.command} (sem janela fora no Niri)</span>
					</div>
				)}

				{viewState === "paused" && (
					<div className="linux-app-overlay">
						<Pause size={22} aria-hidden="true" />
						<strong>Vídeo pausado</strong>
						<span>O app continua rodando em segundo plano.</span>
						<button type="button" className="btn accent" onClick={togglePause}>
							<Play size={12} aria-hidden="true" /> Retomar visualização
						</button>
					</div>
				)}

				{(viewState === "stopped" || viewState === "idle") && (
					<div className="linux-app-overlay">
						<Play size={22} aria-hidden="true" />
						<strong>Aplicativo encerrado</strong>
						<span>Clique para abrir {config.command} dentro deste card.</span>
						<button type="button" className="btn accent" onClick={() => void startApp()}>
							Iniciar {name}
						</button>
					</div>
				)}

				{viewState === "error" && (
					<div className="linux-app-overlay error" role="alert">
						<strong>Não foi possível executar o aplicativo</strong>
						<span>{errorMsg || "Erro desconhecido na sessão isolada."}</span>
						<button type="button" className="btn accent" onClick={() => void startApp()}>
							Tentar novamente
						</button>
					</div>
				)}
			</div>

			<div className="linux-app-footer">
				<span>
					{sessionInfo?.waylandDisplay ? `wayland: ${sessionInfo.waylandDisplay}` : "sessão isolada"}
					{sessionInfo?.display ? ` · x11: ${sessionInfo.display}` : ""}
					{sessionInfo?.renderer ? ` · ${sessionInfo.renderer}` : ""}
				</span>
				<span>
					{sessionInfo ? `${sessionInfo.width}×${sessionInfo.height}` : `${config.width ?? 1280}×${config.height ?? 720}`}
					{sessionInfo?.pid ? ` · PID ${sessionInfo.pid}` : ""}
				</span>
			</div>
		</div>
	);
}
