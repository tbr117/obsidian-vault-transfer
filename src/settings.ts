import VaultTransferPlugin from "main";
import {
	App,
	PluginSettingTab,
	Setting,
	TextComponent,
	normalizePath,
} from "obsidian";

export interface VaultTransferSettings {
	rootDirectory: string;
	outputVault: string;
	outputFolder: string;
	createLink: boolean;
	deleteOriginal: boolean; //only relevant if createLink is false
	tagToAssign: string; //only relevant deleteOriginal is false
	moveToSystemTrash: boolean; //only relevant if deleteOriginal is true
	overwrite: boolean; //if set to false => skip file if it already exists
	recreateTree: boolean; //if set to true => recreate the folder structure in the new vault
	removePath: string[]; //allow to remove parts of the path, separate in the settings by space/comma
	moveLinkedNotes: boolean; //recursively move linked notes (default: true)
	restrictLinkedToFolder: boolean; //only move linked notes from same folder (default: false)
}

export const DEFAULT_SETTINGS: VaultTransferSettings = {
	rootDirectory: "",
	outputVault: "",
	outputFolder: "",
	createLink: true,
	deleteOriginal: false,
	tagToAssign: "",
	moveToSystemTrash: false,
	overwrite: false,
	recreateTree: false,
	removePath: [],
	moveLinkedNotes: true,
	restrictLinkedToFolder: false,
};

export function unixNormalizePath(path: string): string {
	const normalized = normalizePath(path);
	// Check if running on a Unix-like system and path had a leading slash
	if (path.startsWith("/") && !normalized.startsWith("/")) {
		return "/" + normalized;
	}
	return normalized;
}

export class SettingTab extends PluginSettingTab {
	plugin: VaultTransferPlugin;

