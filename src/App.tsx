import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ClipboardPaste,
  Copy,
  Download,
  FilePlus,
  Filter,
  FolderPlus,
  LayoutGrid,
  List,
  Moon,
  PanelLeft,
  PanelRight,
  Scissors,
  Search,
  Sun,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  DufsApiError,
  formatDufsErrorMessage,
  isDirEntry,
  joinDirAndName,
  normalizeDirPath,
  type Entry,
} from "./api/dufsClient";
import { AuthControls } from "./auth/AuthControls";
import { copyTextToClipboard, mintSignedDirLink, mintSignedEntryLink } from "./auth/tokenLinks";
import { DirectoryPane } from "./components/DirectoryPane";
import { InspectorSlot } from "./components/InspectorSlot";
import { LocationBar } from "./components/LocationBar";
import { Sidebar } from "./components/Sidebar";
import { TokenCache } from "./dnd/tokenCache";
import {
  DUFS_DRAG_MIME,
  clearActiveLocalDrag,
  collectCrossInstanceDropFiles,
  collectDroppedFiles,
  executeInternalDrop,
  extractDroppedRemoteUrls,
  hasInternalDragType,
  isSameInstanceDragPayload,
  parseInternalDragPayload,
  type DropIntentPreview,
} from "./dnd/entryDragDrop";
import {
  ConflictResolver,
  type ConflictDecision,
  type ConflictPrompt,
} from "./operations/ConflictResolver";
import {
  buildContextMenuItems,
  buildDirectoryContextMenuItems,
  ContextMenu,
  type ContextMenuActionId,
} from "./operations/ContextMenu";
import { buildDownloadTargets, triggerNativeDownloads } from "./operations/download";
import {
  canDeleteEntry,
  canMoveEntry,
  ensureAuthForWrite,
  executeBatchPaste,
  executeDeleteEntries,
  executeRenameEntry,
  formatDeniedReason,
  refreshDirectoryOrSearch,
} from "./operations/fileOps";
import {
  BatchDownloadConfirmDialog,
  DeleteConfirmDialog,
  NameInputDialog,
  validateEntryName,
} from "./operations/OperationDialogs";
import { isEditableCandidate } from "./preview/fileClassify";
import { PreviewEngine } from "./preview/PreviewEngine";
import { QuickLookModal } from "./preview/QuickLookModal";
import { RecursiveSearchModal } from "./search/RecursiveSearchModal";
import { resolveSearchHitReveal } from "./search/searchUtils";
import { useWorkbenchState, type WorkbenchStore } from "./state/workbenchStore";
import { APP_VERSION } from "./lib/version";
import {
  TransferDrawer,
  TransferStatusPill,
  formatTransferSummaryText,
  shouldAutoCollapseTransferDrawer,
} from "./transfers/TransferDrawer";
import { TransferQueue } from "./transfers/transferQueue";
import { prepareUploadPlan, type UploadFileInput } from "./transfers/uploadPlan";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

class ConflictCancelledError extends Error {
  constructor() {
    super("Operation cancelled");
    this.name = "ConflictCancelledError";
  }
}

