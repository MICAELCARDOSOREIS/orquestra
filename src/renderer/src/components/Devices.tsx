import { ChoiceField } from "./ChoiceField.tsx";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
	AlertTriangle,
	Check,
	CheckCircle2,
	Copy,
	Laptop,
	Network,
	Plus,
	RefreshCw,
	ShieldCheck,
	Terminal,
	Trash2,
	Wifi,
} from "lucide-react";
import type { RemoteSpaceConfig } from "../../../shared/types.ts";
import "./Devices.css";

export interface DevicesProps {
	onCreate: (remote: RemoteSpaceConfig) => void;
}

type PairingStatus = "unpaired" | "paired" | "error";

interface DeviceProfile {
	id: string;
	alias: string;
	host: string;
	network: string;
	port?: number;
	remoteDir?: string;
	identityFile?: string;
	status: PairingStatus;
	lastCheckedAt?: string;
	lastMessage?: string;
}

const STORAGE_KEY = "orquestra.wire.devices.v1";
const HOST_RE = /^[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9._:-]+)?$/;
const NETWORK_OPTIONS = ["LAN", "Tailscale", "WireGuard", "SSH Config", "Internet"] as const;

function sanitizeDevice(raw: unknown): DeviceProfile | null {
	if (!raw || typeof raw !== "object") return null;
	const rec = raw as Record<string, unknown>;
	if (typeof rec.id !== "string" || !rec.id.trim()) return null;
	if (typeof rec.alias !== "string" || !rec.alias.trim()) return null;
	if (typeof rec.host !== "string" || !rec.host.trim() || rec.host.trim().startsWith("-")) {
		return null;
	}
	const port =
		typeof rec.port === "number" && Number.isInteger(rec.port) && rec.port >= 1 && rec.port <= 65535
			? rec.port
			: undefined;
	const remoteDir =
		typeof rec.remoteDir === "string" && rec.remoteDir.trim() && !rec.remoteDir.trim().startsWith("-")
			? rec.remoteDir.trim()
			: undefined;
	const identityFile =
		typeof rec.identityFile === "string" &&
		rec.identityFile.trim() &&
		!rec.identityFile.trim().startsWith("-")
			? rec.identityFile.trim()
			: undefined;
	const status: PairingStatus =
		rec.status === "paired" || rec.status === "error" ? rec.status : "unpaired";

	return {
		id: rec.id.trim(),
		alias: rec.alias.trim(),
		host: rec.host.trim(),
		network: typeof rec.network === "string" && rec.network.trim() ? rec.network.trim() : "LAN",
		...(port !== undefined ? { port } : {}),
		...(remoteDir ? { remoteDir } : {}),
		...(identityFile ? { identityFile } : {}),
		status,
		...(typeof rec.lastCheckedAt === "string" ? { lastCheckedAt: rec.lastCheckedAt } : {}),
		...(typeof rec.lastMessage === "string" ? { lastMessage: rec.lastMessage } : {}),
	};
}

function loadDevices(): DeviceProfile[] {
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.map((item) => sanitizeDevice(item))
			.filter((d): d is DeviceProfile => d !== null);
	} catch {
		return [];
	}
}

function saveDevices(devices: DeviceProfile[]): void {
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(devices));
	} catch {
		// Ignora falha de quota do localStorage sem interromper a UI.
	}
}

function toRemoteConfig(device: DeviceProfile): RemoteSpaceConfig {
	return {
		kind: "ssh",
		host: device.host,
		...(device.port !== undefined ? { port: device.port } : {}),
		...(device.remoteDir ? { remoteDir: device.remoteDir } : {}),
		...(device.identityFile ? { identityFile: device.identityFile } : {}),
	};
}

function buildSshCommand(device: DeviceProfile): string {
	const parts = ["ssh"];
	if (device.port && device.port !== 22) {
		parts.push("-p", String(device.port));
	}
	if (device.identityFile) {
		parts.push("-i", device.identityFile);
	}
	parts.push(device.host);
	return parts.join(" ");
}

function formatDate(iso?: string): string | null {
	if (!iso) return null;
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return null;
	return d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

async function copyTextSafe(text: string): Promise<boolean> {
	if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Tenta fallback abaixo.
		}
	}
	try {
		const el = document.createElement("textarea");
		el.value = text;
		el.style.position = "fixed";
		el.style.opacity = "0";
		document.body.appendChild(el);
		el.select();
		const ok = document.execCommand("copy");
		document.body.removeChild(el);
		return ok;
	} catch {
		return false;
	}
}

