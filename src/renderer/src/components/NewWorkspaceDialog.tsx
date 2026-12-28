import { FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";

interface NewWorkspaceDialogProps {
	open: boolean;
	defaultDir: string;
	onClose: () => void;
	onCreate: (name: string, rootDir: string) => void;
}

export function NewWorkspaceDialog({
	open,
	defaultDir,
	onClose,
	onCreate,
}: NewWorkspaceDialogProps) {
	const [name, setName] = useState("");
	const [rootDir, setRootDir] = useState(defaultDir);
	const [error, setError] = useState("");

	useEffect(() => {
		if (!open) return;
		setName("");
		setRootDir(defaultDir);
		setError("");
	}, [open, defaultDir]);

	if (!open) return null;

	const handlePick = async () => {
		const picked = await window.orquestra.pickDirectory(rootDir || defaultDir);
		if (!picked) return;
		setRootDir(picked);
		if (!name.trim()) {
			const base = picked.split("/").filter(Boolean).pop();
			if (base) setName(base);
		}
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim()) {
			setError("Informe um nome para o workspace.");
			return;
		}
		if (!rootDir.trim()) {
			setError("Escolha a pasta raiz do workspace.");
			return;
		}
		onCreate(name.trim(), rootDir.trim());
		onClose();
	};

	return (
		<div
			className="modal-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label="Novo workspace"
			onClick={onClose}
			onKeyDown={(e) => {
				if (e.key === "Escape") onClose();
			}}
		>
			<div className="modal-card" onClick={(e) => e.stopPropagation()}>
				<h3>Novo workspace</h3>
				<form onSubmit={handleSubmit}>
					<div className="field">
						<label htmlFor="ws-name-input">Nome</label>
						<input
							id="ws-name-input"
							type="text"
							className="text-input"
							placeholder="ex.: orquestra, backend-api..."
							value={name}
							autoFocus
							onChange={(e) => {
								setName(e.target.value);
								setError("");
							}}
						/>
					</div>

					<div className="field">
						<label htmlFor="ws-dir-input">Diretório raiz</label>
						<div className="field-row">
							<input
								id="ws-dir-input"
								type="text"
								className="text-input"
								value={rootDir}
								onChange={(e) => {
									setRootDir(e.target.value);
									setError("");
								}}
							/>
							<button type="button" className="btn" onClick={() => void handlePick()}>
								<FolderOpen size={14} />
								Pasta
							</button>
						</div>
					</div>

					{error && <div className="field-error" role="alert">{error}</div>}

					<div className="modal-actions">
						<button type="button" className="btn" onClick={onClose}>
							Cancelar
						</button>
						<button type="submit" className="btn accent">
							Criar workspace
						</button>
					</div>
				</form>
			</div>
		</div>
	);
}
