import { ArrowLeft, ArrowRight, Globe, Power, PowerOff, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MIN_NODE_HEIGHT, MIN_NODE_WIDTH } from "../../../shared/canvas-math.ts";
import type { PortalNode } from "../../../shared/types.ts";

interface ElectronWebview extends HTMLElement {
	src: string;
	goBack(): void;
	goForward(): void;
	reload(): void;
}

interface PortalCardProps {
	node: PortalNode;
	zoom: number;
	selected: boolean;
	connecting: boolean;
	onSelect: () => void;
	onUpdate: (patch: Partial<PortalNode>) => void;
}

function normalizeUrl(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "https://example.com";
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(trimmed)) return `http://${trimmed}`;
	return `https://${trimmed}`;
}

export function PortalCard({
	node,
	zoom,
	selected,
	connecting,
	onSelect,
	onUpdate,
}: PortalCardProps) {
	const webviewRef = useRef<ElectronWebview | null>(null);
	const [urlDraft, setUrlDraft] = useState(node.url);
	const [dragging, setDragging] = useState(false);
	const [unloaded, setUnloaded] = useState(false);

	useEffect(() => {
		setUrlDraft(node.url);
	}, [node.url]);

	const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		if ((e.target as HTMLElement).closest("button, input")) return;
		e.stopPropagation();
		onSelect();
		if (connecting) return;

		setDragging(true);
		const startX = e.clientX;
		const startY = e.clientY;
		const originX = node.x;
		const originY = node.y;

		const onMove = (ev: PointerEvent) => {
			onUpdate({
				x: Math.round(originX + (ev.clientX - startX) / zoom),
				y: Math.round(originY + (ev.clientY - startY) / zoom),
			});
		};
		const onUp = () => {
			setDragging(false);
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		onSelect();
		setDragging(true);
		const startX = e.clientX;
		const startY = e.clientY;
		const originW = node.width;
		const originH = node.height;

		const onMove = (ev: PointerEvent) => {
			onUpdate({
				width: Math.max(MIN_NODE_WIDTH + 100, Math.round(originW + (ev.clientX - startX) / zoom)),
				height: Math.max(MIN_NODE_HEIGHT + 80, Math.round(originH + (ev.clientY - startY) / zoom)),
			});
		};
		const onUp = () => {
			setDragging(false);
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	return (
		<section
			className={`canvas-card portal-card ${selected ? "selected" : ""} ${connecting ? "connect-target" : ""}`}
			aria-label={`Portal ${node.name}`}
			style={{
				left: node.x,
				top: node.y,
				width: node.width,
				height: node.height,
				zIndex: node.zIndex,
			}}
			onPointerDown={(e) => {
				e.stopPropagation();
				onSelect();
			}}
		>
			<div className="card-header portal-header" onPointerDown={handleHeaderPointerDown}>
				<div className="portal-nav">
					<Globe size={13} style={{ color: node.accent, flexShrink: 0 }} />
					<button
						type="button"
						className="card-mini-btn"
						title="Voltar"
						disabled={unloaded}
						onClick={() => webviewRef.current?.goBack()}
					>
						<ArrowLeft size={12} />
					</button>
					<button
						type="button"
						className="card-mini-btn"
						title="Avançar"
						disabled={unloaded}
						onClick={() => webviewRef.current?.goForward()}
					>
						<ArrowRight size={12} />
					</button>
					<button
						type="button"
						className="card-mini-btn"
						title="Recarregar"
						disabled={unloaded}
						onClick={() => webviewRef.current?.reload()}
					>
						<RotateCw size={12} />
					</button>
				</div>

				<form
					className="portal-url-form"
					onSubmit={(e) => {
						e.preventDefault();
						const next = normalizeUrl(urlDraft);
						setUrlDraft(next);
						setUnloaded(false);
						onUpdate({ url: next });
					}}
				>
					<input
						type="text"
						className="portal-url-input"
						value={urlDraft}
						aria-label="Endereço do portal"
						onChange={(e) => setUrlDraft(e.target.value)}
					/>
				</form>

				<button
					type="button"
					className="card-mini-btn"
					title={unloaded ? "Recarregar portal na memória" : "Descarregar portal (economizar RAM)"}
					aria-label={unloaded ? "Recarregar portal" : "Descarregar portal"}
					onClick={() => setUnloaded((v) => !v)}
				>
					{unloaded ? <Power size={12} /> : <PowerOff size={12} />}
				</button>
			</div>

			<div className="portal-body">
				{unloaded ? (
					<div
						style={{
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							justifyContent: "center",
							height: "100%",
							gap: 10,
							background: "#141414",
							color: "var(--text-secondary)",
						}}
					>
						<Globe size={24} style={{ opacity: 0.6 }} />
						<div>Portal descarregado para economizar RAM</div>
						<button type="button" className="btn accent" onClick={() => setUnloaded(false)}>
							Recarregar {node.url}
						</button>
					</div>
				) : (
					<webview
						ref={(el: HTMLElement | null) => {
							webviewRef.current = el as ElectronWebview | null;
						}}
						src={node.url}
						className="portal-webview"
					/>
				)}
				{(dragging || connecting) && <div className="portal-drag-shield" />}
			</div>

			<div className="resize-handle" onPointerDown={handleResizePointerDown} />
		</section>
	);
}
