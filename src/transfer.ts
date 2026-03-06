import * as fs from "fs";
import {
	App,
	Editor,
	FileSystemAdapter,
	MarkdownView,
	TFile,
	TFolder,
} from "obsidian";
import { unixNormalizePath, VaultTransferSettings } from "settings";
import { showNotice } from "utils";
import * as path from "path";

/**
 * Simple function that remove a part of a path using the settings "removePath"
 * @param settings {VaultTransferSettings}
 * @param path {string}
 * @returns {string} The path without the parts to remove or the original path, depending on the settings
 */
function removePartOfPath(
	settings: VaultTransferSettings,
	path: string,
): string {
	for (const part of settings.removePath) {
		path = path.replace(RegExp(part, "gi"), "");
	}
	return unixNormalizePath(path);
}

/**
 * Recursively collects all linked markdown notes from a file.
 * Uses a visited set to prevent infinite loops on circular references.
 */
async function collectLinkedNotes(
	file: TFile,
	app: App,
	settings: VaultTransferSettings,
	sourceFolder: string,
	visited: Set<string>,
	result: TFile[],
): Promise<void> {
	const fileData = app.metadataCache.getFileCache(file);
	if (!fileData) return;

	const refs = [...(fileData.embeds || []), ...(fileData.links || [])];

	for (const ref of refs) {
		// Strip fragment from link
		const cleanLink = ref.link.replace(/#.*/, "");

		// Resolve link to file
		const linkedFile = app.metadataCache.getFirstLinkpathDest(
			cleanLink,
			file.path,
		);
		if (!linkedFile) {
			continue;
		}

		// Skip non-markdown files
		if (linkedFile.extension !== "md") {
			continue;
		}

		// Skip Excalidraw files when recreateTree is false (they're copied as attachments)
		if (
			!settings.recreateTree &&
			linkedFile.name.endsWith(".excalidraw.md")
		) {
			continue;
		}

		// Skip if already visited (prevent cycles)
		if (visited.has(linkedFile.path)) {
			continue;
		}

		// Skip if restrictLinkedToFolder is enabled and file is not in same folder
		if (
			settings.restrictLinkedToFolder &&
			linkedFile.parent?.path !== sourceFolder
		) {
			continue;
		}

		// Add to visited set and result
		visited.add(linkedFile.path);
		result.push(linkedFile);

		// Recurse into linked file
		await collectLinkedNotes(
			linkedFile,
			app,
			settings,
			sourceFolder,
			visited,
			result,
		);
	}
}

/**
 * Rewrites wikilinks in a copied file to cross-vault obsidian:// URLs.
 * Used when moveLinkedNotes is false.
 */
async function rewriteLinksAsCrossVaultLinks(
	file: TFile,
	outputFilePath: string,
	app: App,
	sourceVaultPath: string,
): Promise<void> {
	try {
		// Get source vault name
		const vaultPathArray = sourceVaultPath.split("/");
		const vaultName = vaultPathArray[vaultPathArray.length - 1];

		// Get all links and embeds from source file
		const fileData = app.metadataCache.getFileCache(file);
		if (!fileData) return;

		const refs = [...(fileData.embeds || []), ...(fileData.links || [])];

		// Filter to markdown file references that can be resolved
		// Skip Excalidraw files since they are copied as attachments, not as linked notes
		const mdRefs = refs.filter((ref) => {
			const cleanLink = ref.link.replace(/#.*/, "");
			const linkedFile = app.metadataCache.getFirstLinkpathDest(
				cleanLink,
				file.path,
			);
			if (!linkedFile || linkedFile.extension !== "md") return false;
			// Skip Excalidraw files - they're copied as attachments and local references will work
			// Note: use .name (with extension), not .basename (without extension)
			if (linkedFile.name.endsWith(".excalidraw.md")) return false;
			return true;
		});

		if (mdRefs.length === 0) {
			return;
		}

		// Sort refs by position descending (process end → start to preserve offsets)
		mdRefs.sort((a, b) => {
			const aOffset = a.position?.start?.offset ?? 0;
			const bOffset = b.position?.start?.offset ?? 0;
			return bOffset - aOffset;
		});

		// Read copied file
		let content = fs.readFileSync(outputFilePath, "utf8");

		// Replace each ref
		for (const ref of mdRefs) {
			if (!ref.position?.start?.offset || !ref.position?.end?.offset) {
				console.log(
					`[VaultTransfer] Skipping ref without valid position: ${ref.link}`,
				);
				continue;
			}

			const cleanLink = ref.link.replace(/#.*/, "");
			const linkedFile = app.metadataCache.getFirstLinkpathDest(
				cleanLink,
				file.path,
			);

			if (!linkedFile) continue;

			const displayText = ref.displayText || linkedFile.basename;
			const encodedVaultName = encodeURIComponent(vaultName);
			const encodedBasename = encodeURIComponent(linkedFile.basename);

			// Check if this is an embed (starts with !)
			const isEmbed =
				content.substring(
					ref.position.start.offset,
					ref.position.start.offset + 1,
				) === "!";

			// Build replacement: use embed syntax for embeds, link syntax for links
			let replacement: string;
			if (isEmbed) {
				// Embed syntax: ![[vault/file]]
				replacement = `![[obsidian://vault/${encodedVaultName}/${encodedBasename}]]`;
			} else {
				// Link syntax: [text](vault/file)
				replacement = `[${displayText}](obsidian://vault/${encodedVaultName}/${encodedBasename})`;
			}

			// Extract original text to replace
			const start = ref.position.start.offset;
			const end = ref.position.end.offset;

			// Replace using offsets
			content =
				content.substring(0, start) +
				replacement +
				content.substring(end);
		}

		// Write result back
		fs.writeFileSync(outputFilePath, content, "utf8");
	} catch (e) {
		console.error(`[VaultTransfer] Error rewriting links: ${e}`);
		throw e;
	}
}

/**
 * Lists all directories that could be vaults
 * (excluding those starting with a '.') in the specified root directory
 */
export function listPossibleVaults(rootDirectory: string): string[] {
	return fs
		.readdirSync(rootDirectory, { withFileTypes: true })
		.filter(
			(dirent) => dirent.isDirectory() && !dirent.name.startsWith("."),
		)
		.map((dirent) => dirent.name);
}

/**
 * Copies the content of the current note to another vault, then replaces existing note contents with a link to the new file.
 * @param editor Optional editor to update with link
 * @param file The file to transfer
 * @param app Obsidian app instance
 * @param settings Plugin settings
 * @param recursive If true, this is a linked note transfer (skip notices)
 * @param outputPath Optional explicit output path
 * @param processedNotes Set of processed file paths (defined = part of linked transfer, skips without error notice)
 */
export async function transferNote(
	editor: Editor | null,
	file: TFile,
	app: App,
	settings: VaultTransferSettings,
	recursive?: boolean,
	outputPath?: string,
	processedNotes?: Set<string>,
) {
	try {
		// Skip if already processed (part of linked note transfer)
		if (processedNotes?.has(file.path)) {
			return;
		}

		// Check settings
		const settingsErrorShown = showErrorIfSettingsInvalid(settings);
		if (settingsErrorShown) {
			return;
		}

		const outputVault = unixNormalizePath(settings.outputVault);
		const outputFolder = unixNormalizePath(settings.outputFolder);

		// Get paths
		const fileSystemAdapter = app.vault.adapter;
		if (!(fileSystemAdapter instanceof FileSystemAdapter)) {
			showNotice(
				"Error: fileSystemAdapter is not an instance of FileSystemAdapter",
			);
			return;
		}

		const thisVaultPath = fileSystemAdapter.getBasePath();
		const fileName = file.name;
		const fileDisplayName = file.basename;
		let outputFolderPath: string;
		if (!outputPath) {
			outputFolderPath = path.join(outputVault, outputFolder);
			outputPath = unixNormalizePath(`${outputFolderPath}/${fileName}`);
			if (settings.recreateTree) {
				outputPath = unixNormalizePath(
					`${outputFolderPath}/${file.path}`,
				);
				outputPath = removePartOfPath(settings, outputPath);
			}
		} else {
			outputFolderPath = unixNormalizePath(outputPath);
			outputPath = unixNormalizePath(`${outputPath}/${fileName}`);
		}
		if (!recursive) showNotice(`Copying ${file.path} to ${outputPath}`);

		// Check if directory exists to avoid error when copying
		const folderExists = fs.existsSync(outputFolderPath);

		if (settings.recreateTree) {
			const dirToCreate = unixNormalizePath(
				outputPath.replace(fileName, ""),
			);
			fs.mkdirSync(dirToCreate, { recursive: true });
		} else if (!folderExists) {
			showNotice(
				`Error: Directory does not exist at ${outputFolderPath}`,
			);
			return;
		}

		if (fs.existsSync(outputPath)) {
			if (settings.overwrite) {
				fs.unlinkSync(outputPath);
			} else if (processedNotes !== undefined) {
				// Linked note call: skip silently
				return;
			} else {
				showNotice("Error: File already exists");
				return;
			}
		}

		// Check if the tag to assign already exists and remove it before copying
		// (during Overwrite when a note is transferred more than once)
		if (!settings.deleteOriginal && settings.tagToAssign != "") {
			await removeTagFromNote(app, file, settings.tagToAssign);
		}

		// Get list of all attachments and copy them
		const copiedAttachments = copyAllAttachments(
			file,
			app,
			outputVault,
			thisVaultPath,
		);

		// Copy to new file in other vault
		const sourceFilePath = unixNormalizePath(
			`${thisVaultPath}/${file.path}`,
		);
		fs.copyFileSync(sourceFilePath, outputPath);

		// Clean up attachments that were only referenced by this file
		const pointerFiles: TFile[] = [];
		if (!recursive) {
			for (const attachment of copiedAttachments) {
				const isReferenced = isAttachmentReferencedElsewhere(
					attachment,
					file,
					app,
				);
				if (!isReferenced) {
					// Attachment is only referenced by the transferred note
					if (settings.deleteOriginal) {
						// Delete the attachment from original vault
						app.vault.trash(attachment, settings.moveToSystemTrash);
					} else if (settings.createLink) {
						// Replace attachment with markdown pointer file
						// Create a .md file with a link to the attachment in the new vault
						const attachmentBasename = attachment.basename;
						const pointerFileName = `${attachmentBasename}.md`;
						const pointerPath = attachment.path.replace(
							attachment.name,
							pointerFileName,
						);

						// Create link to attachment in new vault
						const vaultPathArray = outputVault.split("/");
						const vaultName =
							vaultPathArray[vaultPathArray.length - 1];
						const encodedVaultName = encodeURIComponent(vaultName);
						const encodedAttachmentName =
							encodeURIComponent(attachmentBasename);
						const pointerContent = `[${attachmentBasename}](obsidian://vault/${encodedVaultName}/${encodedAttachmentName})`;

						// Delete original attachment
						app.vault.trash(attachment, settings.moveToSystemTrash);

						// Create pointer markdown file
						const pointerFile = await app.vault.create(
							pointerPath,
							pointerContent,
						);
						pointerFiles.push(pointerFile);
					}
				}
			}
		}

		// Handle linked notes transfer or link rewriting
		if (!recursive && !processedNotes && settings.moveLinkedNotes) {
			// Root call: collect and transfer all linked notes
			const visited = new Set<string>([file.path]);
			const processedSet = new Set<string>([file.path]);
			const linkedFiles: TFile[] = [];
			await collectLinkedNotes(
				file,
				app,
				settings,
				file.parent?.path ?? "",
				visited,
				linkedFiles,
			);
			// Transfer each linked note with undefined outputPath so it computes its own path
			for (const linkedFile of linkedFiles) {
				await transferNote(
					null,
					linkedFile,
					app,
					settings,
					true,
					undefined,
					processedSet,
				);
				processedSet.add(linkedFile.path);
			}
		} else if (!recursive && !processedNotes && !settings.moveLinkedNotes) {
			// Root call with link-rewriting mode: rewrite links in copied file
			await rewriteLinksAsCrossVaultLinks(
				file,
				outputPath,
				app,
				thisVaultPath,
			);
		}

		if (settings.createLink) {
			// Replace original file with link
			const link = createVaultFileLink(fileDisplayName, outputVault);
			if (editor) editor.setValue(link);
			else await app.vault.modify(file, link);
		} else if (settings.deleteOriginal) {
			// Delete original file (applies to both root and linked notes)
			app.vault.trash(file, settings.moveToSystemTrash);
		}

		// If a tag to assign was specified in settings, assign it to the original note and pointer files
		if (!settings.deleteOriginal && settings.tagToAssign != "") {
			assignTagToNote(app, file, settings.tagToAssign);
			// Also tag pointer files created for attachments
			for (const pointerFile of pointerFiles) {
				assignTagToNote(app, pointerFile, settings.tagToAssign);
			}
		}
	} catch (e) {
		showNotice(`Error copying file`, e);
	}
}

/**
 * Generate a list of all files in a folder (including subfolders)
 * @param file {TFolder} The folder to get files from
 * @returns {TFile[]} A list of all TFiles files in the folder
 */
function listToTransfer(file: TFolder) {
	const files = file.children;
	const filesToTransfer: TFile[] = [];
	//recursive function to get all files in folder
	for (const file of files) {
		if (file instanceof TFile) {
			filesToTransfer.push(file);
		} else if (file instanceof TFolder) {
			filesToTransfer.push(...listToTransfer(file));
		}
	}
	return filesToTransfer;
}

/**
 * Transfer a folder and all its contents to another vault
 * @param folder {TFolder} The folder to transfer
 * @param app {App} Obsidian app
 * @param settings {VaultTransferSettings} Plugin settings
 */
export async function transferFolder(
	folder: TFolder,
	app: App,
	settings: VaultTransferSettings,
	outputPath?: string,
) {
	const files = listToTransfer(folder);
	for (const file of files) {
		await transferNote(null, file, app, settings, true, outputPath);
		showNotice(`Finished copying ${file.path}`);
	}
	if (settings.deleteOriginal && !settings.createLink) {
		app.vault.trash(folder, settings.moveToSystemTrash);
	}
}

/**
 * Inserts a link at the cursor to the current file in another vault.
 */
export function insertLinkToOtherVault(
	editor: Editor,
	view: MarkdownView,
	settings: VaultTransferSettings,
) {
	// Check settings
	const settingsErrorShown = showErrorIfSettingsInvalid(settings);
	if (settingsErrorShown) {
		return;
	}

	if (view.file == null) {
		showNotice("Error: view.file is null");
		return;
	}

	// Get display name of current file
	const fileDisplayName = view.file.basename;

	// Get output vault
	const outputVault = settings.outputVault;

	// Insert link to file
	const link = createVaultFileLink(fileDisplayName, outputVault);
	editor.replaceSelection(link);
}

/**
 * Creates a link to a file in another vault.
 */
function createVaultFileLink(
	fileDisplayName: string,
	outputVault: string,
): string {
	// Get content for link
	const vaultPathArray = unixNormalizePath(outputVault).split("/");
	const vaultName = vaultPathArray[vaultPathArray.length - 1];
	const urlOtherVault = encodeURI(vaultName);
	const urlFile = encodeURI(fileDisplayName);

	return `[${fileDisplayName}](obsidian://vault/${urlOtherVault}/${urlFile})`;
}

/**
 * Ensures necessary info has been set in plugin settings, otherwise displays an error notice.
 * @returns True if an error was shown, otherwise false.
 */
function showErrorIfSettingsInvalid(settings: VaultTransferSettings): boolean {
	let message: string | null = null;

	// Check settings
	if (settings.outputVault.trim().length == 0) {
		message = "Target vault has not been set.";
	} else if (!fs.existsSync(settings.outputVault)) {
		message = `Target vault path does not exist: ${settings.outputVault}`;
	}

	// Show notice, if necessary
	if (message != null) {
		showNotice(`Error: ${message}`);
		return true;
	}

	return false;
}

/**
 * Copy all attachments of a file to a new vault -- Respecting the folder structure of the attachments
 * Treats the following as attachments: images, PDFs, Excalidraw files, and other non-markdown files
 * @param file {TFile} The file to copy the attachments from
 * @param app {App} Obsidian app
 * @param targetVaultRoot {string} The path of the new vault root, where the attachments should be copied to.
 * @param thisVaultPath {string} The path of the current vault, where the attachments are located.
 * @returns {TFile[]} Array of copied attachment TFile objects
 */
function copyAllAttachments(
	file: TFile,
	app: App,
	targetVaultRoot: string,
	thisVaultPath: string,
): TFile[] {
	const copiedAttachments: TFile[] = [];
	//Get all attachments of the file, embedded or linked only (images, PDF, Excalidraw, etc.)
	const fileData = app.metadataCache.getFileCache(file);
	const attachments = [
		...(fileData?.embeds || []),
		...(fileData?.links || []),
	];
	for (const attachment of attachments) {
		//copy the attachment to the new vault
		const attachmentPath = app.metadataCache.getFirstLinkpathDest(
			attachment.link.replace(/#.*/, ""),
			file.path,
		);
		if (attachmentPath) {
			// Obtain file extension, handle potential missing extension
			const fileName = attachmentPath.path.split("/").pop() || "";
			const fileExtension = fileName.split(".").pop();
			// Skip copying markdown files (they are handled as linked notes separately)
			// Exception: .excalidraw.md files are Excalidraw attachments, not markdown
			const isExcalidrawFile =
				attachmentPath.name.endsWith(".excalidraw.md");
			if (fileExtension !== "md" || isExcalidrawFile) {
				//recreate the path of the attachment in the new vault
				const newAttachmentPath = unixNormalizePath(
					`${targetVaultRoot}/${attachmentPath.path}`,
				);
				const oldAttachmentPath = unixNormalizePath(
					`${thisVaultPath}/${attachmentPath.path}`,
				);
				//check if the folder exists, if not create it
				if (
					!fs.existsSync(
						newAttachmentPath.replace(attachmentPath.name, ""),
					)
				) {
					//recursively create the folder
					fs.mkdirSync(
						newAttachmentPath.replace(attachmentPath.name, ""),
						{ recursive: true },
					);
				}
				//copy the attachment
				fs.copyFileSync(oldAttachmentPath, newAttachmentPath);
				copiedAttachments.push(attachmentPath);
			}
		}
	}
	return copiedAttachments;
}

/**
 * Check if a file is referenced from any note other than the specified one
 */
function isAttachmentReferencedElsewhere(
	attachment: TFile,
	excludeFile: TFile,
	app: App,
): boolean {
	const allFiles = app.vault.getMarkdownFiles();
	for (const note of allFiles) {
		if (note.path === excludeFile.path) continue;
		const fileData = app.metadataCache.getFileCache(note);
		const refs = [...(fileData?.embeds || []), ...(fileData?.links || [])];
		for (const ref of refs) {
			const linkedFile = app.metadataCache.getFirstLinkpathDest(
				ref.link.replace(/#.*/, ""),
				note.path,
			);
			if (linkedFile && linkedFile.path === attachment.path) {
				return true;
			}
		}
	}
	return false;
}

function assignTagToNote(app: App, file: TFile, tagToAssign: string) {
	app.fileManager.processFrontMatter(file, (fm) => {
		if (!fm.tags) {
			fm.tags = new Set([tagToAssign]);
		} else {
			let currentTags = [...fm.tags];
			fm.tags = new Set([...currentTags, tagToAssign]);
		}
	});
}

async function removeTagFromNote(
	app: App,
	file: TFile,
	tagToAssign: string,
): Promise<void> {
	await app.fileManager.processFrontMatter(file, (fm) => {
		let index = fm.tags?.indexOf(tagToAssign);
		if (index > -1) {
			fm.tags.splice(index, 1);
		}
	});
}