	constructor(app: App, plugin: VaultTransferPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	private async browseForFolder(
		currentValue: string,
		onSelect: (selectedPath: string) => Promise<void>,
	): Promise<void> {
		const { dialog } = (window as any).require("@electron/remote");
		const result = await dialog.showOpenDialog({
			properties: ["openDirectory"],
			defaultPath: currentValue || undefined,
		});
		if (!result.canceled && result.filePaths.length > 0) {
			await onSelect(result.filePaths[0]);
		}
	}

	display(): void {
		const { containerEl } = this;

		containerEl.empty();

		new Setting(containerEl).setName("Path").setHeading();

		let outputVaultText: TextComponent;
		new Setting(containerEl)
			.setName("Output vault")
			.setDesc("The full file path to the other vault root folder.")
			.addText((text) => {
				outputVaultText = text;
				text.setPlaceholder("C:/MyVault")
					.setValue(this.plugin.settings.outputVault)
					.onChange(async (value) => {
						this.plugin.settings.outputVault =
							unixNormalizePath(value);
						await this.plugin.saveSettings();
					});
			})
			.addButton((button) =>
				button.setButtonText("Browse...").onClick(async () => {
					await this.browseForFolder(
						this.plugin.settings.outputVault,
						async (selected) => {
							const normalized = unixNormalizePath(selected);
							this.plugin.settings.outputVault = normalized;
							outputVaultText.setValue(normalized);
							await this.plugin.saveSettings();
						},
					);
				}),
			);

		let rootDirectoryText: TextComponent;
		new Setting(containerEl)
			.setName("Root directory of vaults")
			.setDesc(
				"The full file path to the directory containing all vaults.",
			)
			.addText((text) => {
				rootDirectoryText = text;
				text.setPlaceholder("C:/AllMyVaults")
					.setValue(this.plugin.settings.rootDirectory)
					.onChange(async (value) => {
						this.plugin.settings.rootDirectory =
							unixNormalizePath(value);
						await this.plugin.saveSettings();
					});
			})
			.addButton((button) =>
				button.setButtonText("Browse...").onClick(async () => {
					await this.browseForFolder(
						this.plugin.settings.rootDirectory,
						async (selected) => {
							const normalized = unixNormalizePath(selected);
							this.plugin.settings.rootDirectory = normalized;
							rootDirectoryText.setValue(normalized);
							await this.plugin.saveSettings();
						},
					);
				}),
			);
		new Setting(containerEl)
			.setName("Recreate folder structure")
			.setDesc(
				"If set to true, the folder structure of the original file will be recreated in the new vault.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.recreateTree)
					.onChange(async (value) => {
						this.plugin.settings.recreateTree = value;
						this.display();
						await this.plugin.saveSettings();
					}),
			);

		if (this.plugin.settings.recreateTree) {
			new Setting(containerEl)
				.setName("Remove folders from path")
				.setDesc(
					"Removes the specified folders from the output path, if present. Separate folders by using a comma or a new line. Names are case insensitive.",
				)
				.addTextArea((text) =>
					text
						.setPlaceholder("RemoveThisFolder, AndThis")
						.setValue(this.plugin.settings.removePath.join(", "))
						.onChange(async (value) => {
							const rawPaths = value.split(/[,\n]/);
							const cleanPaths: string[] = [];
							// Remove empty strings, and clean up paths
							for (const path of rawPaths) {
								const trimmedPath = path.trim();
								if (trimmedPath == "") {
									continue;
								}
								cleanPaths.push(unixNormalizePath(trimmedPath));
							}

							this.plugin.settings.removePath = cleanPaths;
							await this.plugin.saveSettings();
						}),
				);
		}

		new Setting(containerEl).setName("Linked notes").setHeading();

		new Setting(containerEl)
			.setName("Move linked notes")
			.setDesc(
				"When enabled (default), all notes linked from the transferred note are also moved to the destination vault, recursively. Disabling this will instead rewrite wikilinks in the moved note to point back to the original vault.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.moveLinkedNotes)
					.onChange(async (value) => {
						this.plugin.settings.moveLinkedNotes = value;
						await this.plugin.saveSettings();
						this.display();
					}),
			);

		if (this.plugin.settings.moveLinkedNotes) {
			new Setting(containerEl)
				.setName("Restrict to same folder")
				.setDesc(
					"Only move linked notes that are located in the same folder as the transferred note. Notes from other folders will not be moved.",
				)
				.addToggle((toggle) =>
					toggle
						.setValue(this.plugin.settings.restrictLinkedToFolder)
						.onChange(async (value) => {
							this.plugin.settings.restrictLinkedToFolder = value;
							await this.plugin.saveSettings();
						}),
				);
		}

		new Setting(containerEl).setName("Original file").setHeading();

		// Determine current action based on settings
		const getCurrentAction = () => {
			if (this.plugin.settings.deleteOriginal) return "delete";
			if (this.plugin.settings.createLink) return "link";
			return "leave";
		};

		const setAction = async (action: string) => {
			if (action === "delete") {
				this.plugin.settings.deleteOriginal = true;
				this.plugin.settings.createLink = false;
			} else if (action === "link") {
				this.plugin.settings.deleteOriginal = false;
				this.plugin.settings.createLink = true;
			} else {
				this.plugin.settings.deleteOriginal = false;
				this.plugin.settings.createLink = false;
			}
			await this.plugin.saveSettings();
			this.display();
		};

		new Setting(containerEl)
			.setName("Original file action")
			.setDesc("What to do with the original file after transfer")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("delete", "Delete")
					.addOption("link", "Create link to new location")
					.addOption("leave", "Leave unchanged")
					.setValue(getCurrentAction())
					.onChange(setAction),
			);

		if (this.plugin.settings.deleteOriginal) {
			new Setting(containerEl)
				.setName("Move to system trash")
				.setDesc(
					"If enabled, delete to system trash. Otherwise, move to vault trash.",
				)
				.addToggle((toggle) =>
					toggle
						.setValue(this.plugin.settings.moveToSystemTrash)
						.onChange(async (value) => {
							this.plugin.settings.moveToSystemTrash = value;
							await this.plugin.saveSettings();
						}),
				);
		}

		if (!this.plugin.settings.deleteOriginal) {
			new Setting(containerEl)
				.setName("Tag to Assign")
				.setDesc(
					"Add a tag to be assigned automatically to the original note after transfer (without `#`)",
				)
				.addText((tag) =>
					tag
						.setPlaceholder("Transferred")
						.setValue(this.plugin.settings.tagToAssign)
						.onChange(async (value) => {
							this.plugin.settings.tagToAssign = value.trim();
							await this.plugin.saveSettings();
						}),
				);
		}

		new Setting(containerEl).setName("Other").setHeading();

		new Setting(containerEl)
			.setName("Overwrite")
			.setDesc(
				"If set to false, the file will be skipped if it already exists in the other vault.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.overwrite)
					.onChange(async (value) => {
						this.plugin.settings.overwrite = value;
						await this.plugin.saveSettings();
					}),
			);
	}
}
