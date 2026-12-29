import { ipcRenderer } from "electron";
import type {
	BackupCreateResult,
	BackupEntry,
	BackupRestoreResult,
	BackupSettings,
	BackupsInfoResponse,
	ClearAllCachesResult,
	DataFolderTarget,
	PortalClearMode,
	PortalStorageEntry,
	SettingsUpdateResult,
	SimpleActionResult,
} from "../shared/types.ts";

export type {
	BackupCreateResult,
	BackupEntry,
	BackupRestoreResult,
	BackupSettings,
	BackupsInfoResponse,
	ClearAllCachesResult,
	DataFolderTarget,
	PortalClearMode,
	PortalStorageEntry,
	SettingsUpdateResult,
	SimpleActionResult,
};

export const backups = {
	info: (): Promise<BackupsInfoResponse> => ipcRenderer.invoke("backups:info"),
	list: (): Promise<BackupEntry[]> => ipcRenderer.invoke("backups:list"),
	create: (): Promise<BackupCreateResult> => ipcRenderer.invoke("backups:create"),
	restore: (id: string): Promise<BackupRestoreResult> => ipcRenderer.invoke("backups:restore", id),
	remove: (id: string): Promise<SimpleActionResult> => ipcRenderer.invoke("backups:delete", id),
	openFolder: (target: DataFolderTarget): Promise<SimpleActionResult> =>
		ipcRenderer.invoke("backups:open-folder", target),
	updateSettings: (
		patch: Partial<Pick<BackupSettings, "autoEnabled" | "intervalMinutes" | "maxAutoBackups">>,
	): Promise<SettingsUpdateResult> => ipcRenderer.invoke("backups:update-settings", patch),
	listPortals: (): Promise<PortalStorageEntry[]> => ipcRenderer.invoke("backups:portals-list"),
	clearPortal: (partition: string, mode: PortalClearMode): Promise<SimpleActionResult> =>
		ipcRenderer.invoke("backups:portal-clear", partition, mode),
	clearAllPortalCaches: (): Promise<ClearAllCachesResult> =>
		ipcRenderer.invoke("backups:portals-clear-all-cache"),
};
