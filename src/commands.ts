import { Editor, MarkdownView, Menu, TFile, TFolder } from "obsidian";
import VaultTransferPlugin from "main";
import { insertLinkToOtherVault, transferFolder, transferNote } from "transfer";
import { FolderSuggestModal, VaultSelectionModal } from "modals";
import * as fs from "fs";
import * as path from "path";
import { showNotice } from "utils";

export interface Folder {
	absPath: string;
	relPath: string;
}

export function addCommands(plugin: VaultTransferPlugin) {
	try {
		console.log("[VaultTransfer] Registering commands");
		/**
		 * Transfers the contents of the current note to a file in the other vault with the same name.
		 * Then, replaces the contents of the current note with a link to the new file.
		 * Available in both reader and editor modes.
		 */
		plugin.addCommand({
			id: "transfer-note-to-vault-list",
			name: "Transfer current note to other vault: From list",
			checkCallback: (checking: boolean) => {
				const view =
					plugin.app.workspace.getActiveViewOfType(MarkdownView);
				if (view?.file) {
					if (!checking) {
						new VaultSelectionModal(
							plugin.app,
							plugin,
							plugin.settings.rootDirectory,
						).open();
					}
					return true;
				}
				return false;
			},
		});
		console.log(
			"[VaultTransfer] Registered command 1: transfer-note-to-vault-list",
		);

		plugin.addCommand({
			id: "transfer-note-to-vault",
			name: "Transfer current note to other vault: From settings",
			checkCallback: (checking: boolean) => {
				const view =
					plugin.app.workspace.getActiveViewOfType(MarkdownView);
				if (view?.file) {
					if (!checking) {
						// Pass null as editor since this works in reader mode too
						transferNote(
							null,
							view.file,
							plugin.app,
							plugin.settings,
						);
					}
					return true;
				}
				return false;
			},
		});
		console.log(
			"[VaultTransfer] Registered command 2: transfer-note-to-vault",
		);

		/**
		 * Inserts a link to the current note in the other vault, without transferring.
		 * Only available in editor mode (requires active editor).
		 */
		plugin.addCommand({
			id: "insert-link-to-note-in-vault",
			name: "Insert link to current note in other vault",
			editorCallback: (editor: Editor, view: MarkdownView) => {
				insertLinkToOtherVault(editor, view, plugin.settings);
			},
		});
		console.log(
			"[VaultTransfer] Registered command 3: insert-link-to-note-in-vault",
		);
	} catch (e) {
		console.error("[VaultTransfer] Error registering commands:", e);
	}
}

/**
 * Add a command under the file menu to transfer the current file or folder to another vault.
 * If a folder is selected, all files in the folder will be transferred.
 * @param plugin {VaultTransferPlugin} The plugin instance
 */
export function addMenuCommands(plugin: VaultTransferPlugin) {
	plugin.registerEvent(
		plugin.app.workspace.on("file-menu", (menu, file) => {
			menu.addItem((item) => {
				item.setTitle("Vault transfer").setIcon("arrow-right-circle");
				//@ts-ignore
				const submenu = item.setSubmenu() as Menu;
				submenu.addItem((subitem) => {
					subitem
						.setTitle("Transfer")
						.setIcon("arrow-right-circle")
						.onClick(async () => {
							if (file instanceof TFolder) {
								await transferFolder(
									file,
									plugin.app,
									plugin.settings,
								);
							} else if (file instanceof TFile) {
								await transferNote(
									null,
									file,
									plugin.app,
									plugin.settings,
								);
							}
						});
					submenu.addItem((subitem) => {
						subitem
							.setTitle("Transfer to...")
							.setIcon("arrow-right-circle")
							.onClick(async () => {
								//get all folder in the output vault
								const folders: Folder[] = fs
									.readdirSync(plugin.settings.outputVault)
									.filter((file) =>
										fs
											.statSync(
												plugin.settings.outputVault +
													"/" +
													file,
											)
											.isDirectory(),
									)
									.filter(
										(folder) =>
											folder !=
											plugin.app.vault.configDir,
									)
									.map((folder) => {
										return {
											absPath:
												plugin.settings.outputVault +
												"/" +
												folder,
											relPath: folder,
										};
									});
								//add an option to transfer to the vault root
								folders.push({
									absPath: plugin.settings.outputVault,
									relPath: path.basename(
										plugin.settings.outputVault,
									),
								});
								//add an option to create a new folder
								folders.push({
									absPath: "",
									relPath: "Create new folder",
								});
								new FolderSuggestModal(
									plugin,
									plugin.app,
									plugin.settings,
									folders,
									file,
								).open();
							});
					});
				});
			});
		}),
	);
}