export function App({ store }: { store: WorkbenchStore }) {
  const state = useWorkbenchState(store);
  const previewEngine = useMemo(() => new PreviewEngine(store.client), [store]);
  const [locationEditing, setLocationEditing] = useState(false);
  const [quickLook, setQuickLook] = useState<{ open: boolean; activeName: string | null; editing: boolean }>({
    open: false,
    activeName: null,
    editing: false,
  });

  const [renamingName, setRenamingName] = useState<string | null>(null);
  const [nameDialog, setNameDialog] = useState<"folder" | "file" | null>(null);
  const [deleteDialogEntries, setDeleteDialogEntries] = useState<Entry[] | null>(null);
  const [batchDownloadEntries, setBatchDownloadEntries] = useState<Entry[] | null>(null);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [conflictState, setConflictState] = useState<{
    prompt: ConflictPrompt;
    resolve: (decision: ConflictDecision) => void;
    reject: (err: Error) => void;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<
    | { kind: "entries"; x: number; y: number; entries: Entry[] }
    | { kind: "dir"; x: number; y: number; dirPath: string; fromTree?: boolean }
    | null
  >(null);
  const [revealedTreePath, setRevealedTreePath] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ text: string; detail?: string } | null>(null);
  const [pasteBusy, setPasteBusy] = useState(false);
  const [transferDrawerCollapsed, setTransferDrawerCollapsed] = useState(false);
  const [dropIntent, setDropIntent] = useState<DropIntentPreview | null>(null);

  const filterRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const quickLookOpenRef = useRef(false);
  const modalOpenRef = useRef(false);
  const editorDirtyRef = useRef(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settledTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const prevAuthUserRef = useRef<string | null>(state.directory.user);
  const autoCollapseOnSettleRef = useRef(false);

  const tokenCache = useMemo(() => new TokenCache(store.client), [store]);
  const transferQueue = useMemo(
    () =>
      new TransferQueue(store.client, {
        transport: store.client.transferTransport,
        onDirectorySettled: (settledDir) => {
          const curDir = store.getState().directory.href;
          store.refreshExpandedTree({ skipDir: curDir === settledDir ? curDir : undefined });
          if (curDir !== settledDir) return;
          const prevTimer = settledTimersRef.current.get(settledDir);
          if (prevTimer) clearTimeout(prevTimer);
          const timer = setTimeout(() => {
            settledTimersRef.current.delete(settledDir);
            if (store.getState().directory.href === settledDir) {
              void store.refresh();
            }
          }, 120);
          settledTimersRef.current.set(settledDir, timer);
        },
      }),
    [store],
  );
  const transferSnapshot = useSyncExternalStore(
    transferQueue.subscribe,
    transferQueue.getSnapshot,
    transferQueue.getSnapshot,
  );

  quickLookOpenRef.current = quickLook.open;
  modalOpenRef.current = Boolean(
    quickLook.open ||
      nameDialog !== null ||
      deleteDialogEntries !== null ||
      batchDownloadEntries !== null ||
      searchModalOpen ||
      conflictState !== null ||
      renamingName !== null,
  );

  const showNotice = useCallback((text: string, detail?: string) => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setStatusNotice({ text, detail });
    noticeTimerRef.current = setTimeout(() => setStatusNotice(null), 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
      for (const timer of settledTimersRef.current.values()) clearTimeout(timer);
      settledTimersRef.current.clear();
      tokenCache.dispose();
    };
  }, [tokenCache]);

  // Warn before closing tab while uploads are active or queued
  useEffect(() => {
    if (transferSnapshot.activeAndQueuedCount === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [transferSnapshot.activeAndQueuedCount]);

  // Sync transferSummary extension slot in WorkbenchStore & auto-collapse TransferDrawer when a batch settles cleanly
  useEffect(() => {
    const text = formatTransferSummaryText(transferSnapshot);
    const activeCount = transferSnapshot.activeAndQueuedCount;
    const prev = store.getState().transferSummary;
    const next = text ? { activeCount, text } : null;
    if ((prev?.activeCount ?? -1) !== (next?.activeCount ?? -1) || (prev?.text ?? null) !== (next?.text ?? null)) {
      store.setTransferSummary(next);
    }

    if (activeCount > 0) {
      autoCollapseOnSettleRef.current = true;
      return;
    }
    if (autoCollapseOnSettleRef.current) {
      autoCollapseOnSettleRef.current = false;
      if (shouldAutoCollapseTransferDrawer(transferSnapshot)) {
        setTransferDrawerCollapsed(true);
      }
    }
  }, [store, transferSnapshot]);

  useEffect(() => {
    const clearIntent = () => {
      clearActiveLocalDrag();
      setDropIntent(null);
    };
    const clearStaleDrag = () => clearActiveLocalDrag();
    window.addEventListener("dragend", clearIntent);
    window.addEventListener("drop", clearIntent);
    window.addEventListener("mousedown", clearStaleDrag);
    return () => {
      window.removeEventListener("dragend", clearIntent);
      window.removeEventListener("drop", clearIntent);
      window.removeEventListener("mousedown", clearStaleDrag);
    };
  }, []);

  // Hydrate direct ?view or ?edit deep-link boots once parent directory loads
  useEffect(() => {
    const pending = state.pendingEntryOpen;
    if (!pending || state.loading) return;
    const match = state.directory.paths.find((item) => item.name === pending.targetName);
    store.setPendingEntryOpen(null);
    if (!match) return;
    setQuickLook({
      open: true,
      activeName: match.name,
      editing: pending.action === "edit",
    });
  }, [state.pendingEntryOpen, state.loading, state.directory.paths, store]);

  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      if (editorDirtyRef.current && !window.confirm("You have unsaved changes. Leave this page anyway?")) {
        store.pushCurrentHistory();
        return;
      }
      setQuickLook({ open: false, activeName: null, editing: false });
      setRenamingName(null);
      setContextMenu(null);
      void store.handlePopState(window.location.pathname, window.location.search, e.state);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [store]);

  // Keep keyboard-focused row visible inside virtualized scroll container
  useEffect(() => {
    const focused = state.selection.focusedName;
    const container = scrollRef.current;
    if (!focused || !container) return;
    const visible = store.getVisibleNames();
    const idx = visible.indexOf(focused);
    if (idx === -1) return;

    if (state.viewMode === "details") {
      const rowTop = 30 + idx * 32;
      const rowBottom = rowTop + 32;
      if (rowTop < container.scrollTop + 30) {
        container.scrollTop = Math.max(0, rowTop - 30);
      } else if (rowBottom > container.scrollTop + container.clientHeight) {
        container.scrollTop = rowBottom - container.clientHeight;
      }
    } else {
      const cols = Math.max(1, Math.floor((container.clientWidth - 32 + 12) / (164 + 12)));
      const row = Math.floor(idx / cols);
      const tileTop = 16 + row * (146 + 12);
      const tileBottom = tileTop + 146;
      if (tileTop < container.scrollTop) {
        container.scrollTop = tileTop;
      } else if (tileBottom > container.scrollTop + container.clientHeight) {
        container.scrollTop = tileBottom - container.clientHeight;
      }
    }
  }, [state.selection.focusedName, state.viewMode, store]);

  const askConflictDecision = useCallback(
    (prompt: ConflictPrompt): Promise<ConflictDecision> =>
      new Promise<ConflictDecision>((resolve, reject) => {
        setConflictState({ prompt, resolve, reject });
      }),
    [],
  );

  const visibleEntries = store.getVisibleEntries();
  const selectedEntries = useMemo(
    () => visibleEntries.filter((e) => state.selection.selectedNames.has(e.name)),
    [visibleEntries, state.selection.selectedNames],
  );

  // ADR-0003: Debounced ?tokengen pre-minting on selection changes when authenticated
  useEffect(() => {
    if (prevAuthUserRef.current !== state.directory.user) {
      prevAuthUserRef.current = state.directory.user;
      tokenCache.invalidate();
    }
    tokenCache.schedulePrefetch(state.directory.href, selectedEntries, {
      auth: state.directory.auth,
      user: state.directory.user,
    });
  }, [selectedEntries, state.directory.auth, state.directory.href, state.directory.user, tokenCache]);

  const openEntry = useCallback(
    (entry: Entry) => {
      if (isDirEntry(entry)) {
        void store.navigateTo(joinDirAndName(store.getState().directory.href, entry.name));
      } else {
        setQuickLook({ open: true, activeName: entry.name, editing: false });
      }
    },
    [store],
  );

  const openQuickLookOn = useCallback((entryName: string, editing = false) => {
    setQuickLook({ open: true, activeName: entryName, editing });
  }, []);

  const revealSearchEntry = useCallback(
    (entry: Entry) => {
      const curDir = store.getState().directory.href;
      const reveal = resolveSearchHitReveal(curDir, entry.name);
      void store.navigateTo(reveal.parentHref, { focusName: reveal.targetName });
    },
    [store],
  );

  const requestDownloads = useCallback(
    (entries: Entry[]) => {
      const dir = store.getState().directory;
      const targets = buildDownloadTargets(store.client, dir.href, entries, dir.allow_archive);
      if (targets.length === 0) {
        store.setErrorBanner("Archive (.zip) downloads are disabled for folders.");
        return;
      }
      if (entries.length > 10) {
        setBatchDownloadEntries(entries);
        return;
      }
      triggerNativeDownloads(targets);
    },
    [store],
  );

  const startCopyEntries = useCallback(
    (entries: Entry[]) => {
      if (entries.length === 0) return;
      store.setClipboard({ mode: "copy", sourceDir: store.getState().directory.href, entries: [...entries] });
      showNotice(`Copied ${entries.length} ${entries.length === 1 ? "item" : "items"} to Clipboard`);
    },
    [showNotice, store],
  );

  const startCutEntries = useCallback(
    (entries: Entry[]) => {
      if (entries.length === 0) return;
      const blocker = entries.find((e) => !canMoveEntry(e));
      if (blocker) {
        store.setErrorBanner(`Cannot cut "${blocker.name}": ${formatDeniedReason(blocker, "move")}.`);
        return;
      }
      store.setClipboard({ mode: "cut", sourceDir: store.getState().directory.href, entries: [...entries] });
      showNotice(`Cut ${entries.length} ${entries.length === 1 ? "item" : "items"} to Clipboard`);
    },
    [showNotice, store],
  );

  const handlePaste = useCallback(async () => {
    const cur = store.getState();
    const clip = cur.clipboard;
    if (!clip || clip.entries.length === 0 || pasteBusy) return;
    if (!cur.directory.allow_upload) {
      store.setErrorBanner("Uploads are disabled for this directory.");
      return;
    }

    setPasteBusy(true);
    store.setErrorBanner(null);
    try {
      const summary = await executeBatchPaste({
        client: store.client,
        mode: clip.mode,
        sourceDir: clip.sourceDir,
        entries: clip.entries,
        destDir: cur.directory.href,
        resolveConflict: askConflictDecision,
      });
      if (clip.mode === "cut") {
        store.setClipboard(null);
      }
      await store.refresh({ refreshTree: true });
      showNotice(
        `${clip.mode === "cut" ? "Moved" : "Pasted"} ${summary.completed} ${summary.completed === 1 ? "item" : "items"}` +
          (summary.skipped > 0 ? ` (${summary.skipped} skipped)` : ""),
      );
    } catch (err) {
      if (err instanceof ConflictCancelledError || err instanceof DufsApiError) {
        await store.refresh({ refreshTree: true });
      }
      if (!(err instanceof ConflictCancelledError)) {
        store.setErrorBanner(formatDufsErrorMessage(err));
      }
    } finally {
      setPasteBusy(false);
    }
  }, [askConflictDecision, pasteBusy, showNotice, store]);

  const enqueueUploadBatch = useCallback(
    async (destDir: string, files: readonly UploadFileInput[], emptyDirs: readonly string[] = []) => {
      if (files.length === 0 && emptyDirs.length === 0) return;
      store.setErrorBanner(null);
      try {
        const curDir = store.getState().directory;
        const plan = await prepareUploadPlan({
          client: store.client,
          destDir,
          files,
          emptyDirs,
          authFallback: { auth: curDir.auth, user: curDir.user },
          resolveConflict: askConflictDecision,
        });
        for (const relDir of plan.emptyDirs) {
          await store.client.createDirectory(joinDirAndName(destDir, relDir));
        }
        if (plan.emptyDirs.length > 0 && plan.files.length === 0) {
          if (store.getState().directory.href === normalizeDirPath(destDir)) {
            await store.refresh({ refreshTree: true });
          } else {
            store.refreshExpandedTree();
          }
        }
        if (plan.files.length > 0) {
          autoCollapseOnSettleRef.current = true;
          setTransferDrawerCollapsed(false);
          transferQueue.enqueue(
            plan.files.map((item) => ({
              file: item.file,
              destDir,
              relativePath: item.relativePath,
            })),
          );
        } else if (plan.skippedCount > 0) {
          showNotice(`Skipped ${plan.skippedCount} conflicting ${plan.skippedCount === 1 ? "item" : "items"}`);
        }
      } catch (err) {
        if (!(err instanceof ConflictCancelledError)) {
          store.setErrorBanner(formatDufsErrorMessage(err));
        }
      }
    },
    [askConflictDecision, showNotice, store, transferQueue],
  );

  const fetchAndEnqueueRemoteDrop = useCallback(
    async (
      normDest: string,
      noticeText: string,
      source: Parameters<typeof collectCrossInstanceDropFiles>[0],
    ) => {
      const curDir = store.getState().directory;
      if (normDest === curDir.href && !curDir.allow_upload) {
        store.setErrorBanner("Uploads are disabled for this directory.");
        return;
      }
      store.setErrorBanner(null);
      showNotice(noticeText);
      try {
        const collected = await collectCrossInstanceDropFiles(source);
        if (collected.files.length === 0 && collected.emptyDirs.length === 0) return;
        await enqueueUploadBatch(normDest, collected.files, collected.emptyDirs);
      } catch (err) {
        store.setErrorBanner(formatDufsErrorMessage(err));
      }
    },
    [enqueueUploadBatch, showNotice, store],
  );

  const handleDropOnDir = useCallback(
    async (e: React.DragEvent, destDir: string, opts?: { isDirectoryPaneBackground?: boolean }) => {
      clearActiveLocalDrag();
      setDropIntent(null);
      const normDest = normalizeDirPath(destDir);
      const curDir = store.getState().directory;

      if (hasInternalDragType(e.dataTransfer)) {
        const rawPayload = e.dataTransfer.getData(DUFS_DRAG_MIME);
        const parsed = parseInternalDragPayload(rawPayload);
        if (!parsed) return;

        const currentOrigin = typeof window !== "undefined" ? window.location.origin : "";
        if (isSameInstanceDragPayload(parsed, currentOrigin, store.client.uriPrefix)) {
          const copyModifier = e.ctrlKey || e.altKey;
          if (opts?.isDirectoryPaneBackground && parsed.sourceDir === normDest && !copyModifier) {
            return;
          }
          store.setErrorBanner(null);
          try {
            const isSameSourceDir = parsed.sourceDir === curDir.href;
            const result = await executeInternalDrop({
              client: store.client,
              rawPayload,
              destDir: normDest,
              copyModifier,
              sourceEntriesLookup: isSameSourceDir ? curDir.paths : undefined,
              sourceDirectoryPerms: isSameSourceDir
                ? { allow_upload: curDir.allow_upload, allow_delete: curDir.allow_delete }
                : undefined,
              resolveConflict: askConflictDecision,
            });
            if (!result.handled || result.noOp) return;
            await store.refresh({ refreshTree: true });
            showNotice(
              `${result.mode === "cut" ? "Moved" : "Copied"} ${result.completed} ${result.completed === 1 ? "item" : "items"}` +
                (result.skipped > 0 ? ` (${result.skipped} skipped)` : ""),
            );
          } catch (err) {
            if (err instanceof ConflictCancelledError || err instanceof DufsApiError) {
              await store.refresh({ refreshTree: true });
            }
            if (!(err instanceof ConflictCancelledError)) {
              store.setErrorBanner(formatDufsErrorMessage(err));
            }
          }
          return;
        }

        // Cross-instance dufs-webui drop (e.g. another port/origin): fetch from source and upload to target
        await fetchAndEnqueueRemoteDrop(
          normDest,
          `Fetching ${parsed.entries.length} ${parsed.entries.length === 1 ? "item" : "items"} from ${parsed.origin ?? "remote instance"}…`,
          { payload: parsed },
        );
        return;
      }

      const collected = await collectDroppedFiles(e.dataTransfer);
      if (collected.files.length > 0 || collected.emptyDirs.length > 0) {
        await enqueueUploadBatch(normDest, collected.files, collected.emptyDirs);
        return;
      }

      // Cross-process browser drop (e.g. separate Firefox profile/instance where custom MIME is stripped)
      const remoteUrls = extractDroppedRemoteUrls(e.dataTransfer);
      if (remoteUrls.length === 0) return;
      await fetchAndEnqueueRemoteDrop(
        normDest,
        `Fetching ${remoteUrls.length} ${remoteUrls.length === 1 ? "item" : "items"}…`,
        { remoteUrls },
      );
    },
    [askConflictDecision, enqueueUploadBatch, fetchAndEnqueueRemoteDrop, showNotice, store],
  );

  const startRenameEntry = useCallback(
    (entry: Entry | undefined) => {
      if (!entry) return;
      if (!canMoveEntry(entry)) {
        store.setErrorBanner(`Cannot rename "${entry.name}": ${formatDeniedReason(entry, "move")}.`);
        return;
      }
      setRenamingName(entry.name);
    },
    [store],
  );

  const handleCommitRename = useCallback(
    async (entry: Entry, rawNextName: string) => {
      setRenamingName(null);
      const trimmed = rawNextName.trim();
      if (!trimmed) return;

      const validationErr = validateEntryName(trimmed);
      if (validationErr) {
        store.setErrorBanner(validationErr);
        return;
      }

      try {
        const finalName = await executeRenameEntry({
          client: store.client,
          directory: store.getState().directory,
          entry,
          nextName: trimmed,
          resolveConflict: askConflictDecision,
        });
        if (finalName) {
          await refreshDirectoryOrSearch(store, finalName);
        }
      } catch (err) {
        if (!(err instanceof ConflictCancelledError)) {
          store.setErrorBanner(formatDufsErrorMessage(err));
        }
      }
    },
    [askConflictDecision, store],
  );

  const requestDeleteEntries = useCallback(
    (entries: Entry[]) => {
      if (entries.length === 0) return;
      const blocker = entries.find((e) => !canDeleteEntry(e));
      if (blocker) {
        store.setErrorBanner(`Cannot delete "${blocker.name}": ${formatDeniedReason(blocker, "delete")}.`);
        return;
      }
      setDeleteDialogEntries([...entries]);
    },
    [store],
  );

  const handleConfirmDelete = useCallback(async () => {
    const entries = deleteDialogEntries;
    if (!entries || entries.length === 0) return;

    try {
      await executeDeleteEntries(store.client, store.getState().directory, entries);
      setDeleteDialogEntries(null);
      await refreshDirectoryOrSearch(store);
      showNotice(`Deleted ${entries.length} ${entries.length === 1 ? "item" : "items"}`);
    } catch (err) {
      setDeleteDialogEntries(null);
      store.setErrorBanner(formatDufsErrorMessage(err));
      await store.refresh({ refreshTree: true });
    }
  }, [deleteDialogEntries, showNotice, store]);

  const handleCreateName = useCallback(
    async (kind: "folder" | "file", name: string) => {
      const cur = store.getState();
      if (!cur.directory.allow_upload) {
        throw new Error("Uploads are disabled for this directory.");
      }
      if (kind === "file" && cur.directory.paths.some((e) => e.name === name)) {
        throw new Error(`An entry named "${name}" already exists.`);
      }
      await ensureAuthForWrite(store.client, cur.directory);
      const targetPath = joinDirAndName(cur.directory.href, name);
      if (kind === "folder") {
        await store.client.createDirectory(targetPath);
      } else {
        await store.client.saveText(targetPath, "");
      }
      setNameDialog(null);
      store.refreshExpandedTree({ skipDir: cur.directory.href });
      await store.navigateTo(cur.directory.href, { pushHistory: false, focusName: name });
    },
    [store],
  );

  const copyUrlToClipboard = useCallback(
    async (relUrl: string) => {
      const url = new URL(relUrl, window.location.origin).href;
      await copyTextToClipboard(url);
      showNotice("Copied URL", url);
    },
    [showNotice],
  );

  const copySignedLink = useCallback(
    async (mint: () => Promise<string>) => {
      try {
        const signed = await mint();
        await copyTextToClipboard(signed);
        showNotice("Copied signed link", signed);
      } catch (err) {
        store.setErrorBanner(formatDufsErrorMessage(err));
      }
    },
    [showNotice, store],
  );

  const handleCopySignedLink = useCallback(
    async (entry: Entry) => {
      const curDir = store.getState().directory.href;
      await copySignedLink(() => mintSignedEntryLink(store.client, curDir, entry));
    },
    [copySignedLink, store],
  );

  const downloadDirArchive = useCallback(
    (dirPath: string) => {
      const name = dirPath === "/" ? "archive" : dirPath.split("/").pop() || "archive";
      const zipUrl = `${store.client.dirUrl(dirPath)}?zip`;
      triggerNativeDownloads([{ url: zipUrl, filename: `${name}.zip`, isDir: true }]);
    },
    [store],
  );

  const openDirContextMenu = useCallback(
    (e: React.MouseEvent, dirPath: string, options?: { fromTree?: boolean }) => {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({ kind: "dir", x: e.clientX, y: e.clientY, dirPath, fromTree: options?.fromTree });
    },
    [],
  );

  const revealPathInTree = useCallback(
    async (dirPath: string) => {
      await store.revealInTree(dirPath);
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
      setRevealedTreePath(dirPath);
      revealTimerRef.current = setTimeout(() => setRevealedTreePath(null), 1800);
      requestAnimationFrame(() => {
        const el = document.querySelector(`[data-tree-dir="${CSS.escape(dirPath)}"]`);
        el?.scrollIntoView({ block: "nearest" });
      });
    },
    [store],
  );

  const goBack = useCallback(() => {
    if (store.canGoBack()) window.history.back();
  }, [store]);

  const goForward = useCallback(() => {
    if (store.canGoForward()) window.history.forward();
  }, [store]);

  const handleContextMenuAction = useCallback(
    async (action: ContextMenuActionId) => {
      if (!contextMenu) return;
      const cur = store.getState();

      if (action === "back") {
        goBack();
        return;
      }
      if (action === "forward") {
        goForward();
        return;
      }
      if (action === "refresh") {
        await store.refresh({ refreshTree: true });
        return;
      }

      if (contextMenu.kind === "dir") {
        const { dirPath } = contextMenu;
        switch (action) {
          case "open":
            void store.navigateTo(dirPath);
            break;
          case "reveal-in-tree":
            await revealPathInTree(dirPath);
            break;
          case "download":
            downloadDirArchive(dirPath);
            break;
          case "copy-url":
            await copyUrlToClipboard(store.client.dirUrl(dirPath));
            break;
          case "copy-signed-link":
            await copySignedLink(() => mintSignedDirLink(store.client, dirPath));
            break;
          case "pin":
            if (dirPath !== "/") store.togglePin(dirPath);
            break;
        }
        return;
      }

      const entries = contextMenu.entries;
      const single = entries.length === 1 ? entries[0] : null;

      switch (action) {
        case "open":
          if (single) openEntry(single);
          break;
        case "quick-look":
          if (entries[0]) openQuickLookOn(entries[0].name, false);
          break;
        case "edit":
          if (single) openQuickLookOn(single.name, true);
          break;
        case "reveal":
          if (single) revealSearchEntry(single);
          break;
        case "reveal-in-tree":
          if (single && isDirEntry(single)) {
            await revealPathInTree(joinDirAndName(cur.directory.href, single.name));
          }
          break;
        case "download":
          if (entries.length === 0) {
            downloadDirArchive(cur.directory.href);
          } else {
            requestDownloads(entries);
          }
          break;
        case "copy-url":
          if (single) {
            await copyUrlToClipboard(store.client.entryUrl(cur.directory.href, single.name, isDirEntry(single)));
          }
          break;
        case "copy-signed-link":
          if (single) await handleCopySignedLink(single);
          break;
        case "copy-hash":
          if (single && !isDirEntry(single)) {
            try {
              const digest = await store.client.computeSha256(joinDirAndName(cur.directory.href, single.name));
              await copyTextToClipboard(digest);
              showNotice("Copied SHA-256", digest);
            } catch (err) {
              store.setErrorBanner(formatDufsErrorMessage(err));
            }
          }
          break;
        case "pin":
          if (single && isDirEntry(single)) {
            store.togglePin(joinDirAndName(cur.directory.href, single.name));
          } else {
            store.togglePin(cur.directory.href);
          }
          break;
        case "rename":
          if (single) startRenameEntry(single);
          break;
        case "cut":
          startCutEntries(entries);
          break;
        case "copy":
          startCopyEntries(entries);
          break;
        case "paste":
          await handlePaste();
          break;
        case "delete":
          requestDeleteEntries(entries);
          break;
        case "new-folder":
          setNameDialog("folder");
          break;
        case "new-file":
          setNameDialog("file");
          break;
      }
    },
    [
      contextMenu,
      copySignedLink,
      copyUrlToClipboard,
      downloadDirArchive,
      goBack,
      goForward,
      handleCopySignedLink,
      handlePaste,
      openEntry,
      openQuickLookOn,
      requestDeleteEntries,
      requestDownloads,
      revealPathInTree,
      revealSearchEntry,
      showNotice,
      startCopyEntries,
      startCutEntries,
      startRenameEntry,
      store,
    ],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        setLocationEditing(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        store.toggleSidebar();
        return;
      }
      if ((e.ctrlKey && e.key.toLowerCase() === "i") || (e.altKey && e.key.toLowerCase() === "i")) {
        e.preventDefault();
        store.toggleInspector();
        return;
      }
      if (e.altKey && e.key === "1") {
        e.preventDefault();
        store.setViewMode("details");
        return;
      }
      if (e.altKey && e.key === "2") {
        e.preventDefault();
        store.setViewMode("icons");
        return;
      }
      if (e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        void store.goUp();
        return;
      }

      // Recursive Search shortcuts: Ctrl+K or Ctrl+Shift+F (never Ctrl+F!)
      if (
        !quickLookOpenRef.current &&
        (((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") ||
          ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "f"))
      ) {
        if (store.getState().directory.allow_search) {
          e.preventDefault();
          setContextMenu(null);
          setSearchModalOpen(true);
        }
        return;
      }

      if (isTypingTarget(e.target)) {
        if (e.key === "Escape" && e.target === filterRef.current) {
          store.setFilter("");
          filterRef.current?.blur();
        }
        return;
      }

      if (modalOpenRef.current) return;

      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        goBack();
        return;
      }
      if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        goForward();
        return;
      }

      const cur = store.getState();
      const visible = store.getVisibleEntries();
      const curSelected = visible.filter((item) => cur.selection.selectedNames.has(item.name));

      if (e.key.toLowerCase() === "n" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (cur.directory.allow_upload) {
          e.preventDefault();
          setNameDialog("folder");
        } else {
          store.setErrorBanner("Uploads are disabled for this directory.");
        }
        return;
      }

      if (e.key === "F2" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const targetName =
          cur.selection.focusedName ?? (curSelected.length === 1 ? curSelected[0].name : null);
        const targetEntry = targetName ? visible.find((item) => item.name === targetName) : undefined;
        if (targetEntry) {
          e.preventDefault();
          startRenameEntry(targetEntry);
        }
        return;
      }

      if (e.key === "Delete" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (curSelected.length > 0) {
          e.preventDefault();
          requestDeleteEntries(curSelected);
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "c") {
        if (!window.getSelection()?.toString() && curSelected.length > 0) {
          e.preventDefault();
          startCopyEntries(curSelected);
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "x") {
        if (!window.getSelection()?.toString() && curSelected.length > 0) {
          e.preventDefault();
          startCutEntries(curSelected);
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "v") {
        if (cur.clipboard && cur.clipboard.entries.length > 0) {
          e.preventDefault();
          void handlePaste();
        }
        return;
      }

      if (e.key === " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const targetName =
          cur.selection.focusedName ??
          (cur.selection.selectedNames.size > 0 ? [...cur.selection.selectedNames][0] : null);
        if (targetName) {
          e.preventDefault();
          openQuickLookOn(targetName, false);
        }
        return;
      }
      if (e.key.toLowerCase() === "e" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const targetName =
          cur.selection.focusedName ??
          (cur.selection.selectedNames.size === 1 ? [...cur.selection.selectedNames][0] : null);
        if (!targetName) return;
        const targetEntry = visible.find((item) => item.name === targetName);
        if (targetEntry && isEditableCandidate(targetEntry, false)) {
          e.preventDefault();
          openQuickLookOn(targetEntry.name, true);
        }
        return;
      }
      if (e.key.toLowerCase() === "r" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setContextMenu(null);
        void store.refresh({ refreshTree: true });
        return;
      }
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        filterRef.current?.focus();
        filterRef.current?.select();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        store.selectAll();
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        void store.goUp();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        store.moveFocus(1, e.shiftKey);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        store.moveFocus(-1, e.shiftKey);
        return;
      }
      if (e.key === "PageDown") {
        e.preventDefault();
        store.moveFocus(12, e.shiftKey);
        return;
      }
      if (e.key === "PageUp") {
        e.preventDefault();
        store.moveFocus(-12, e.shiftKey);
        return;
      }
      if (e.key === "Home") {
        e.preventDefault();
        store.jumpFocusEdge(false, e.shiftKey);
        return;
      }
      if (e.key === "End") {
        e.preventDefault();
        store.jumpFocusEdge(true, e.shiftKey);
        return;
      }
      if (e.key === "Enter") {
        const focusedName = cur.selection.focusedName;
        if (!focusedName) return;
        const entry = visible.find((item) => item.name === focusedName);
        if (entry) {
          e.preventDefault();
          if (isDirEntry(entry)) {
            void store.navigateTo(joinDirAndName(cur.directory.href, entry.name));
          } else {
            openQuickLookOn(entry.name, false);
          }
        }
        return;
      }
      if (e.key === "Escape") {
        if (contextMenu) {
          setContextMenu(null);
        } else if (cur.filter) {
          store.setFilter("");
        } else if (cur.searchResults !== null) {
          store.setSearchState(null, null);
        } else {
          store.clearSelection();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    contextMenu,
    goBack,
    goForward,
    handlePaste,
    openQuickLookOn,
    requestDeleteEntries,
    startCopyEntries,
    startCutEntries,
    startRenameEntry,
    store,
  ]);

  const visibleCount = visibleEntries.length;
  const selectedCount = state.selection.selectedNames.size;
  const zipHref = `${store.client.dirUrl(state.directory.href)}?zip`;

  const canUpload = state.directory.allow_upload;
  const moveBlocker = selectedEntries.find((e) => !canMoveEntry(e));
  const deleteBlocker = selectedEntries.find((e) => !canDeleteEntry(e));
  const canCutSelection = selectedEntries.length > 0 && !moveBlocker;
  const canDeleteSelection = selectedEntries.length > 0 && !deleteBlocker;
  const clipboardCount = state.clipboard?.entries.length ?? 0;
  const canPaste = clipboardCount > 0 && canUpload && !pasteBusy;

  const contextMenuItems = useMemo(() => {
    if (!contextMenu) return [];
    if (contextMenu.kind === "dir") {
      return buildDirectoryContextMenuItems({
        dirPath: contextMenu.dirPath,
        directory: state.directory,
        pinnedDirs: state.pinnedDirs,
        includeRevealInTree: !contextMenu.fromTree,
      });
    }
    return buildContextMenuItems({
      directory: state.directory,
      selectedEntries: contextMenu.entries,
      hasClipboard: clipboardCount > 0,
      isSearchMode: state.searchResults !== null,
      pinnedDirs: state.pinnedDirs,
    });
  }, [clipboardCount, contextMenu, state.directory, state.pinnedDirs, state.searchResults]);

  return (
    <div className="wb-shell" data-testid="workbench-shell">
      {/* Tier 1: Navigation + Pill Location Bar + Filter + Search */}
      <header className="wb-tier1">
        <div className="wb-toolbar-group">
          <button
            type="button"
            className="wb-btn wb-btn-icon"
            data-testid="nav-up-btn"
            disabled={state.directory.href === "/"}
            aria-label="Up"
            title="Up (Backspace / Alt+Up)"
            onClick={() => void store.goUp()}
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            className="wb-btn wb-btn-icon"
            data-testid="nav-back-btn"
            disabled={!store.canGoBack()}
            aria-label="Back"
            title="Back (Alt+Left)"
            onClick={goBack}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            className="wb-btn wb-btn-icon"
            data-testid="nav-forward-btn"
            disabled={!store.canGoForward()}
            aria-label="Forward"
            title="Forward (Alt+Right)"
            onClick={goForward}
          >
            <ArrowRight size={14} />
          </button>
        </div>

        <LocationBar
          store={store}
          editing={locationEditing}
          setEditing={setLocationEditing}
          onDropOnDir={(e, destDir) => void handleDropOnDir(e, destDir)}
          onDropIntentChange={setDropIntent}
          onContextMenuDir={openDirContextMenu}
        />

        <div className="wb-filter-pill">
          <Filter size={12} color="var(--ink-muted)" style={{ flexShrink: 0 }} />
          <input
            ref={filterRef}
            className="wb-filter-input"
            data-testid="filter-input"
            aria-label="Filter entries"
            placeholder="Filter ( / )"
            value={state.filter}
            onChange={(e) => store.setFilter(e.target.value)}
          />
          {state.filter && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => store.setFilter("")}
              style={{
                border: "none",
                background: "transparent",
                padding: 0,
                cursor: "pointer",
                color: "var(--ink-muted)",
                display: "inline-flex",
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>

        <button
          type="button"
          className="wb-btn"
          data-testid="search-btn"
          disabled={!state.directory.allow_search}
          title={
            state.directory.allow_search
              ? "Recursive Search (Ctrl+K / Ctrl+Shift+F)"
              : "Search is disabled on this server"
          }
          onClick={() => setSearchModalOpen(true)}
        >
          <Search size={13} />
          <span>Search</span>
        </button>
      </header>

      {/* Tier 2: Action Bar */}
      <header className="wb-tier2">
        <div className="wb-toolbar-group">
          <button
            type="button"
            className="wb-btn"
            data-testid="toggle-sidebar-btn"
            data-active={state.sidebarOpen}
            title="Toggle Sidebar (Ctrl+B)"
            onClick={() => store.toggleSidebar()}
          >
            <PanelLeft size={13} />
            <span>Sidebar</span>
          </button>
          <div className="wb-divider-v" />
          <button
            type="button"
            className="wb-btn"
            data-testid="new-folder-btn"
            disabled={!canUpload}
            title={canUpload ? "New Folder (Shift+N)" : "Uploads are disabled for this directory"}
            onClick={() => setNameDialog("folder")}
          >
            <FolderPlus size={13} />
            <span>New Folder</span>
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="new-file-btn"
            disabled={!canUpload}
            title={canUpload ? "Create empty file" : "Uploads are disabled for this directory"}
            onClick={() => setNameDialog("file")}
          >
            <FilePlus size={13} />
            <span>New File</span>
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="upload-btn"
            disabled={!canUpload}
            title={canUpload ? "Upload files to current directory" : "Uploads are disabled for this directory"}
            onClick={() => uploadInputRef.current?.click()}
          >
            <Upload size={13} />
            <span>Upload</span>
          </button>
          <input
            ref={uploadInputRef}
            type="file"
            multiple
            data-testid="upload-file-input"
            style={{ display: "none" }}
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (picked.length > 0) {
                void enqueueUploadBatch(
                  store.getState().directory.href,
                  picked.map((file) => ({ file, relativePath: file.name })),
                );
              }
            }}
          />
          <button
            type="button"
            className="wb-btn"
            data-testid="cut-btn"
            disabled={!canCutSelection}
            title={
              selectedEntries.length === 0
                ? "Select entries to cut (Ctrl+X)"
                : moveBlocker
                  ? `Cannot cut: ${formatDeniedReason(moveBlocker, "move")}`
                  : "Cut (Ctrl+X)"
            }
            onClick={() => startCutEntries(selectedEntries)}
          >
            <Scissors size={13} />
            <span>Cut</span>
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="copy-btn"
            disabled={selectedEntries.length === 0}
            title={selectedEntries.length === 0 ? "Select entries to copy (Ctrl+C)" : "Copy (Ctrl+C)"}
            onClick={() => startCopyEntries(selectedEntries)}
          >
            <Copy size={13} />
            <span>Copy</span>
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="paste-btn"
            disabled={!canPaste}
            data-active={clipboardCount > 0 ? "true" : undefined}
            title={
              clipboardCount === 0
                ? "Clipboard is empty"
                : !canUpload
                  ? "Uploads are disabled for this directory"
                  : `Paste ${clipboardCount} ${clipboardCount === 1 ? "item" : "items"} (Ctrl+V)`
            }
            onClick={() => void handlePaste()}
          >
            <ClipboardPaste size={13} />
            <span>{clipboardCount > 0 ? `Paste (${clipboardCount})` : "Paste"}</span>
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="delete-btn"
            disabled={!canDeleteSelection}
            title={
              selectedEntries.length === 0
                ? "Select entries to delete (Delete)"
                : deleteBlocker
                  ? `Cannot delete: ${formatDeniedReason(deleteBlocker, "delete")}`
                  : "Delete (Delete)"
            }
            onClick={() => requestDeleteEntries(selectedEntries)}
          >
            <Trash2 size={13} />
            <span>Delete</span>
          </button>
          {state.directory.allow_archive && (
            <a className="wb-btn" href={zipHref} data-testid="download-zip-btn" title="Download current directory as .zip">
              <Download size={13} />
              <span>Download .zip</span>
            </a>
          )}
        </div>

        <div className="wb-toolbar-group">
          <button
            type="button"
            className="wb-btn"
            data-testid="view-details-btn"
            data-active={state.viewMode === "details"}
            title="Details view (Alt+1)"
            onClick={() => store.setViewMode("details")}
          >
            <List size={13} />
            <span>Details</span>
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="view-icons-btn"
            data-active={state.viewMode === "icons"}
            title="Icons view (Alt+2)"
            onClick={() => store.setViewMode("icons")}
          >
            <LayoutGrid size={13} />
            <span>Icons</span>
          </button>
          <button
            type="button"
            className="wb-btn wb-btn-icon"
            data-testid="theme-toggle-btn"
            title="Toggle Dark / Light theme"
            onClick={() => store.toggleTheme()}
          >
            {state.theme === "dark" ? <Sun size={13} /> : <Moon size={13} />}
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="toggle-inspector-btn"
            data-active={state.inspectorOpen}
            title="Toggle Inspector (Alt+I / Ctrl+I)"
            onClick={() => store.toggleInspector()}
          >
            <PanelRight size={13} />
            <span>Inspector</span>
          </button>
        </div>
      </header>

      {/* Main Three-Zone Workbench */}
      <div className="wb-body">
        <Sidebar
          store={store}
          onDropOnDir={(e, destDir) => void handleDropOnDir(e, destDir)}
          onDropIntentChange={setDropIntent}
          onContextMenuDir={openDirContextMenu}
          revealedTreePath={revealedTreePath}
        />
        <DirectoryPane
          store={store}
          scrollRef={scrollRef}
          onOpenEntry={openEntry}
          renamingEntryName={renamingName}
          onCommitRename={handleCommitRename}
          onCancelRename={() => setRenamingName(null)}
          onRevealEntry={revealSearchEntry}
          tokenCache={tokenCache}
          onDropOnDir={(e, destDir, opts) => void handleDropOnDir(e, destDir, opts)}
          dropIntent={dropIntent}
          onDropIntentChange={setDropIntent}
          onContextMenuEntry={(e, entry) => {
            e.preventDefault();
            e.stopPropagation();
            const curSelected = store.getState().selection.selectedNames;
            let entriesForMenu: Entry[];
            if (curSelected.has(entry.name)) {
              entriesForMenu = store.getVisibleEntries().filter((item) => curSelected.has(item.name));
            } else {
              store.selectSingle(entry.name);
              entriesForMenu = [entry];
            }
            setContextMenu({ kind: "entries", x: e.clientX, y: e.clientY, entries: entriesForMenu });
          }}
          onContextMenuEmpty={(e) => {
            e.preventDefault();
            store.clearSelection();
            setContextMenu({ kind: "entries", x: e.clientX, y: e.clientY, entries: [] });
          }}
        />
        <InspectorSlot
          store={store}
          engine={previewEngine}
          onOpenQuickLook={(name) => openQuickLookOn(name, false)}
          onOpenEdit={(entry) => openQuickLookOn(entry.name, true)}
          onRevealEntry={revealSearchEntry}
          onCopySignedLink={(entry) => void handleCopySignedLink(entry)}
        />
      </div>

      {quickLook.open && quickLook.activeName && (
        <QuickLookModal
          store={store}
          inspectorEngine={previewEngine}
          activeName={quickLook.activeName}
          editing={quickLook.editing}
          onChangeActiveName={(name) => setQuickLook((prev) => ({ ...prev, activeName: name }))}
          onSetEditing={(editing) => setQuickLook((prev) => ({ ...prev, editing }))}
          onDirtyChange={(dirty) => {
            editorDirtyRef.current = dirty;
          }}
          onClose={() => setQuickLook({ open: false, activeName: null, editing: false })}
        />
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          canGoBack={store.canGoBack()}
          canGoForward={store.canGoForward()}
          onAction={(id) => void handleContextMenuAction(id)}
          onClose={() => setContextMenu(null)}
        />
      )}

      {nameDialog && (
        <NameInputDialog
          kind={nameDialog}
          currentDir={state.directory.href}
          onSubmit={(name) => handleCreateName(nameDialog, name)}
          onCancel={() => setNameDialog(null)}
        />
      )}

      {deleteDialogEntries && (
        <DeleteConfirmDialog
          entries={deleteDialogEntries}
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeleteDialogEntries(null)}
        />
      )}

      {batchDownloadEntries && (
        <BatchDownloadConfirmDialog
          count={batchDownloadEntries.length}
          onConfirm={() => {
            const dir = store.getState().directory;
            const targets = buildDownloadTargets(store.client, dir.href, batchDownloadEntries, dir.allow_archive);
            setBatchDownloadEntries(null);
            triggerNativeDownloads(targets);
          }}
          onCancel={() => setBatchDownloadEntries(null)}
        />
      )}

      {conflictState && (
        <ConflictResolver
          prompt={conflictState.prompt}
          onResolve={(decision) => {
            const current = conflictState;
            setConflictState(null);
            current.resolve(decision);
          }}
          onCancel={() => {
            const current = conflictState;
            setConflictState(null);
            current.reject(new ConflictCancelledError());
          }}
        />
      )}

      {searchModalOpen && (
        <RecursiveSearchModal
          store={store}
          dirHref={state.directory.href}
          initialQuery={state.searchQuery ?? ""}
          onClose={() => setSearchModalOpen(false)}
        />
      )}

      <TransferDrawer
        queue={transferQueue}
        collapsed={transferDrawerCollapsed}
        onCollapse={() => setTransferDrawerCollapsed(true)}
      />

      {/* Status Strip */}
      <footer className="wb-status" data-testid="status-strip">
        <div className="tabular" style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span>
            {visibleCount} {visibleCount === 1 ? "item" : "items"}
            {selectedCount > 0 ? ` · ${selectedCount} selected` : ""}
          </span>
          <AuthControls store={store} />
        </div>
        <div className="tabular" style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {statusNotice && (
            <span
              data-testid="status-notice"
              data-notice-detail={statusNotice.detail ?? ""}
              style={{ color: "var(--accent-blue)" }}
            >
              {statusNotice.text}
            </span>
          )}
          <TransferStatusPill
            snapshot={transferSnapshot}
            collapsed={transferDrawerCollapsed}
            onToggle={() => setTransferDrawerCollapsed((c) => !c)}
          />
          <span>
            {pasteBusy
              ? "Applying operation…"
              : state.loading
                ? "Loading…"
                : state.directory.uri_prefix !== "/"
                  ? `prefix: ${state.directory.uri_prefix}`
                  : ""}
          </span>
          {import.meta.env.MODE === "demo" && (
            <span
              className="wb-badge"
              data-testid="demo-badge"
              title="In-browser sandbox (changes stay in memory)"
              style={{ color: "var(--accent-blue)" }}
            >
              demo
            </span>
          )}
          <span
            className="wb-badge"
            data-testid="app-version"
            title={`dufs-webui v${APP_VERSION}`}
          >
            v{APP_VERSION}
          </span>
        </div>
      </footer>
    </div>
  );
}
