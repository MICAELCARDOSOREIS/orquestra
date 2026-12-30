import { useEffect, useState } from "react";
import type { Preferences } from "../../../shared/preferences.ts";

const groups: Record<string, Partial<Record<keyof Preferences, string>>> = {
	Sistema: {
		confirmExit: "Pedir confirmação ao sair",
		tray: "Fechar para a bandeja do sistema",
		restore: "Retomar sessões de agentes compatíveis",
		persist: "Manter terminais abertos ao fechar o Orquestra (requer tmux)",
	},
	Notificações: {
		turns: "Resposta final de um agente no chat",
		questions: "Perguntas dos agentes",
		floors: "Andar bloqueado ou aguardando revisão",
		pullRequests: "Alterações locais em andares de pull requests",
		badge: "Exibir contador no ícone quando disponível",
		flash: "Destacar janela em segundo plano",
	},
	Atualizações: { updates: "Verificar versões no repositório ao iniciar" },
};
const actions: Record<string, string> = {
	Git: "git",
	Ambientes: "env",
	Atualizações: "updates",
	Sobre: "about",
};

export function Desktop({ page }: { page: string }) {
	const [prefs, setPrefs] = useState<Preferences>();
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState("");
	const check = async () => {
		setBusy(true);
		try {
			setResult(await window.orquestra.desktopInfo(actions[page]!));
		} catch {
			setResult("Não foi possível concluir a verificação.");
		} finally {
			setBusy(false);
		}
	};
	useEffect(() => {
		void window.orquestra
			.preferences()
			.then(setPrefs)
			.catch(() => setResult("Erro ao carregar preferências."));
		if (page === "Sobre") void check();
	}, []);
	return (
		<>
			{prefs &&
				Object.entries(groups[page] ?? {}).map(([key, label]) => (
					<label key={key}>
						<input
							type="checkbox"
							disabled={busy}
							checked={prefs[key as keyof Preferences]}
							onChange={async (e) => {
								setBusy(true);
								try {
									setPrefs(await window.orquestra.preferences({ ...prefs, [key]: e.target.checked }));
								} catch {
									setResult("Falha ao salvar a preferência.");
								} finally {
									setBusy(false);
								}
							}}
						/>
						{label}
					</label>
				))}
			{page === "Ambientes" && (
				<p>
					Edite o espaço na barra lateral para configurar SSH, Docker, Podman, tmux ou um container efêmero
					com imagem local.
				</p>
			)}
			{page === "Atualizações" && <p>A consulta lê as tags do remoto origin. A instalação é manual.</p>}
			{page === "Git" ? (
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: 10,
						flexWrap: "wrap",
						marginTop: 4,
						paddingTop: 10,
						borderTop: "1px solid var(--border-subtle)",
					}}
				>
					<span style={{ fontSize: "var(--ui-label)", color: "var(--text-secondary)" }}>
						Versões das CLIs locais (<code>git</code>, <code>gh</code>, <code>glab</code>)
					</span>
					<button
						type="button"
						className="btn"
						aria-disabled={busy}
						onClick={() => {
							if (!busy) void check();
						}}
					>
						{busy ? "Verificando…" : "Verificar agora"}
					</button>
				</div>
			) : (
				actions[page] &&
				page !== "Sobre" && (
					<button
						type="button"
						className="btn"
						aria-disabled={busy}
						onClick={() => {
							if (!busy) void check();
						}}
					>
						{busy ? "Verificando…" : "Verificar agora"}
					</button>
				)
			)}
			{result && (
				<p style={{ whiteSpace: "pre-wrap", lineHeight: 1.8 }} role="status">
					{result}
				</p>
			)}
		</>
	);
}
