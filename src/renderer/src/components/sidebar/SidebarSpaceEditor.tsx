import { Check, Trash2 } from "lucide-react";
import { type CSSProperties, type RefObject, useState } from "react";
import type { RemoteSpaceConfig, RemoteSpaceKind, Space } from "../../../../shared/types.ts";
import { ChoiceField } from "../ChoiceField.tsx";
import { SPACE_COLORS } from "./sidebar-helpers.ts";

interface SidebarSpaceEditorProps {
	activeSpace: Space;
	spacesCount: number;
	workspacesInSpaceCount: number;
	spaceEditTriggerRef: RefObject<HTMLButtonElement | null>;
	onEditSpace: (
		spaceId: string,
		patch: { name?: string; color?: string; remote?: RemoteSpaceConfig | null },
	) => void;
	onTestRemoteSpace?: (
		remote: RemoteSpaceConfig,
	) => Promise<{ ok: boolean; message?: string; error?: string }>;
	onDeleteSpace?: (spaceId: string) => void;
	onClose: () => void;
}

/** Popover de edição de nome, modo remoto, cor e exclusão do espaço ativo. */
export function SidebarSpaceEditor({
	activeSpace,
	spacesCount,
	workspacesInSpaceCount,
	spaceEditTriggerRef,
	onEditSpace,
	onTestRemoteSpace,
	onDeleteSpace,
	onClose,
}: SidebarSpaceEditorProps) {
	const [spaceNameDraft, setSpaceNameDraft] = useState(activeSpace.name);
	const [remoteKindDraft, setRemoteKindDraft] = useState<"local" | RemoteSpaceKind>(
		activeSpace.remote?.kind ?? "local",
	);
	const [remoteHostDraft, setRemoteHostDraft] = useState(activeSpace.remote?.host ?? "");
	const [remotePortDraft, setRemotePortDraft] = useState(
		activeSpace.remote?.port ? String(activeSpace.remote.port) : "",
	);
	const [remoteDirDraft, setRemoteDirDraft] = useState(activeSpace.remote?.remoteDir ?? "");
	const [remoteTestMsg, setRemoteTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
	const [confirmDeleteSpace, setConfirmDeleteSpace] = useState(false);

	return (
		<div className="space-edit-popover" role="region" aria-label={`Editar espaço ${activeSpace.name}`}>
			<div className="orq-field" style={{ gap: 4 }}>
				<label htmlFor="space-edit-name" className="orq-field-label">
					Nome do espaço
				</label>
				<input
					id="space-edit-name"
					type="text"
					className="orq-input"
					style={{ width: "100%", minHeight: 30, height: 30, fontSize: "var(--ui-label)" }}
					value={spaceNameDraft}
					autoFocus
					spellCheck={false}
					onChange={(e) => setSpaceNameDraft(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && spaceNameDraft.trim()) {
							e.preventDefault();
							onEditSpace(activeSpace.id, { name: spaceNameDraft.trim() });
							onClose();
						} else if (e.key === "Escape") {
							e.preventDefault();
							e.stopPropagation();
							onClose();
							window.requestAnimationFrame(() => spaceEditTriggerRef.current?.focus());
						}
					}}
				/>
			</div>
			<div className="orq-field" style={{ gap: 4 }}>
				<label htmlFor="space-edit-mode" className="orq-field-label">
					Modo de execução
				</label>
				<ChoiceField
					id="space-edit-mode"
					className="orq-select orq-select-compact"
					style={{ width: "100%" }}
					value={remoteKindDraft}
					onChange={(e) => {
						setRemoteKindDraft(e.target.value as "local" | RemoteSpaceKind);
						setRemoteTestMsg(null);
					}}
				>
					<option value="local">Local (esta máquina)</option>
					<option value="ssh">Remoto SSH</option>
					<option value="docker">Container Docker</option>
					<option value="podman">Container Podman</option>
					<option value="tmux">tmux local</option>
					<option value="sandbox">Docker efêmero</option>
				</ChoiceField>
				{remoteKindDraft !== "local" && (
					<>
						<input
							type="text"
							aria-label={
								remoteKindDraft === "ssh"
									? "Host SSH"
									: remoteKindDraft === "tmux"
										? "Prefixo da sessão tmux"
										: remoteKindDraft === "sandbox"
											? "Imagem Docker local"
											: "Nome ou ID do container"
							}
							className="orq-input orq-input-mono"
							spellCheck={false}
							style={{ minHeight: 30, fontSize: "var(--ui-label)" }}
							placeholder={
								remoteKindDraft === "ssh"
									? "usuario@servidor"
									: remoteKindDraft === "tmux"
										? "prefixo da sessão"
										: remoteKindDraft === "sandbox"
											? "imagem local (ex. alpine:3)"
											: "nome-ou-id-container"
							}
							value={remoteHostDraft}
							onChange={(e) => setRemoteHostDraft(e.target.value)}
						/>
						<div style={{ display: "flex", gap: 5 }}>
							{remoteKindDraft === "ssh" && (
								<input
									type="number"
									aria-label="Porta SSH"
									className="orq-input orq-input-mono"
									style={{ width: 72, minHeight: 30, fontSize: "var(--ui-label)" }}
									placeholder="22"
									value={remotePortDraft}
									onChange={(e) => setRemotePortDraft(e.target.value)}
								/>
							)}
							<input
								type="text"
								aria-label="Diretório remoto"
								className="orq-input orq-input-mono"
								spellCheck={false}
								style={{ flex: 1, minHeight: 30, fontSize: "var(--ui-label)" }}
								placeholder="/caminho/remoto"
								value={remoteDirDraft}
								onChange={(e) => setRemoteDirDraft(e.target.value)}
							/>
						</div>
						{onTestRemoteSpace && remoteHostDraft.trim() && (
							<button
								type="button"
								className="btn"
								style={{ height: 28, fontSize: "var(--ui-label)" }}
								onClick={() => {
									const port = Number(remotePortDraft);
									const cfg: RemoteSpaceConfig = {
										kind: remoteKindDraft,
										host: remoteHostDraft.trim(),
										...(remoteKindDraft === "ssh" && Number.isInteger(port) && port > 0
											? { port }
											: {}),
										...(remoteDirDraft.trim() ? { remoteDir: remoteDirDraft.trim() } : {}),
									};
									void onTestRemoteSpace(cfg).then((res) =>
										setRemoteTestMsg({
											ok: res.ok,
											text: res.ok ? res.message || "Conexão OK" : res.error || "Falhou",
										}),
									);
								}}
							>
								Testar conexão
							</button>
						)}
						{remoteTestMsg && (
							<div
								role={remoteTestMsg.ok ? "status" : "alert"}
								style={{
									fontSize: "var(--ui-label)",
									color: remoteTestMsg.ok ? "#6ee7b7" : "#fca5a5",
								}}
							>
								{remoteTestMsg.text}
							</div>
						)}
					</>
				)}
			</div>
			<div className="space-edit-row">
				<div className="color-dot-row" role="group" aria-label="Cor do espaço">
					{SPACE_COLORS.map((c) => {
						const selectedColor = activeSpace.color === c;
						return (
							<button
								key={c}
								type="button"
								aria-label={`Cor do espaço ${c}`}
								aria-pressed={selectedColor}
								className={`color-dot-btn ${selectedColor ? "active" : ""}`}
								style={{ "--swatch-color": c } as CSSProperties}
								onClick={() => onEditSpace(activeSpace.id, { color: c })}
							>
								{selectedColor && (
									<Check size={9} strokeWidth={3} aria-hidden="true" style={{ color: "#111" }} />
								)}
							</button>
						);
					})}
				</div>
				<div className="space-edit-actions">
					{spacesCount > 1 && onDeleteSpace && (
						<button
							type="button"
							className="icon-btn danger"
							title="Excluir espaço"
							aria-label={`Excluir espaço ${activeSpace.name}`}
							onClick={() => {
								if (workspacesInSpaceCount > 0 && !confirmDeleteSpace) {
									setConfirmDeleteSpace(true);
									return;
								}
								onDeleteSpace(activeSpace.id);
								setConfirmDeleteSpace(false);
								onClose();
							}}
						>
							<Trash2 size={13} aria-hidden="true" />
						</button>
					)}
					<button
						type="button"
						className="btn"
						style={{ height: 28, fontSize: "var(--ui-label)", padding: "0 12px" }}
						onClick={() => {
							const port = Number(remotePortDraft);
							const remotePatch: RemoteSpaceConfig | null =
								remoteKindDraft === "local" || !remoteHostDraft.trim()
									? null
									: {
											kind: remoteKindDraft,
											host: remoteHostDraft.trim(),
											...(remoteKindDraft === "ssh" &&
											Number.isInteger(port) &&
											port >= 1 &&
											port <= 65535
												? { port }
												: {}),
											...(remoteDirDraft.trim()
												? { remoteDir: remoteDirDraft.trim() }
												: {}),
										};
							onEditSpace(activeSpace.id, {
								...(spaceNameDraft.trim() ? { name: spaceNameDraft.trim() } : {}),
								remote: remotePatch,
							});
							onClose();
						}}
					>
						Salvar
					</button>
				</div>
				{confirmDeleteSpace && onDeleteSpace && (
					<div
						className="orq-confirm-bar"
						role="region"
						aria-label="Confirmar exclusão do espaço"
						style={{ padding: "7px 8px", fontSize: "var(--ui-label)" }}
					>
						<span>Excluir espaço e mover seus workspaces?</span>
						<div className="orq-confirm-actions">
							<button
								type="button"
								className="btn btn-sm"
								autoFocus
								onClick={() => setConfirmDeleteSpace(false)}
							>
								Cancelar
							</button>
							<button
								type="button"
								className="btn btn-sm danger"
								onClick={() => {
									onDeleteSpace(activeSpace.id);
									setConfirmDeleteSpace(false);
									onClose();
								}}
							>
								Excluir
							</button>
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
