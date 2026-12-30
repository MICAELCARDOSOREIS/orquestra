/**
 * Helpers de controle por teclado (`wtype`) e formatação de erros de ferramentas
 * CLI auxiliares (`grim`, `wtype`) do Portal de Apps Linux.
 */

const WTYPE_MODIFIER_MAP: Record<string, string> = {
	ctrl: "ctrl",
	control: "ctrl",
	alt: "alt",
	shift: "shift",
	super: "logo",
	meta: "logo",
	logo: "logo",
};

const WTYPE_KEY_MAP: Record<string, string> = {
	enter: "Return",
	return: "Return",
	esc: "Escape",
	escape: "Escape",
	tab: "Tab",
	space: "space",
	backspace: "BackSpace",
	delete: "Delete",
	del: "Delete",
	up: "Up",
	down: "Down",
	left: "Left",
	right: "Right",
	home: "Home",
	end: "End",
	pageup: "Prior",
	pagedown: "Next",
	f1: "F1",
	f2: "F2",
	f3: "F3",
	f4: "F4",
	f5: "F5",
	f6: "F6",
	f7: "F7",
	f8: "F8",
	f9: "F9",
	f10: "F10",
	f11: "F11",
	f12: "F12",
};

/**
 * Converte uma especificação de tecla ou atalho (ex.: `enter`, `ctrl+shift+t`)
 * em argumentos seguros para `wtype`, sem uso de shell.
 */
export function buildWtypeKeyArgs(spec: string): string[] {
	if (typeof spec !== "string" || /[\0\r\n]/.test(spec)) {
		throw new Error("Especificação de tecla contém caracteres de controle inválidos.");
	}
	const trimmed = spec.trim();
	if (!trimmed) {
		throw new Error("Informe uma tecla ou atalho válido.");
	}

	const rawParts = trimmed.split("+").map((part) => part.trim());
	if (rawParts.some((part) => !part || /\s/.test(part))) {
		throw new Error(`Especificação de tecla inválida: "${spec}".`);
	}

	const keyRaw = rawParts[rawParts.length - 1]!;
	const modRaws = rawParts.slice(0, -1);

	const modifiers: string[] = [];
	for (const modRaw of modRaws) {
		const mod = WTYPE_MODIFIER_MAP[modRaw.toLowerCase()];
		if (!mod) {
			throw new Error(`Modificador de tecla desconhecido: "${modRaw}".`);
		}
		if (!modifiers.includes(mod)) {
			modifiers.push(mod);
		}
	}

	if (modRaws.length === 0 && WTYPE_MODIFIER_MAP[keyRaw.toLowerCase()]) {
		throw new Error(`Informe uma tecla principal além do modificador "${keyRaw}".`);
	}

	const mappedKey = WTYPE_KEY_MAP[keyRaw.toLowerCase()] ?? keyRaw;
	const args: string[] = [];
	for (const mod of modifiers) {
		args.push("-M", mod);
	}
	args.push("-k", mappedKey);
	for (let i = modifiers.length - 1; i >= 0; i--) {
		args.push("-m", modifiers[i]!);
	}
	return args;
}

export function formatCliToolError(tool: string, err: unknown): string {
	const errObj = err as NodeJS.ErrnoException & { stderr?: string; killed?: boolean };
	if (errObj?.code === "ENOENT") {
		return `Utilitário "${tool}" não encontrado no sistema.`;
	}
	if (errObj?.killed) {
		return `Tempo esgotado ao executar "${tool}".`;
	}
	const stderr = typeof errObj?.stderr === "string" ? errObj.stderr.trim() : "";
	if (stderr) {
		return `Falha ao executar "${tool}": ${stderr}`;
	}
	return err instanceof Error ? err.message : String(err);
}
