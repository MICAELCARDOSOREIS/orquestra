import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, FolderCog, FolderOpen, RefreshCw } from "lucide-react";

export function Storage() {
	const [currentDir, setCurrentDir] = useState<string>("");
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const loadInfo = useCallback(async () => {
		const bridge = typeof window !== "undefined" ? window.orquestra : undefined;
		if (!bridge?.storageInfo) {
			setLoading(false);
			setError("A ponte de localização de armazenamento ainda não está conectada no preload.");
			return;
		}
		setError(null);
		setLoading(true);
		try {
			const dir = await bridge.storageInfo();
			setCurrentDir(dir);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Erro ao consultar a pasta de dados.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadInfo();
	}, [loadInfo]);

	const handlePick = async () => {
		const bridge = typeof window !== "undefined" ? window.orquestra : undefined;
		if (!bridge?.storagePick) {
			setError("A seleção de pasta ainda não está disponível neste ambiente.");
			return;
		}
		setBusy(true);
		setError(null);
		setMessage(null);
		try {
			const resultMsg = await bridge.storagePick();
			setMessage(resultMsg);
			await loadInfo();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Erro ao configurar nova pasta.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<section className="storage-card" aria-label="Localização dos dados e backups">
			<header className="storage-header">
				<FolderCog size={18} aria-hidden="true" />
				<div>
					<h3>Localização de dados e backups</h3>
					<p>
						Configure uma pasta personalizada para salvar o estado do workspace e os backups locais.
					</p>
				</div>
			</header>

			<div className="storage-path-box">
				<span className="storage-path-label">Diretório atual</span>
				<bdi className="storage-path-value">
					{loading ? "Carregando…" : currentDir || "Não disponível"}
				</bdi>
			</div>

			<div role="note" className="orq-alert orq-alert-info">
				<AlertTriangle size={15} aria-hidden="true" />
				<span className="orq-alert-text">
					Ao escolher uma nova pasta, o Orquestra cria uma subpasta nova e copia apenas o estado e
					os backups diretos, sem sobrescrever arquivos existentes. Originais e partições Electron
					não são movidos nem excluídos. Reinicie o aplicativo para aplicar a troca.
				</span>
			</div>

			{message && (
				<div role="status" className="orq-alert orq-alert-info">
					<CheckCircle2 size={15} aria-hidden="true" />
					<span className="orq-alert-text">{message}</span>
				</div>
			)}

			{error && (
				<div role="alert" className="orq-alert orq-alert-error">
					<AlertTriangle size={15} aria-hidden="true" />
					<span className="orq-alert-text">{error}</span>
				</div>
			)}

			<div className="storage-actions">
				<button
					type="button"
					className="btn"
					aria-disabled={busy || loading}
					onClick={() => {
						if (!busy && !loading) void handlePick();
					}}
				>
					<FolderOpen size={14} aria-hidden="true" />
					{busy ? "Copiando…" : "Escolher nova pasta…"}
				</button>

				<button
					type="button"
					className="btn"
					aria-disabled={busy || loading}
					onClick={() => {
						if (!busy && !loading) void loadInfo();
					}}
				>
					<RefreshCw size={14} aria-hidden="true" />
					Atualizar
				</button>
			</div>
		</section>
	);
}
