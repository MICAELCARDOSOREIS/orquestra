import { useEffect, useMemo, useState } from "react";
import { encode } from "uqr";
import { useMobileAccess } from "../viewmodel/useMobileAccess.ts";

function QrCode({ text }: { text: string }) {
	const { path, size } = useMemo(() => {
		const qr = encode(text, { border: 2 });
		return {
			size: qr.size,
			path: qr.data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join(""),
		};
	}, [text]);
	return (
		<svg className="mobile-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code para conectar o celular" shapeRendering="crispEdges">
			<path d={path} />
		</svg>
	);
}

/** Acesso à Central pelo celular, só pela rede Tailscale e com aparelhos pareados. */
export function MobileAccessSettings() {
	const { status, pairing, busy, error, setEnabled, pair, revoke } = useMobileAccess();
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!pairing) return;
		const timer = window.setInterval(() => setNow(Date.now()), 1_000);
		return () => window.clearInterval(timer);
	}, [pairing]);
	const remaining = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / 1_000)) : 0;

	return (
		<fieldset className="agent-integrations">
			<legend>Central no celular</legend>
			<p>
				Veja os agentes, responda pedidos e envie instruções pelo navegador do celular. Funciona só pela sua rede
				Tailscale. Um aparelho conectado pode aprovar comandos neste computador.
			</p>
			{status && (
				<label>
					<input type="checkbox" checked={status.enabled} disabled={busy} onChange={(e) => void setEnabled(e.target.checked)} />
					Permitir acesso pelo celular
				</label>
			)}
			{(error || status?.error) && <p role="alert">{error || status?.error}</p>}
			{status?.url && (
				<>
					<small>{status.url}</small>
					{pairing && remaining > 0 ? (
						<div className="mobile-pairing">
							<QrCode text={pairing.link} />
							<p>
								Leia com a câmera ou abra o endereço acima e digite <strong>{pairing.code}</strong>. Vale por{" "}
								{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")} e para um aparelho.
							</p>
						</div>
					) : (
						<button type="button" className="btn btn-sm" disabled={busy} onClick={() => void pair()}>
							Conectar um aparelho
						</button>
					)}
				</>
			)}
			{status && status.devices.length > 0 && (
				<ul className="mobile-devices" aria-label="Aparelhos conectados">
					{status.devices.map((device) => (
						<li key={device.id}>
							<span>
								{device.name}
								<small>Visto em {new Date(device.lastSeenAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</small>
							</span>
							<button type="button" className="btn btn-sm danger" aria-label={`Desconectar ${device.name}`} onClick={() => void revoke(device.id)}>
								Desconectar
							</button>
						</li>
					))}
				</ul>
			)}
		</fieldset>
	);
}
