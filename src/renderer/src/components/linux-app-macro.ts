/**
 * Gravador leve de macros no Portal de Apps Linux.
 * Converte eventos capturados no `<canvas>` do noVNC em um script shell pronto
 * com comandos `orquestra app ...` para agentes de IA e rotinas.
 */

export type RecordedMacroEvent =
	| { kind: "click"; x: number; y: number; button: "left" | "middle" | "right" }
	| { kind: "key"; key: string }
	| { kind: "type"; text: string };

export function shellQuote(value: string): string {
	return `'${value.replaceAll("'", "'\\''")}'`;
}

export function normalizeMacroKey(ev: {
	key: string;
	ctrlKey?: boolean;
	altKey?: boolean;
	shiftKey?: boolean;
}): { kind: "key"; key: string } | { kind: "type"; text: string } | null {
	const k = ev.key;
	if (!k || k === "Control" || k === "Shift" || k === "Alt" || k === "Meta") return null;

	const mods: string[] = [];
	if (ev.ctrlKey) mods.push("ctrl");
	if (ev.altKey) mods.push("alt");
	if (ev.shiftKey && k.length > 1) mods.push("shift");

	const specialMap: Record<string, string> = {
		Enter: "enter",
		Escape: "esc",
		Tab: "tab",
		Backspace: "backspace",
		Delete: "delete",
		ArrowUp: "up",
		ArrowDown: "down",
		ArrowLeft: "left",
		ArrowRight: "right",
		Home: "home",
		End: "end",
		PageUp: "pageup",
		PageDown: "pagedown",
		" ": "space",
	};

	if (mods.length > 0) {
		const base = specialMap[k] ?? k.toLowerCase();
		return { kind: "key", key: [...mods, base].join("+") };
	}
	if (specialMap[k]) {
		return { kind: "key", key: specialMap[k]! };
	}
	if (k.length === 1) {
		return { kind: "type", text: k };
	}
	if (/^F\d{1,2}$/i.test(k)) {
		return { kind: "key", key: k.toLowerCase() };
	}
	return null;
}

/**
 * Agrupa caracteres digitados em sequência para gerar comandos `app type` limpos.
 */
export function compactMacroEvents(events: readonly RecordedMacroEvent[]): RecordedMacroEvent[] {
	const out: RecordedMacroEvent[] = [];
	for (const ev of events) {
		const prev = out[out.length - 1];
		if (ev.kind === "type" && prev?.kind === "type") {
			out[out.length - 1] = { kind: "type", text: prev.text + ev.text };
		} else {
			out.push(ev);
		}
	}
	return out;
}

export function formatMacroScript(
	targetName: string,
	events: readonly RecordedMacroEvent[],
): string {
	const target = shellQuote(targetName);
	const compacted = compactMacroEvents(events);
	const lines = [
		`#!/usr/bin/env bash`,
		`# Macro gravada no Orquestra para ${targetName} (${compacted.length} passo(s))`,
		`set -euo pipefail`,
	];
	for (const ev of compacted) {
		if (ev.kind === "click") {
			const flag = ev.button === "right" ? " --right" : ev.button === "middle" ? " --middle" : "";
			lines.push(`orquestra app click ${target} ${Math.round(ev.x)} ${Math.round(ev.y)}${flag}`);
		} else if (ev.kind === "key") {
			lines.push(`orquestra app key ${target} ${shellQuote(ev.key)}`);
		} else {
			lines.push(`orquestra app type ${target} -- ${shellQuote(ev.text)}`);
		}
	}
	return `${lines.join("\n")}\n`;
}
