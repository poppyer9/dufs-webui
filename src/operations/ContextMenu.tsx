import { useRef } from "react";
import { ArrowLeft, ArrowRight, RotateCw } from "lucide-react";
import { isDirEntry, joinDirAndName, type DirectoryData, type Entry } from "../api/dufsClient";
import { isEditableCandidate } from "../preview/fileClassify";
import { canDeleteEntry, canMoveEntry, formatDeniedReason } from "./fileOps";
import { clampPopoverPosition, useModalKeys, useOutsideDismiss } from "./useModalKeys";

export type ContextMenuActionId =
  | "back"
  | "forward"
  | "open"
  | "quick-look"
  | "edit"
  | "reveal"
  | "reveal-in-tree"
  | "download"
  | "copy-url"
  | "copy-signed-link"
  | "copy-hash"
  | "pin"
  | "rename"
  | "cut"
  | "copy"
  | "paste"
  | "delete"
  | "new-folder"
  | "new-file"
  | "refresh";

export interface ContextMenuItem {
  id: ContextMenuActionId;
  label: string;
  shortcut?: string;
  disabled: boolean;
  reason?: string;
  danger?: boolean;
  dividerBefore?: boolean;
}

export interface BuildContextMenuOptions {
  directory: DirectoryData;
  selectedEntries: readonly Entry[];
  hasClipboard: boolean;
  isSearchMode: boolean;
  pinnedDirs: readonly string[];
}

export interface BuildDirectoryContextMenuOptions {
  dirPath: string;
  directory: Pick<DirectoryData, "allow_archive" | "auth" | "user">;
  pinnedDirs: readonly string[];
  includeRevealInTree?: boolean;
}

const ARCHIVE_DISABLED_REASON = "Archive (.zip) downloads are disabled";

function buildCopySignedLinkItem(disabled: boolean): ContextMenuItem {
  return {
    id: "copy-signed-link",
    label: "Copy Signed Link",
    disabled,
    reason: disabled ? ARCHIVE_DISABLED_REASON : undefined,
  };
}

export function buildDirectoryContextMenuItems(opts: BuildDirectoryContextMenuOptions): ContextMenuItem[] {
  const { dirPath, directory, pinnedDirs, includeRevealInTree = true } = opts;
  const isRoot = dirPath === "/";
  const isPinned = pinnedDirs.includes(dirPath);

  const items: ContextMenuItem[] = [
    {
      id: "open",
      label: "Open Folder",
      disabled: false,
    },
  ];
  if (includeRevealInTree) {
    items.push({
      id: "reveal-in-tree",
      label: "Reveal in Tree",
      disabled: false,
    });
  }
  items.push(
    {
      id: "download",
      label: "Download .zip",
      disabled: !directory.allow_archive,
      reason: directory.allow_archive ? undefined : ARCHIVE_DISABLED_REASON,
      dividerBefore: true,
    },
    {
      id: "copy-url",
      label: "Copy URL",
      disabled: false,
    },
  );

  if (directory.auth && directory.user) {
    items.push(buildCopySignedLinkItem(!directory.allow_archive));
  }

  items.push({
    id: "pin",
    label: isPinned ? "Unpin from Sidebar" : "Pin to Sidebar",
    disabled: isRoot,
    reason: isRoot ? "Root directory stays pinned" : undefined,
    dividerBefore: true,
  });

  return items;
}