function statusBadge(status: PairingStatus): { className: string; label: string } {
	if (status === "paired") return { className: "devices-badge devices-badge-ok", label: "Pareado" };
	if (status === "error") return { className: "devices-badge devices-badge-error", label: "Falha SSH" };
	return { className: "devices-badge devices-badge-pending", label: "Não validado" };
}

export function Devices({ onCreate }: DevicesProps) {
	const [devices, setDevices] = useState<DeviceProfile[]>(() => loadDevices());
	const [alias, setAlias] = useState("");
	const [host, setHost] = useState("");
	const [network, setNetwork] = useState<string>("LAN");
	const [port, setPort] = useState("");
	const [remoteDir, setRemoteDir] = useState("");
	const [identityFile, setIdentityFile] = useState("");
	const [fieldErrors, setFieldErrors] = useState<{
		alias?: string;
		host?: string;
		port?: string;
		remoteDir?: string;
		identityFile?: string;
	}>({});

	const aliasRef = useRef<HTMLInputElement>(null);
	const hostRef = useRef<HTMLInputElement>(null);
	const portRef = useRef<HTMLInputElement>(null);
	const dirRef = useRef<HTMLInputElement>(null);
	const keyRef = useRef<HTMLInputElement>(null);

	const [validatingId, setValidatingId] = useState<string | null>(null);
	const [copiedId, setCopiedId] = useState<string | null>(null);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

	useEffect(() => {
		saveDevices(devices);
	}, [devices]);

	useEffect(() => {
		if (!confirmDeleteId) return;
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key !== "Escape") return;
			ev.preventDefault();
			ev.stopPropagation();
			ev.stopImmediatePropagation();
			setConfirmDeleteId(null);
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [confirmDeleteId]);

	const handleAdd = (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		setFeedback(null);

		const cleanAlias = alias.trim();
		const cleanHost = host.trim();
		const cleanDir = remoteDir.trim();
		const cleanKey = identityFile.trim();
		const nextErrors: typeof fieldErrors = {};

		if (!cleanAlias) {
			nextErrors.alias = "Informe um alias para identificar o dispositivo.";
		}
		if (!cleanHost || cleanHost.startsWith("-") || cleanHost.includes("..") || !HOST_RE.test(cleanHost)) {
			nextErrors.host =
				"Host SSH inválido. Use o formato usuario@host ou alias do ~/.ssh/config.";
		}

		let parsedPort: number | undefined;
		if (port.trim()) {
			const n = Number(port.trim());
			if (!Number.isInteger(n) || n < 1 || n > 65535) {
				nextErrors.port = "Porta SSH deve ser um número entre 1 e 65535.";
			} else {
				parsedPort = n;
			}
		}

		if (cleanDir.startsWith("-")) {
			nextErrors.remoteDir = "Diretório remoto inválido.";
		}

		if (cleanKey.startsWith("-")) {
			nextErrors.identityFile = "Caminho da chave SSH inválido.";
		}

		setFieldErrors(nextErrors);
		if (Object.keys(nextErrors).length > 0) {
			if (nextErrors.alias) aliasRef.current?.focus();
			else if (nextErrors.host) hostRef.current?.focus();
			else if (nextErrors.port) portRef.current?.focus();
			else if (nextErrors.remoteDir) dirRef.current?.focus();
			else if (nextErrors.identityFile) keyRef.current?.focus();
			return;
		}

		const next: DeviceProfile = {
			id: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
			alias: cleanAlias,
			host: cleanHost,
			network: network.trim() || "LAN",
			...(parsedPort !== undefined ? { port: parsedPort } : {}),
			...(cleanDir ? { remoteDir: cleanDir } : {}),
			...(cleanKey ? { identityFile: cleanKey } : {}),
			status: "unpaired",
		};

		setDevices((prev) => [next, ...prev]);
		setAlias("");
		setHost("");
		setPort("");
		setRemoteDir("");
		setIdentityFile("");
		setFeedback({
			kind: "ok",
			text: `Perfil "${next.alias}" salvo localmente. Clique em "Validar SSH" para parear.`,
		});
	};

	const handleValidate = async (device: DeviceProfile) => {
		setFeedback(null);
		setValidatingId(device.id);
		try {
			const res = await window.orquestra.testRemoteSpace(toRemoteConfig(device));
			const checkedAt = new Date().toISOString();
			setDevices((prev) =>
				prev.map((item) =>
					item.id === device.id
						? {
								...item,
								status: res.ok ? "paired" : "error",
								lastCheckedAt: checkedAt,
								lastMessage: res.ok ? res.message ?? "Conexão SSH validada." : res.error ?? "Falha na validação SSH.",
							}
						: item,
				),
			);
			setFeedback({
				kind: res.ok ? "ok" : "error",
				text: res.ok
					? `Dispositivo "${device.alias}" validado e pareado via SSH.`
					: `Falha ao validar "${device.alias}": ${res.error ?? "verifique SSH e chave."}`,
			});
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			setDevices((prev) =>
				prev.map((item) =>
					item.id === device.id
						? {
								...item,
								status: "error",
								lastCheckedAt: new Date().toISOString(),
								lastMessage: message,
							}
						: item,
				),
			);
			setFeedback({ kind: "error", text: `Erro ao testar SSH: ${message}` });
		} finally {
			setValidatingId(null);
		}
	};

	const handleCopyCommand = async (device: DeviceProfile) => {
		const cmd = buildSshCommand(device);
		const ok = await copyTextSafe(cmd);
		if (ok) {
			setCopiedId(device.id);
			setFeedback({ kind: "ok", text: `Comando copiado: ${cmd}` });
			window.setTimeout(() => {
				setCopiedId((current) => (current === device.id ? null : current));
			}, 1800);
		} else {
			setFeedback({ kind: "error", text: "Não foi possível copiar o comando SSH." });
		}
	};

	const handleRemove = (id: string) => {
		setDevices((prev) => prev.filter((item) => item.id !== id));
		setConfirmDeleteId(null);
		setFeedback({ kind: "ok", text: "Perfil removido localmente." });
	};

	const handleSelectCreate = (device: DeviceProfile) => {
		onCreate(toRemoteConfig(device));
		setFeedback({
			kind: "ok",
			text: `Configuração SSH de "${device.alias}" enviada para criação de espaço.`,
		});
	};

	return (
		<section className="devices-panel" aria-label="Dispositivos Wire via SSH">
			<header className="devices-header">
				<div className="devices-header-title">
					<Network size={20} aria-hidden="true" />
					<div>
						<h4 style={{ margin: 0, fontSize: 16, fontWeight: 600, letterSpacing: "-0.01em" }}>
							Dispositivos (SSH local)
						</h4>
						<p>Perfis locais de hosts SSH para pareamento e abertura rápida de espaços remotos.</p>
					</div>
				</div>
			</header>

			<div className="devices-security-note" role="note">
				<ShieldCheck size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
				<span>
					Usa exclusivamente o SSH já configurado no sistema (nenhum servidor local aberto nem
					protocolo proprietário). <strong>Nenhuma senha é armazenada</strong> — utilize chaves SSH
					ou seu agente local. A conexão só ocorre quando você clicar em validar.
				</span>
			</div>

			{feedback && (
				<div
					className={
						feedback.kind === "ok"
							? "devices-feedback devices-feedback-ok"
							: "devices-feedback devices-feedback-error"
					}
					role={feedback.kind === "ok" ? "status" : "alert"}
				>
					{feedback.kind === "ok" ? (
						<CheckCircle2 size={15} aria-hidden="true" />
					) : (
						<AlertTriangle size={15} aria-hidden="true" />
					)}
					<span>{feedback.text}</span>
				</div>
			)}

			<form className="devices-card" noValidate onSubmit={handleAdd}>
				<h3 className="devices-card-title">
					<Plus size={15} aria-hidden="true" />
					Cadastrar perfil de dispositivo
				</h3>

				<div className="devices-form-grid">
					<label className="devices-field" htmlFor="dev-alias">
						Alias do dispositivo
						<input
							ref={aliasRef}
							id="dev-alias"
							type="text"
							className="devices-input"
							placeholder="Ex.: Workstation Escritório"
							value={alias}
							aria-invalid={fieldErrors.alias ? "true" : undefined}
							aria-describedby={fieldErrors.alias ? "dev-alias-err" : undefined}
							onChange={(ev) => {
								setAlias(ev.target.value);
								if (fieldErrors.alias) setFieldErrors((prev) => ({ ...prev, alias: undefined }));
							}}
						/>
						{fieldErrors.alias && (
							<span id="dev-alias-err" className="orq-field-error">
								<AlertTriangle size={11} aria-hidden="true" />
								{fieldErrors.alias}
							</span>
						)}
					</label>

					<label className="devices-field" htmlFor="dev-host">
						Host SSH ou alias do ~/.ssh/config
						<input
							ref={hostRef}
							id="dev-host"
							type="text"
							className="devices-input devices-input-mono"
							spellCheck={false}
							placeholder="Ex.: usuario@100.64.0.10 ou vps-dev"
							value={host}
							aria-invalid={fieldErrors.host ? "true" : undefined}
							aria-describedby={fieldErrors.host ? "dev-host-err" : undefined}
							onChange={(ev) => {
								setHost(ev.target.value);
								if (fieldErrors.host) setFieldErrors((prev) => ({ ...prev, host: undefined }));
							}}
						/>
						{fieldErrors.host && (
							<span id="dev-host-err" className="orq-field-error">
								<AlertTriangle size={11} aria-hidden="true" />
								{fieldErrors.host}
							</span>
						)}
					</label>

					<label className="devices-field" htmlFor="dev-network">
						Rede
						<ChoiceField
							id="dev-network"
							className="devices-select"
							value={network}
							onChange={(ev) => setNetwork(ev.target.value)}
						>
							{NETWORK_OPTIONS.map((opt) => (
								<option key={opt} value={opt}>
									{opt}
								</option>
							))}
						</ChoiceField>
					</label>

					<label className="devices-field" htmlFor="dev-port">
						Porta SSH (opcional)
						<input
							ref={portRef}
							id="dev-port"
							type="number"
							inputMode="numeric"
							min={1}
							max={65535}
							className="devices-input devices-input-mono"
							placeholder="22"
							value={port}
							aria-invalid={fieldErrors.port ? "true" : undefined}
							aria-describedby={fieldErrors.port ? "dev-port-err" : undefined}
							onChange={(ev) => {
								setPort(ev.target.value);
								if (fieldErrors.port) setFieldErrors((prev) => ({ ...prev, port: undefined }));
							}}
						/>
						{fieldErrors.port && (
							<span id="dev-port-err" className="orq-field-error">
								<AlertTriangle size={11} aria-hidden="true" />
								{fieldErrors.port}
							</span>
						)}
					</label>

					<label className="devices-field" htmlFor="dev-dir">
						Diretório remoto padrão (opcional)
						<input
							ref={dirRef}
							id="dev-dir"
							type="text"
							className="devices-input devices-input-mono"
							spellCheck={false}
							placeholder="Ex.: /home/usuario/projetos"
							value={remoteDir}
							aria-invalid={fieldErrors.remoteDir ? "true" : undefined}
							aria-describedby={fieldErrors.remoteDir ? "dev-dir-err" : undefined}
							onChange={(ev) => {
								setRemoteDir(ev.target.value);
								if (fieldErrors.remoteDir) setFieldErrors((prev) => ({ ...prev, remoteDir: undefined }));
							}}
						/>
						{fieldErrors.remoteDir && (
							<span id="dev-dir-err" className="orq-field-error">
								<AlertTriangle size={11} aria-hidden="true" />
								{fieldErrors.remoteDir}
							</span>
						)}
					</label>

					<label className="devices-field" htmlFor="dev-key">
						Chave SSH (opcional, nunca senha)
						<input
							ref={keyRef}
							id="dev-key"
							type="text"
							className="devices-input devices-input-mono"
							spellCheck={false}
							placeholder="Ex.: ~/.ssh/id_ed25519"
							value={identityFile}
							aria-invalid={fieldErrors.identityFile ? "true" : undefined}
							aria-describedby={fieldErrors.identityFile ? "dev-key-err" : undefined}
							onChange={(ev) => {
								setIdentityFile(ev.target.value);
								if (fieldErrors.identityFile) setFieldErrors((prev) => ({ ...prev, identityFile: undefined }));
							}}
						/>
						{fieldErrors.identityFile && (
							<span id="dev-key-err" className="orq-field-error">
								<AlertTriangle size={11} aria-hidden="true" />
								{fieldErrors.identityFile}
							</span>
						)}
					</label>
				</div>

				<div className="devices-form-actions">
					<button type="submit" className="devices-btn devices-btn-primary">
						<Plus size={14} aria-hidden="true" />
						Salvar perfil
					</button>
				</div>
			</form>

			<div className="devices-card">
				<div className="devices-card-head">
					<h3 className="devices-card-title">
						<Laptop size={15} aria-hidden="true" />
						Dispositivos salvos ({devices.length})
					</h3>
				</div>

				{devices.length === 0 ? (
					<div className="devices-empty">
						Nenhum dispositivo cadastrado. Adicione um host SSH acima para validar o pareamento e
						criar espaços remotos com um clique.
					</div>
				) : (
					<div className="devices-list">
						{devices.map((device) => {
							const badge = statusBadge(device.status);
							const cmd = buildSshCommand(device);
							const isValidating = validatingId === device.id;
							const isCopied = copiedId === device.id;
							const checkedLabel = formatDate(device.lastCheckedAt);

							return (
								<div key={device.id} className="devices-item">
									<div className="devices-item-row">
										<div className="devices-item-main">
											<div className="devices-item-top">
												<span className="devices-item-name">{device.alias}</span>
												<span className={badge.className}>{badge.label}</span>
												<span className="devices-badge">
													<Wifi size={11} aria-hidden="true" />
													{device.network}
												</span>
											</div>
											<div className="devices-item-meta">
												<span className="devices-input-mono">{device.host}</span>
												{device.remoteDir && <span>dir: {device.remoteDir}</span>}
												{checkedLabel && <span>Verificado: {checkedLabel}</span>}
											</div>
										</div>

										<div className="devices-item-actions">
											<button
												type="button"
												className="devices-btn devices-btn-sm"
												disabled={isValidating}
												onClick={() => void handleValidate(device)}
											>
												<RefreshCw
													size={13}
													className={isValidating ? "devices-spin" : undefined}
													aria-hidden="true"
												/>
												{device.status === "unpaired" ? "Validar SSH" : "Revalidar"}
											</button>
											<button
												type="button"
												className="devices-btn devices-btn-sm"
												onClick={() => void handleCopyCommand(device)}
												aria-label={`Copiar comando SSH de ${device.alias}`}
											>
												{isCopied ? (
													<Check size={13} aria-hidden="true" />
												) : (
													<Copy size={13} aria-hidden="true" />
												)}
												{isCopied ? "Copiado" : "Copiar comando"}
											</button>
											<button
												type="button"
												className="devices-btn devices-btn-sm devices-btn-primary"
												onClick={() => handleSelectCreate(device)}
											>
												<Terminal size={13} aria-hidden="true" />
												Criar espaço
											</button>
											<button
												type="button"
												className="devices-btn devices-btn-sm devices-btn-danger"
												aria-label={`Remover dispositivo ${device.alias}`}
												onClick={() =>
													setConfirmDeleteId(confirmDeleteId === device.id ? null : device.id)
												}
											>
												<Trash2 size={13} aria-hidden="true" />
												Remover
											</button>
										</div>
									</div>

									<div className="devices-item-cmd">{cmd}</div>

									{device.lastMessage && (
										<div
											className={
												device.status === "error"
													? "devices-item-msg devices-item-msg-error"
													: "devices-item-msg"
											}
										>
											{device.lastMessage}
										</div>
									)}

									{confirmDeleteId === device.id && (
										<div className="devices-confirm" role="region" aria-label="Confirmar remoção">
											<span className="devices-confirm-text">
												<AlertTriangle size={14} aria-hidden="true" />
												Remover o perfil local <strong>{device.alias}</strong>?
											</span>
											<div className="devices-confirm-actions">
												<button
													type="button"
													className="devices-btn devices-btn-sm"
													autoFocus
													onClick={() => setConfirmDeleteId(null)}
												>
													Cancelar
												</button>
												<button
													type="button"
													className="devices-btn devices-btn-sm devices-btn-danger"
													onClick={() => handleRemove(device.id)}
												>
													Confirmar remoção
												</button>
											</div>
										</div>
									)}
								</div>
							);
						})}
					</div>
				)}
			</div>
		</section>
	);
}
