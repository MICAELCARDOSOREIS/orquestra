import {
	Copy,
	Maximize2,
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
	onUpdateConfig?: (next: LinuxAppConfig) => void;
}

const LINUX_RES_PRESETS: ReadonlyArray<string> = [
	"1280x720",
	"1600x900",
	"1920x1080",
	"1024x640",
	"390x844",
];

type ViewState =
	| "idle"
	| "starting"
	| "connecting"
	| "running"
	| "paused"
	| "stopped"
	| "error"
	| "missing-deps";

interface RfbInternal {
	_display?: {
		_scale: number;
		width: number;
		height: number;
	};
}

function fitAspect(
	containerW: number,
	containerH: number,
	fbW: number,
	fbH: number,
): { width: number; height: number } {
	if (containerW <= 0 || containerH <= 0 || fbW <= 0 || fbH <= 0) {
		return { width: 0, height: 0 };
	}
	const ratio = fbW / fbH;
	if (containerW / containerH > ratio) {
		return { width: Math.floor(containerH * ratio), height: Math.floor(containerH) };
	}
	return { width: Math.floor(containerW), height: Math.floor(containerW / ratio) };
}

export function LinuxAppView({ nodeId, name, config, unloaded, onUpdateConfig }: LinuxAppViewProps) {
	const stageRef = useRef<HTMLDivElement | null>(null);
	const screenRef = useRef<HTMLDivElement | null>(null);
	const rfbRef = useRef<RFB | null>(null);
	const sessionRef = useRef<LinuxAppSessionInfo | null>(null);
	const startingRef = useRef(false);
	const lastClipRef = useRef("");
	const lastResizedRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
	const resizeTimerRef = useRef<number | null>(null);
	const fbSizeRef = useRef({ w: config.width ?? 1280, h: config.height ?? 720 });
	const [fitSize, setFitSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
	const [wlrRandrMissing, setWlrRandrMissing] = useState(false);
	const [viewState, setViewState] = useState<ViewState>("idle");
	const [sessionInfo, setSessionInfo] = useState<LinuxAppSessionInfo | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [missingDeps, setMissingDeps] = useState<string[]>([]);
	const [installCmd, setInstallCmd] = useState<string>("sudo pacman -S labwc wayvnc");
	const [copied, setCopied] = useState(false);

	const syncDisplaySize = useCallback(() => {
		const rfb = rfbRef.current as (RFB & RfbInternal) | null;
		const display = rfb?._display;
		if (display && display.width > 0 && display.height > 0) {
			if (fbSizeRef.current.w !== display.width || fbSizeRef.current.h !== display.height) {
				fbSizeRef.current = { w: display.width, h: display.height };
				setSessionInfo((prev) =>
					prev ? { ...prev, width: display.width, height: display.height } : prev,
				);
			}
		}
	}, []);

	const updateFitSize = useCallback((overrideFb?: { w: number; h: number }) => {
		if (overrideFb && overrideFb.w > 0 && overrideFb.h > 0) {
			fbSizeRef.current = overrideFb;
		} else {
			syncDisplaySize();
		}
		const stage = stageRef.current;
		if (!stage) return;
		const next = fitAspect(
			stage.clientWidth,
			stage.clientHeight,
			fbSizeRef.current.w,
			fbSizeRef.current.h,
		);
		setFitSize((prev) =>
			prev.width === next.width && prev.height === next.height ? prev : next,
		);
	}, [syncDisplaySize]);

	const syncHostClipboardToApp = useCallback(async () => {
		const rfb = rfbRef.current;
		if (!rfb || !navigator.clipboard?.readText) return;
		try {
			const text = await navigator.clipboard.readText();
			if (text && text !== lastClipRef.current) {
				lastClipRef.current = text;
				rfb.clipboardPasteFrom(text);
			}
		} catch {
			// ignora se a permissão de clipboard estiver negada
		}
	}, []);

	// Mantém a escala interna de ponteiro do noVNC sincronizada com o tamanho REAL
	// renderizado na tela (corrige zoom do canvas infinito e modo foco).
	const syncPointerScale = useCallback(() => {
		const rfb = rfbRef.current as (RFB & RfbInternal) | null;
		const canvas = screenRef.current?.querySelector("canvas");
		if (!rfb?._display || !canvas) return;
		const fbW = rfb._display.width || fbSizeRef.current.w;
		const rect = canvas.getBoundingClientRect();
		if (fbW > 0 && rect.width > 0) {
			rfb._display._scale = rect.width / fbW;
		}
	}, []);

	useEffect(() => {
		const stage = stageRef.current;
		if (!stage) return;
		updateFitSize();
		const observer = new ResizeObserver(() => {
			updateFitSize();
			window.requestAnimationFrame(syncPointerScale);
			// Quando wlr-randr estiver disponível e a sessão estiver rodando, ajusta o desktop headless
			// ao tamanho exato do palco (Modo Foco / redimensionamento do card) sem barras pretas.
			if (viewState !== "running" || wlrRandrMissing) return;
			const w = Math.floor(stage.clientWidth);
			const h = Math.floor(stage.clientHeight);
			if (w < 320 || h < 240) return;
			if (Math.abs(w - lastResizedRef.current.w) < 24 && Math.abs(h - lastResizedRef.current.h) < 24) {
				return;
			}
			if (resizeTimerRef.current !== null) window.clearTimeout(resizeTimerRef.current);
			resizeTimerRef.current = window.setTimeout(() => {
				lastResizedRef.current = { w, h };
				void window.orquestra.linuxAppResize(nodeId, w, h).then((res) => {
					if (res.missingWlrRandr) {
						setWlrRandrMissing(true);
						return;
					}
					if (res.ok && res.width && res.height) {
						updateFitSize({ w: res.width, h: res.height });
						window.requestAnimationFrame(syncPointerScale);
						window.setTimeout(() => {
							updateFitSize();
							syncPointerScale();
						}, 220);
					}
				}).catch(() => {});
			}, 300);
		});
		observer.observe(stage);
		return () => {
			observer.disconnect();
			if (resizeTimerRef.current !== null) {
				window.clearTimeout(resizeTimerRef.current);
				resizeTimerRef.current = null;
			}
		};
	}, [updateFitSize, syncPointerScale, viewState, nodeId, wlrRandrMissing]);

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
				rfb.scaleViewport = false;
				rfb.resizeSession = false;
				// Socket Unix local: nitidez máxima e sem compressão pesada que borra fontes/capas.
				rfb.qualityLevel = 9;
				rfb.compressionLevel = 0;
				rfb.focusOnClick = true;
				rfb.background = "#0b0b0e";

				rfb.addEventListener("connect", () => {
					if (rfbRef.current !== rfb) return;
					const display = (rfb as RFB & RfbInternal)._display;
					if (display && display.width > 0 && display.height > 0) {
						fbSizeRef.current = { w: display.width, h: display.height };
					}
					setViewState("running");
					setErrorMsg(null);
					updateFitSize();
					window.requestAnimationFrame(syncPointerScale);
				});
				rfb.addEventListener("credentialsrequired", () => {
					if (rfbRef.current !== rfb) return;
					rfb.sendCredentials({
						username: info.username ?? "orquestra",
						password: info.password ?? "",
					});
				});
				rfb.addEventListener("clipboard", (ev) => {
					if (rfbRef.current !== rfb) return;
					const text = (ev.detail as { text?: string } | undefined)?.text;
					if (typeof text === "string" && text !== lastClipRef.current) {
						lastClipRef.current = text;
						void navigator.clipboard?.writeText(text).catch(() => {});
					}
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
		[disconnectRfb, updateFitSize, syncPointerScale],
	);

	const startApp = useCallback(async (overrideConfig?: LinuxAppConfig) => {
		if (startingRef.current) return;
		const effectiveConfig = overrideConfig ?? config;
		startingRef.current = true;
		setViewState("starting");
		sessionRef.current = null;
		setSessionInfo(null);
		setErrorMsg(null);
		setMissingDeps([]);
		try {
			const res = await window.orquestra.linuxAppStart(nodeId, effectiveConfig);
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

	// Escuta mudanças de status da sessão Linux emitidas pelo processo principal
	useEffect(() => {
		return window.orquestra.onLinuxAppStatus((info) => {
			if (info.nodeId !== nodeId) return;
			sessionRef.current = info;
			setSessionInfo(info);
			if (info.state === "error") {
				disconnectRfb();
				setViewState("error");
				setErrorMsg(info.error ?? "O aplicativo foi encerrado com erro.");
			} else if (info.state === "stopped") {
				disconnectRfb();
				setErrorMsg(null);
				setViewState("stopped");
			}
		});
	}, [nodeId, disconnectRfb]);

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

					{viewState === "running" && (
						<button
							type="button"
							className="linux-app-btn icon"
							onClick={() => void window.orquestra.linuxAppMaximize(nodeId)}
							title="Maximizar janela do app dentro da tela"
							aria-label="Maximizar janela do app"
						>
							<Maximize2 size={12} aria-hidden="true" />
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

			<div
				ref={stageRef}
				className="linux-app-stage"
				onPointerDownCapture={() => {
					syncPointerScale();
					void syncHostClipboardToApp();
				}}
				onPointerMoveCapture={syncPointerScale}
				onWheelCapture={syncPointerScale}
				onFocusCapture={() => void syncHostClipboardToApp()}
			>
				<div
					ref={screenRef}
					className="linux-app-screen"
					style={{
						display: viewState === "running" || viewState === "connecting" ? "flex" : "none",
						width: fitSize.width > 0 ? `${fitSize.width}px` : "100%",
						height: fitSize.height > 0 ? `${fitSize.height}px` : "100%",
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
						{viewState === "stopped" && sessionInfo?.exitCode === 0 && (
							<span className="linux-app-hint">
								O aplicativo foi fechado. Se já houver outra janela do mesmo app aberta fora do Orquestra, feche-a antes de iniciar aqui.
							</span>
						)}
						{viewState === "stopped" &&
							sessionInfo?.stderrTail?.trim() &&
							(Boolean(sessionInfo.error) ||
								(sessionInfo.exitCode !== undefined &&
									sessionInfo.exitCode !== null &&
									sessionInfo.exitCode !== 0)) && (
								<pre className="linux-app-stderr">{sessionInfo.stderrTail}</pre>
							)}
						<button type="button" className="btn accent" onClick={() => void startApp()}>
							Iniciar {name}
						</button>
					</div>
				)}

				{viewState === "error" && (
					<div className="linux-app-overlay error" role="alert">
						<strong>Não foi possível executar o aplicativo</strong>
						<span>{errorMsg || "Erro desconhecido na sessão isolada."}</span>
						{sessionInfo?.stderrTail?.trim() && (
							<pre className="linux-app-stderr">{sessionInfo.stderrTail}</pre>
						)}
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
					{config.isolatedProfile ? " · isolado" : ""}
					{wlrRandrMissing ? (
						<span title="Instale com: sudo pacman -S wlr-randr">
							{" · instale wlr-randr p/ auto-ajuste"}
						</span>
					) : null}
				</span>
				<span className="linux-app-footer-right">
					{onUpdateConfig ? (
						<select
							className="linux-app-res-select"
							aria-label="Resolução da sessão Linux"
							title="Alterar resolução (reinicia a sessão se estiver rodando)"
							value={`${config.width ?? 1280}x${config.height ?? 720}`}
							onChange={(e) => {
								const [wStr, hStr] = e.target.value.split("x");
								const width = Number(wStr);
								const height = Number(hStr);
								if (!Number.isFinite(width) || !Number.isFinite(height)) return;
								const nextConfig: LinuxAppConfig = { ...config, width, height };
								onUpdateConfig(nextConfig);
								lastResizedRef.current = { w: width, h: height };
								if (viewState === "running") {
									void window.orquestra.linuxAppResize(nodeId, width, height).then((res) => {
										if (res.missingWlrRandr) {
											setWlrRandrMissing(true);
											void startApp(nextConfig);
										} else if (res.ok && res.width && res.height) {
											updateFitSize({ w: res.width, h: res.height });
											window.setTimeout(() => {
												updateFitSize();
												syncPointerScale();
											}, 220);
										}
									}).catch(() => {});
								} else if (viewState === "connecting" || viewState === "paused") {
									void startApp(nextConfig);
								}
							}}
						>
							{!LINUX_RES_PRESETS.includes(`${config.width ?? 1280}x${config.height ?? 720}`) && (
								<option value={`${config.width ?? 1280}x${config.height ?? 720}`}>
									{config.width ?? 1280}×{config.height ?? 720}
								</option>
							)}
							{LINUX_RES_PRESETS.map((resKey) => {
								const [w, h] = resKey.split("x");
								return (
									<option key={resKey} value={resKey}>
										{w}×{h}
									</option>
								);
							})}
						</select>
					) : (
						<span>
							{sessionInfo ? `${sessionInfo.width}×${sessionInfo.height}` : `${config.width ?? 1280}×${config.height ?? 720}`}
						</span>
					)}
					{sessionInfo?.pid ? ` · PID ${sessionInfo.pid}` : ""}
				</span>
			</div>
		</div>
	);
}
