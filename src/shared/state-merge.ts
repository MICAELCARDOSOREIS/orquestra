/**
 * Mesclagem de três vias para estado imutável serializável.
 *
 * `base` é o último estado comum, `local` traz edições ainda não gravadas e `remote`
 * é o estado mais novo do outro lado. Só o que mudou em `local` sobrescreve `remote`.
 * Listas de itens com `id` são mescladas item a item; as demais são atômicas.
 */

type Rec = Record<string, unknown>;
type Identified = Rec & { id: string };

function isRecord(value: unknown): value is Rec {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdentifiedList(value: unknown): value is Identified[] {
	return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.id === "string");
}

export function deepEqual(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (Array.isArray(a) && Array.isArray(b)) {
		return a.length === b.length && a.every((item, i) => deepEqual(item, b[i]));
	}
	if (!isRecord(a) || !isRecord(b)) return false;
	for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
		if (!deepEqual(a[key], b[key])) return false;
	}
	return true;
}

function mergeLists(base: Identified[], local: Identified[], remote: Identified[]): Identified[] {
	const baseById = new Map(base.map((item) => [item.id, item]));
	const localById = new Map(local.map((item) => [item.id, item]));
	const remoteById = new Map(remote.map((item) => [item.id, item]));
	const resolve = (id: string): Identified | null => {
		const b = baseById.get(id);
		const l = localById.get(id);
		const r = remoteById.get(id);
		if (l && r) return mergeValue(b, l, r) as Identified;
		// Ausente de um lado: se existia na base foi excluído; senão, é um item novo do outro lado.
		if (b) return null;
		return l ?? r ?? null;
	};
	const reordered =
		local.map((i) => i.id).filter((id) => baseById.has(id)).join("\0") !==
		base.map((i) => i.id).filter((id) => localById.has(id)).join("\0");
	const [first, second] = reordered ? [local, remote] : [remote, local];
	const ids = new Set([...first, ...second].map((item) => item.id));
	return [...ids].map(resolve).filter((item): item is Identified => item !== null);
}

function mergeValue(base: unknown, local: unknown, remote: unknown): unknown {
	if (Object.is(local, base)) return remote;
	if (isIdentifiedList(local) && isIdentifiedList(remote) && (base === undefined || isIdentifiedList(base))) {
		return mergeLists(base ?? [], local, remote);
	}
	if (isRecord(local) && isRecord(remote)) {
		const b = isRecord(base) ? base : {};
		const out: Rec = {};
		for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
			const value = mergeValue(b[key], local[key], remote[key]);
			if (value !== undefined) out[key] = value;
		}
		return out;
	}
	return deepEqual(local, base) ? remote : local;
}

export function mergeThreeWay<T extends object>(base: T, local: T, remote: T): T {
	return mergeValue(base, local, remote) as T;
}
