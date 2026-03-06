# Obsidian Vault Transfer

A powerful Obsidian plugin for transferring notes between vaults with intelligent linked note discovery, smart attachment handling, and flexible configuration options.

## Overview

Vault Transfer automates the complex process of moving notes between vaults while preserving relationships and attachments. When you transfer a note, the plugin can:

- **Recursively discover and transfer all linked notes** via wikilinks and embeds
- **Intelligently handle attachments** (images, PDFs, Excalidraw, audio/video)
- **Rewrite links** between vaults using cross-vault URLs for flexible workflows
- **Apply tags** to transferred files for easy tracking
- **Preserve or flatten folder structure** based on your preference

## Key Features

### Recursive Linked Note Transfer

Automatically discovers and transfers all notes linked via `[[wikilinks]]` and `![[embeds]]`. Features cycle detection to handle circular references safely. Optional setting to restrict transfers to the same folder only.

### Smart Attachment Handling

Recognizes and handles multiple file types:

- Images (PNG, JPG, GIF, SVG, WebP, etc.)
- PDFs and other documents
- Excalidraw drawings
- Audio and video files
- Other binary attachments

Attachments are intelligently managed based on your transfer settings—copied, linked, or left in place as needed.

### Original File Actions

Choose what happens to the original note after transfer:

- **Delete** – Remove original (optionally to system trash)
- **Create link** – Replace with a link to the new location
- **Leave unchanged** – Keep the original file intact

### Cross-Vault Linking

When not transferring linked notes, links are automatically rewritten as cross-vault URLs (`obsidian://vault/...`) so you can maintain references across vaults without duplicating content.

### Tagging System

Automatically assign tags to transferred files (and their attachment pointers) for easy identification, filtering, and organization.

### Folder Structure Management

- **Recreate folder structure** – Preserve the original directory hierarchy in the target vault
- **Flatten structure** – Move all files to a single folder (with optional folder name stripping)

## Quick Start

1. Set the root directory in settings (optional, but enables vault picker)
2. Configure output vault and folder
3. Open the note you want to transfer
4. Run `Vault Transfer: Transfer current note to other vault: From settings`
5. Check the other vault for your transferred note and linked notes

![vault-transfer](https://user-images.githubusercontent.com/92801558/212498180-34ed6ddf-9800-4904-b5a8-209be067e992.gif)

## Commands

- **Transfer current note to other vault: From list** – Pick destination vault from root directory
- **Transfer current note to other vault: From settings** – Use preconfigured output vault and folder
- **Insert link to current note in other vault** – Create a cross-vault link without transferring
- **Vault transfer (File menu)** – Right-click files/folders to transfer them

## Settings Overview

| Setting                   | Description                                         | Default |
| ------------------------- | --------------------------------------------------- | ------- |
| Root directory            | Directory containing all your vaults                | —       |
| Output vault              | Destination vault for transfers                     | —       |
| Output folder             | Target folder within output vault                   | —       |
| Recreate folder structure | Preserve original directory hierarchy               | OFF     |
| Remove folders from path  | Strip specific folder names (requires recreateTree) | —       |
| Move linked notes         | Recursively transfer linked notes                   | ON      |
| Restrict to same folder   | Only move linked notes from same folder             | OFF     |
| Original file action      | What to do with original (Delete/Link/Leave)        | Delete  |
| Move to system trash      | Delete to system trash vs vault trash               | OFF     |
| Tag to assign             | Tag to add to transferred files                     | —       |
| Overwrite                 | Overwrite existing files in target                  | OFF     |

## Limitations

- Desktop only (mobile support not yet available)
- Transfers must be initiated from an Obsidian note
