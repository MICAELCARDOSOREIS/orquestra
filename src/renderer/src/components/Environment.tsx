import { ChoiceField } from "./ChoiceField.tsx";
import { AlertTriangle, Server } from "lucide-react";
import { useRef, useState } from "react";
import type { RemoteSpaceConfig, RemoteSpaceKind } from "../../../shared/types.ts";
import { ModalDialog } from "./ModalDialog.tsx";

const environments: Record<RemoteSpaceKind, [string, string, string]> = {
	ssh: ["SSH", "Host ou alias SSH", "usuario@servidor"],
	docker: ["Docker", "Container em execução", "nome ou ID"],
	podman: ["Podman", "Container em execução", "nome ou ID"],
	tmux: ["tmux local", "Prefixo da sessão", "orquestra"],
	sandbox: ["Docker efêmero", "Imagem local", "alpine:3"],
};

export function Environment({
	initial,
	onClose,
	onCreate,
}: {
	initial: RemoteSpaceKind;
	onClose: () => void;
	onCreate: (remote: RemoteSpaceConfig) => void;
}) {
	const [kind, setKind] = useState<RemoteSpaceKind>(initial);
	const [host, setHost] = useState(initial === "tmux" ? "orquestra" : "");
	const [hostError, setHostError] = useState("");
	const [dir, setDir] = useState("");
	const [port, setPort] = useState("");
	const [portError, setPortError] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const hostRef = useRef<HTMLInputElement>(null);
	const portRef = useRef<HTMLInputElement>(null);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (busy) return;
		const cleanHost = host.trim();
		let hasErr = false;

		if (!cleanHost) {
			setHostError(`Informe: ${environments[kind][1].toLowerCase()}.`);
			hasErr = true;
		} else {
			setHostError("");
		}

		let parsedPort: number | undefined;
		if (kind === "ssh" && port.trim()) {
			const n = Number(port.trim());
			if (!Number.isInteger(n) || n < 1 || n > 65535) {
				setPortError("Porta SSH deve estar entre 1 e 65535.");
				hasErr = true;
			} else {
				setPortError("");
				parsedPort = n;
			}
		} else {
			setPortError("");
		}

		if (hasErr) {
			if (!cleanHost) hostRef.current?.focus();
			else portRef.current?.focus();
			return;
		}

		const remote: RemoteSpaceConfig = {
			kind,
			host: cleanHost,
			...(dir.trim() ? { remoteDir: dir.trim() } : {}),
			...(parsedPort !== undefined ? { port: parsedPort } : {}),
		};
		setError("");
		setBusy(true);
		try {
			const result = await window.orquestra.testRemoteSpace(remote);
			if (result.ok) onCreate(remote);
			else setError(result.error || "Ambiente indisponível.");
		} catch {
			setError("Não foi possível validar o ambiente.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<ModalDialog
			open
			size="sm"
			title="Novo ambiente"
			subtitle="Conecte um espaço remoto via SSH, container ou sessão tmux local"
			ariaLabel="Novo ambiente"
			closeLabel="Fechar novo ambiente"
			icon={<Server size={17} />}
			onRequestClose={onClose}
			onClose={onClose}
			autoFocusSelector="#env-host"
		>
			<form className="orq-form-card" noValidate onSubmit={(e) => void handleSubmit(e)}>
				<div className="orq-field">
					<label className="orq-field-label" htmlFor="env-kind">
						Tipo de ambiente
					</label>
					<ChoiceField
						id="env-kind"
						className="orq-select"
						value={kind}
						disabled={busy}
						onChange={(e) => {
							const next = e.target.value as RemoteSpaceKind;
							setKind(next);
							setHost(next === "tmux" ? "orquestra" : "");
							setHostError("");
							setPortError("");
							setDir("");
							setError("");
						}}
					>
						{Object.entries(environments).map(([key, [label]]) => (
							<option key={key} value={key}>
								{label}
							</option>
						))}
					</ChoiceField>
				</div>

				<div className="orq-field">
					<label className="orq-field-label" htmlFor="env-host">
						{environments[kind][1]}
					</label>
					<input
						ref={hostRef}
						id="env-host"
						name="envHost"
						type="text"
						className="orq-input orq-input-mono"
						spellCheck={false}
						disabled={busy}
						value={host}
						data-autofocus
						placeholder={environments[kind][2]}
						aria-invalid={hostError ? "true" : undefined}
						aria-describedby={hostError ? "env-host-error" : undefined}
						onChange={(e) => {
							setHost(e.target.value);
							if (hostError) setHostError("");
						}}
					/>
					{hostError && (
						<span id="env-host-error" className="orq-field-error">
							<AlertTriangle size={12} aria-hidden="true" />
							{hostError}
						</span>
					)}
				</div>

				{kind === "ssh" && (
					<div className="orq-field">
						<label className="orq-field-label" htmlFor="env-port">
							Porta SSH (opcional)
						</label>
						<input
							ref={portRef}
							id="env-port"
							name="envPort"
							type="number"
							inputMode="numeric"
							className="orq-input orq-input-mono"
							disabled={busy}
							min={1}
							max={65535}
							placeholder="22"
							value={port}
							aria-invalid={portError ? "true" : undefined}
							aria-describedby={portError ? "env-port-error" : undefined}
							onChange={(e) => {
								setPort(e.target.value);
								if (portError) setPortError("");
							}}
						/>
						{portError && (
							<span id="env-port-error" className="orq-field-error">
								<AlertTriangle size={12} aria-hidden="true" />
								{portError}
							</span>
						)}
					</div>
				)}

				<div className="orq-field">
					<label className="orq-field-label" htmlFor="env-dir">
						Diretório inicial (opcional)
					</label>
					<input
						id="env-dir"
						name="envDir"
						type="text"
						className="orq-input orq-input-mono"
						spellCheck={false}
						disabled={busy}
						placeholder="ex.: /home/usuario/projetos"
						value={dir}
						onChange={(e) => setDir(e.target.value)}
					/>
				</div>

				{kind === "sandbox" && (
					<div className="orq-field-hint">
						Usa uma imagem já instalada localmente. Os arquivos do container são descartados ao
						sair.
					</div>
				)}

				{error && (
					<div role="alert" className="orq-alert orq-alert-error">
						<AlertTriangle size={15} aria-hidden="true" />
						<span className="orq-alert-text">{error}</span>
					</div>
				)}

				<div className="orq-form-actions">
					<button type="button" className="btn" onClick={onClose}>
						Cancelar
					</button>
					<button type="submit" className="btn accent" aria-disabled={busy}>
						{busy ? "Validando…" : "Testar e criar"}
					</button>
				</div>
			</form>
		</ModalDialog>
	);
}
