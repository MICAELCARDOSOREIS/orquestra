import { AlertTriangle, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import "./Shortcuts.css";
import {
	SHORTCUT_DEFINITIONS,
	type ShortcutGroup,
	type ShortcutId,
	type ShortcutMap,
	findShortcutConflicts,
	formatCombo,
	getDefaultShortcuts,
	loadShortcuts,
	saveShortcuts,
	setRecordingShortcut,
	subscribeShortcuts,
	validateRecordedShortcut,
} from "./shortcuts-store.ts";

export * from "./shortcuts-store.ts";

const GROUPS: readonly ShortcutGroup[] = ["Geral", "Navegação", "Canvas e cards"];
const DEF_BY_ID = new Map(SHORTCUT_DEFINITIONS.map((def) => [def.id, def]));

export function Shortcuts() {
	const containerRef = useRef<HTMLDivElement>(null);
	const [shortcuts, setShortcuts] = useState<ShortcutMap>(() => loadShortcuts());
	const [recordingId, setRecordingId] = useState<ShortcutId | null>(null);
	const [recordError, setRecordError] = useState<string | null>(null);

	useEffect(() => {
		return subscribeShortcuts(setShortcuts);
	}, []);

	useEffect(() => {
		if (!recordingId) {
			setRecordingShortcut(false);
			return;
		}
		setRecordingShortcut(true);

		const dialog = containerRef.current?.closest("dialog");
		const cancelRecording = () => {
			setRecordingShortcut(false);
			setRecordingId(null);
			setRecordError(null);
		};

		const onKeyDown = (e: KeyboardEvent) => {
			// Se o <dialog> ancestral já fechou (ex.: botão X ou backdrop), encerra sem sequestrar a tecla.
			if (dialog && !dialog.open) {
				cancelRecording();
				return;
			}
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
			if (e.key === "Escape") {
				cancelRecording();
				return;
			}
			const result = validateRecordedShortcut(DEF_BY_ID.get(recordingId), e);
			if (result.status === "ignore") return;
			if (result.status === "error") {
				setRecordError(result.error);
				return;
			}
			const next: ShortcutMap = { ...shortcuts, [recordingId]: result.combo };
			setShortcuts(next);
			saveShortcuts(next);
			cancelRecording();
		};

		dialog?.addEventListener("close", cancelRecording);
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			dialog?.removeEventListener("close", cancelRecording);
			window.removeEventListener("keydown", onKeyDown, true);
			setRecordingShortcut(false);
		};
	}, [recordingId, shortcuts]);

	const conflicts = useMemo(() => findShortcutConflicts(shortcuts), [shortcuts]);
	const hasCustomizations = useMemo(
		() => SHORTCUT_DEFINITIONS.some((def) => shortcuts[def.id] !== def.defaultCombo),
		[shortcuts],
	);
	const conflictCount = conflicts.size;

	const toggleRecording = (id: ShortcutId) => {
		setRecordError(null);
		setRecordingId((current) => {
			const next = current === id ? null : id;
			setRecordingShortcut(next !== null);
			return next;
		});
	};

	const updateShortcut = (id: ShortcutId, combo: string) => {
		const next: ShortcutMap = { ...shortcuts, [id]: combo };
		setShortcuts(next);
		saveShortcuts(next);
	};

	const resetAll = () => {
		const defaults = getDefaultShortcuts();
		setRecordingShortcut(false);
		setRecordingId(null);
		setRecordError(null);
		setShortcuts(defaults);
		saveShortcuts(defaults);
	};

	return (
		<div className="orq-shortcuts" ref={containerRef}>
			<div className="orq-shortcuts-header">
				{recordError ? (
					<p className="orq-shortcuts-summary has-conflict" role="alert">
						<AlertTriangle size={13} aria-hidden="true" />
						{recordError}
					</p>
				) : conflictCount > 0 ? (
					<p className="orq-shortcuts-summary has-conflict" role="alert">
						<AlertTriangle size={13} aria-hidden="true" />
						{conflictCount} {conflictCount > 1 ? "atalhos em conflito" : "atalho em conflito"}
					</p>
				) : (
					<p className="orq-shortcuts-summary" role="status">
						Clique em um atalho para gravar uma nova combinação.
					</p>
				)}
				<button
					type="button"
					className="orq-shortcuts-reset-all"
					disabled={!hasCustomizations}
					onClick={resetAll}
				>
					<RotateCcw size={12} aria-hidden="true" />
					Restaurar padrões
				</button>
			</div>

			{GROUPS.map((group) => {
				const items = SHORTCUT_DEFINITIONS.filter((def) => def.group === group);
				return (
					<div className="orq-shortcuts-group" key={group}>
						<h4 className="orq-shortcuts-group-title">{group}</h4>
						{items.map((def) => {
							const combo = shortcuts[def.id];
							const isRecording = recordingId === def.id;
							const isDefault = combo === def.defaultCombo;
							const otherIds = conflicts.get(def.id) ?? [];
							const conflictNames = otherIds
								.map((otherId) => DEF_BY_ID.get(otherId)?.label ?? otherId)
								.join(", ");

							return (
								<div
									key={def.id}
									className={`orq-shortcut-row ${isRecording ? "recording" : ""} ${!isRecording && otherIds.length > 0 ? "conflict" : ""}`}
								>
									<div className="orq-shortcut-info">
										<span className="orq-shortcut-label">{def.label}</span>
										{isRecording && recordError && (
											<span className="orq-shortcut-conflict-note">
												<AlertTriangle size={11} aria-hidden="true" />
												{recordError}
											</span>
										)}
										{!isRecording && otherIds.length > 0 && (
											<span className="orq-shortcut-conflict-note">
												<AlertTriangle size={11} aria-hidden="true" />
												Conflito com: {conflictNames}
											</span>
										)}
									</div>
									<div className="orq-shortcut-controls">
										<button
											type="button"
											className={`orq-shortcut-key-btn ${isRecording ? "recording" : ""} ${!combo ? "empty" : ""} ${!isRecording && otherIds.length > 0 ? "conflict" : ""}`}
											aria-pressed={isRecording}
											aria-label={
												isRecording
													? `Gravando atalho para ${def.label}. Pressione Escape para cancelar.`
													: `Gravar atalho para ${def.label}. Atual: ${formatCombo(combo)}`
											}
											onClick={() => toggleRecording(def.id)}
										>
											{isRecording ? "Pressione teclas…" : formatCombo(combo)}
										</button>
										<button
											type="button"
											className="orq-shortcut-action-btn clear"
											disabled={!combo}
											title={`Limpar atalho de ${def.label}`}
											aria-label={`Limpar atalho de ${def.label}`}
											onClick={() => {
												if (isRecording) {
													setRecordingShortcut(false);
													setRecordingId(null);
													setRecordError(null);
												}
												updateShortcut(def.id, "");
											}}
										>
											<X size={13} aria-hidden="true" />
										</button>
										<button
											type="button"
											className="orq-shortcut-action-btn"
											disabled={isDefault}
											title={`Restaurar padrão (${formatCombo(def.defaultCombo)})`}
											aria-label={`Restaurar atalho padrão de ${def.label}`}
											onClick={() => {
												if (isRecording) {
													setRecordingShortcut(false);
													setRecordingId(null);
													setRecordError(null);
												}
												updateShortcut(def.id, def.defaultCombo);
											}}
										>
											<RotateCcw size={12} aria-hidden="true" />
										</button>
									</div>
								</div>
							);
						})}
					</div>
				);
			})}

			<p className="orq-shortcuts-hint">
				Pressione Esc durante a gravação para cancelar. Use Alt + 1–9 para alternar rapidamente
				entre workspaces do espaço ativo.
			</p>
		</div>
	);
}
