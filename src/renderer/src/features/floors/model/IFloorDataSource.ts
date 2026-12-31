import type { GitReply } from "../../../../../shared/git.ts";
import type { Floor, FloorActionResult, FloorStatusState } from "../../../../../shared/types.ts";

export interface CreateFloorRequest {
	readonly workspaceId: string;
	readonly name: string;
	readonly branch?: string;
	readonly existingBranch?: boolean;
	readonly noGit?: boolean;
	readonly copyMode?: boolean;
	readonly dirPath?: string;
}

export interface LandFloorRequest {
	readonly workspaceId: string;
	readonly floorId: string;
	readonly intoBranch?: string;
	readonly deleteBranch?: boolean;
	readonly keepFloor?: boolean;
}

export interface DeleteFloorRequest {
	readonly workspaceId: string;
	readonly floorId: string;
	readonly keepBranch?: boolean;
	readonly keepFolder?: boolean;
}

export interface UnloadFloorRequest {
	readonly workspaceId: string;
	readonly floorId: string;
}

export interface OpenPrRequest {
	readonly dir: string;
	readonly title: string;
	readonly body: string;
	readonly base?: string;
}

export interface IFloorDataSource {
	createFloor(req: CreateFloorRequest): Promise<FloorActionResult>;
	landFloor(req: LandFloorRequest): Promise<FloorActionResult>;
	deleteFloor(req: DeleteFloorRequest): Promise<FloorActionResult>;
	floorUnload(req: UnloadFloorRequest): Promise<number>;
	killPtys(nodeIds: string[]): Promise<number>;
	openPr(req: OpenPrRequest): Promise<GitReply>;
}

export const FLOOR_STATUS_OPTIONS: readonly FloorStatusState[] = [
	"idle",
	"working",
	"blocked",
	"review",
	"done",
];

export const FLOOR_STATUS_LABELS: Record<FloorStatusState, string> = {
	idle: "Ocioso",
	working: "Em andamento",
	blocked: "Bloqueado",
	review: "Revisão",
	done: "Concluído",
};

export const FLOOR_STATUS_COLORS: Record<FloorStatusState, string> = {
	idle: "#737373",
	working: "#3b82f6",
	blocked: "#f87171",
	review: "#f59e0b",
	done: "#34d399",
};

const SAFE_BRANCH_RE = /^[a-zA-Z0-9._/-]+$/;
const UNSAFE_NAME_RE = /[\0\r\n]/;

export function isValidFloorStatus(value: string): value is FloorStatusState {
	return (
		value === "idle" ||
		value === "working" ||
		value === "blocked" ||
		value === "review" ||
		value === "done"
	);
}

export function validateFloorName(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return "Informe um nome para o andar.";
	if (trimmed.length > 60) return "O nome do andar deve ter no máximo 60 caracteres.";
	if (UNSAFE_NAME_RE.test(trimmed)) return "O nome do andar contém caracteres inválidos.";
	return null;
}

export function validateBranchName(raw?: string): string | null {
	if (raw === undefined) return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith("-") || trimmed.includes("..") || trimmed.endsWith("/")) {
		return "Nome de branch Git inválido.";
	}
	if (!SAFE_BRANCH_RE.test(trimmed)) {
		return "A branch deve conter apenas letras, números, '.', '_', '-' ou '/'.";
	}
	return null;
}

export function isGroundFloor(floor: Floor): boolean {
	return Boolean(floor.isGround || floor.id === "floor-ground");
}