export function buildContextMenuItems(opts: BuildContextMenuOptions): ContextMenuItem[] {
  const { directory, selectedEntries, hasClipboard, isSearchMode, pinnedDirs } = opts;
  const pasteDisabled = !directory.allow_upload || !hasClipboard;
  const pasteReason = !directory.allow_upload
    ? "Uploads are disabled for this directory"
    : !hasClipboard
      ? "Clipboard is empty"
      : undefined;

  if (selectedEntries.length === 0) {
    const isPinned = pinnedDirs.includes(directory.href);
    const items: ContextMenuItem[] = [
      {
        id: "new-folder",
        label: "New Folder…",
        shortcut: "Shift+N",
        disabled: !directory.allow_upload,
        reason: directory.allow_upload ? undefined : "Uploads are disabled for this directory",
      },
      {
        id: "new-file",
        label: "New File…",
        disabled: !directory.allow_upload,
        reason: directory.allow_upload ? undefined : "Uploads are disabled for this directory",
      },
      {
        id: "paste",
        label: "Paste",
        shortcut: "Ctrl+V",
        disabled: pasteDisabled,
        reason: pasteReason,
        dividerBefore: true,
      },
      {
        id: "pin",
        label: isPinned ? "Unpin Directory" : "Pin to Sidebar",
        disabled: false,
        dividerBefore: true,
      },
    ];
    if (directory.allow_archive) {
      items.push({
        id: "download",
        label: "Download .zip",
        disabled: false,
      });
    }
    return items;
  }

  if (selectedEntries.length === 1) {
    const entry = selectedEntries[0];
    const isDir = isDirEntry(entry);
    const movable = canMoveEntry(entry);
    const deletable = canDeleteEntry(entry);
    const editableCandidate = !isDir && isEditableCandidate({ ...entry, allow_upload: true, allow_delete: true }, false);
    const canEdit = !isDir && movable && editableCandidate;
    const editReason = !movable
      ? `Cannot edit: ${formatDeniedReason(entry, "edit")}`
      : !editableCandidate
        ? "Cannot edit: file is binary or exceeds 4 MB"
        : undefined;

    const entryPath = joinDirAndName(directory.href, entry.name);
    const isEntryPinned = isDir && pinnedDirs.includes(entryPath);

    const items: ContextMenuItem[] = [
      {
        id: "open",
        label: isDir ? "Open Folder" : "Open",
        shortcut: "Enter",
        disabled: false,
      },
      {
        id: "quick-look",
        label: "Quick Look",
        shortcut: "Space",
        disabled: false,
      },
    ];

    if (!isDir) {
      items.push({
        id: "edit",
        label: "Edit",
        shortcut: "E",
        disabled: !canEdit,
        reason: editReason,
      });
    }

    if (isSearchMode) {
      items.push({
        id: "reveal",
        label: "Reveal in Directory",
        disabled: false,
      });
    }

    if (isDir) {
      items.push({
        id: "reveal-in-tree",
        label: "Reveal in Tree",
        disabled: false,
      });
    }

    items.push({
      id: "download",
      label: isDir ? "Download .zip" : "Download",
      disabled: isDir && !directory.allow_archive,
      reason: isDir && !directory.allow_archive ? ARCHIVE_DISABLED_REASON : undefined,
      dividerBefore: true,
    });

    items.push({
      id: "copy-url",
      label: "Copy URL",
      disabled: false,
    });

    if (directory.auth && directory.user) {
      items.push(buildCopySignedLinkItem(isDir && !directory.allow_archive));
    }

    if (!isDir) {
      items.push({
        id: "copy-hash",
        label: "Copy SHA-256",
        disabled: false,
      });
    } else {
      items.push({
        id: "pin",
        label: isEntryPinned ? "Unpin from Sidebar" : "Pin to Sidebar",
        disabled: false,
      });
    }

    items.push(
      {
        id: "rename",
        label: "Rename",
        shortcut: "F2",
        disabled: !movable,
        reason: movable ? undefined : `Cannot rename: ${formatDeniedReason(entry, "move")}`,
        dividerBefore: true,
      },
      {
        id: "cut",
        label: "Cut",
        shortcut: "Ctrl+X",
        disabled: !movable,
        reason: movable ? undefined : `Cannot cut: ${formatDeniedReason(entry, "move")}`,
      },
      {
        id: "copy",
        label: "Copy",
        shortcut: "Ctrl+C",
        disabled: false,
      },
      {
        id: "paste",
        label: "Paste",
        shortcut: "Ctrl+V",
        disabled: pasteDisabled,
        reason: pasteReason,
      },
      {
        id: "delete",
        label: "Delete",
        shortcut: "Del",
        disabled: !deletable,
        reason: deletable ? undefined : `Cannot delete: ${formatDeniedReason(entry, "delete")}`,
        danger: true,
        dividerBefore: true,
      },
    );

    return items;
  }

  // Multi-selection
  const count = selectedEntries.length;
  const moveBlocker = selectedEntries.find((e) => !canMoveEntry(e));
  const deleteBlocker = selectedEntries.find((e) => !canDeleteEntry(e));
  const hasDownloadable = selectedEntries.some((e) => !isDirEntry(e) || directory.allow_archive);

  return [
    {
      id: "quick-look",
      label: `Quick Look (${count})`,
      shortcut: "Space",
      disabled: false,
    },
    {
      id: "download",
      label: `Download (${count})`,
      disabled: !hasDownloadable,
      reason: hasDownloadable ? undefined : "Archive (.zip) downloads are disabled",
    },
    {
      id: "cut",
      label: `Cut (${count})`,
      shortcut: "Ctrl+X",
      disabled: Boolean(moveBlocker),
      reason: moveBlocker ? `Cannot cut ${moveBlocker.name}: ${formatDeniedReason(moveBlocker, "move")}` : undefined,
      dividerBefore: true,
    },
    {
      id: "copy",
      label: `Copy (${count})`,
      shortcut: "Ctrl+C",
      disabled: false,
    },
    {
      id: "paste",
      label: "Paste",
      shortcut: "Ctrl+V",
      disabled: pasteDisabled,
      reason: pasteReason,
    },
    {
      id: "delete",
      label: `Delete (${count})`,
      shortcut: "Del",
      disabled: Boolean(deleteBlocker),
      reason: deleteBlocker ? `Cannot delete ${deleteBlocker.name}: ${formatDeniedReason(deleteBlocker, "delete")}` : undefined,
      danger: true,
      dividerBefore: true,
    },
  ];
}

export interface ContextMenuProps {
  x: number;
  y: number;
  items: readonly ContextMenuItem[];
  canGoBack?: boolean;
  canGoForward?: boolean;
  onAction: (id: ContextMenuActionId) => void;
  onClose: () => void;
}

export function ContextMenu({
  x,
  y,
  items,
  canGoBack = false,
  canGoForward = false,
  onAction,
  onClose,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useModalKeys({ onEscape: onClose });
  useOutsideDismiss(menuRef, onClose);

  const estimatedHeight = 39 + items.length * 30 + 20;
  const { left, top } = clampPopoverPosition(x, y, 252, Math.min(estimatedHeight, 500));

  const navActions: ReadonlyArray<{
    id: "back" | "forward" | "refresh";
    label: string;
    title: string;
    disabled: boolean;
    Icon: typeof ArrowLeft;
  }> = [
    { id: "back", label: "Back", title: "Back (Alt+Left)", disabled: !canGoBack, Icon: ArrowLeft },
    { id: "forward", label: "Forward", title: "Forward (Alt+Right)", disabled: !canGoForward, Icon: ArrowRight },
    { id: "refresh", label: "Refresh", title: "Refresh (R)", disabled: false, Icon: RotateCw },
  ];

  const triggerAction = (id: ContextMenuActionId, disabled: boolean) => {
    if (disabled) return;
    onClose();
    onAction(id);
  };

  return (
    <div
      ref={menuRef}
      className="wb-ctx-menu"
      data-testid="context-menu"
      role="menu"
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="wb-ctx-nav-row" role="group" aria-label="Navigation">
        {navActions.map(({ id, label, title, disabled, Icon }) => (
          <button
            key={id}
            type="button"
            role="menuitem"
            className="wb-ctx-nav-btn"
            data-ctx-action={id}
            aria-label={label}
            title={title}
            disabled={disabled}
            onClick={() => triggerAction(id, disabled)}
          >
            <Icon size={14} />
          </button>
        ))}
      </div>
      {items.length > 0 && <div className="wb-ctx-divider" />}
      {items.map((item) => (
        <div key={item.id}>
          {item.dividerBefore && <div className="wb-ctx-divider" />}
          <button
            type="button"
            role="menuitem"
            className="wb-ctx-item"
            data-ctx-action={item.id}
            data-danger={item.danger ? "true" : undefined}
            disabled={item.disabled}
            title={item.reason}
            onClick={() => triggerAction(item.id, item.disabled)}
          >
            <div className="wb-ctx-main">
              <span>{item.label}</span>
              {item.shortcut && <span className="wb-ctx-shortcut">{item.shortcut}</span>}
            </div>
            {item.disabled && item.reason && <div className="wb-ctx-reason">{item.reason}</div>}
          </button>
        </div>
      ))}
    </div>
  );
}
