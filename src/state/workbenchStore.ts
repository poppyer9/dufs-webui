import { useSyncExternalStore } from "react";
import {
  DufsApiError,
  DufsClient,
  browserPathToDirHref,
  formatDufsErrorMessage,
  getParentDirHref,
  isDirEntry,
  normalizeDirPath,
  parseInitialPayload,
  type DirectoryData,
  type Entry,
} from "../api/dufsClient";

export const INSPECTOR_MIN_WIDTH = 280;
export const INSPECTOR_MAX_WIDTH = 640;

export interface DetailsColWidths {
  nameMin: number;
  kind: number;
  size: number;
  mtime: number;
}

export const DEFAULT_DETAILS_COL_WIDTHS: DetailsColWidths = {
  nameMin: 220,
  kind: 96,
  size: 108,
  mtime: 146,
};

export const DETAILS_COL_BOUNDS = {
  nameMin: [120, 1200],
  kind: [56, 320],
  size: [64, 260],
  mtime: [88, 320],
} as const;

function clampCol(value: unknown, fallback: number, bounds: readonly [number, number]): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(bounds[0], Math.min(bounds[1], Math.round(value)));
}

export function clampDetailsColWidths(raw: Partial<DetailsColWidths> | null | undefined): DetailsColWidths {
  return {
    nameMin: clampCol(raw?.nameMin, DEFAULT_DETAILS_COL_WIDTHS.nameMin, DETAILS_COL_BOUNDS.nameMin),
    kind: clampCol(raw?.kind, DEFAULT_DETAILS_COL_WIDTHS.kind, DETAILS_COL_BOUNDS.kind),
    size: clampCol(raw?.size, DEFAULT_DETAILS_COL_WIDTHS.size, DETAILS_COL_BOUNDS.size),
    mtime: clampCol(raw?.mtime, DEFAULT_DETAILS_COL_WIDTHS.mtime, DETAILS_COL_BOUNDS.mtime),
  };
}

export type ViewMode = "details" | "icons";
export type SortKey = "name" | "size" | "mtime";
export type ThemeMode = "dark" | "light";

export interface SelectionState {
  selectedNames: Set<string>;
  focusedName: string | null;
  anchorName: string | null;
}

export interface PendingEntryOpen {
  action: "edit" | "quick-look";
  entryHref: string;
  targetName: string;
  editable: boolean;
}

export interface ClipboardState {
  mode: "copy" | "cut";
  sourceDir: string;
  entries: Entry[];
}

export interface WorkbenchState {
  directory: DirectoryData;
  loading: boolean;
  errorBanner: string | null;
  viewMode: ViewMode;
  sortKey: SortKey;
  sortAsc: boolean;
  filter: string;
  theme: ThemeMode;
  sidebarOpen: boolean;
  sidebarWidth: number;
  inspectorOpen: boolean;
  inspectorWidth: number;
  detailsColWidths: DetailsColWidths;
  pinnedDirs: string[];
  expandedTreePaths: Set<string>;
  treeChildren: Record<string, Entry[]>;
  loadingTreePaths: Set<string>;
  selection: SelectionState;
  historyIndex: number;
  historyMaxIndex: number;
  // Extension slots for Tickets 03, 04, 05
  pendingEntryOpen: PendingEntryOpen | null;
  clipboard: ClipboardState | null;
  searchQuery: string | null;
  searchResults: Entry[] | null;
  transferSummary: { activeCount: number; text: string } | null;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortAndFilterEntries(
  entries: readonly Entry[],
  sortKey: SortKey,
  sortAsc: boolean,
  filter: string,
): Entry[] {
  const needle = filter.trim().toLowerCase();
  const filtered = needle
    ? entries.filter((entry) => entry.name.toLowerCase().includes(needle))
    : [...entries];

  const sortDirection = sortAsc ? 1 : -1;
  filtered.sort((a, b) => {
    const aDir = isDirEntry(a) ? 0 : 1;
    const bDir = isDirEntry(b) ? 0 : 1;
    if (aDir !== bDir) return aDir - bDir;

    if (sortKey === "size") {
      if (a.size !== b.size) return (a.size - b.size) * sortDirection;
    } else if (sortKey === "mtime") {
      if (a.mtime !== b.mtime) return (a.mtime - b.mtime) * sortDirection;
    }
    return NAME_COLLATOR.compare(a.name, b.name) * sortDirection;
  });

  return filtered;
}

export function selectRangeInList(
  visibleNames: readonly string[],
  current: SelectionState,
  targetName: string,
  additive: boolean,
): SelectionState {
  const targetIdx = visibleNames.indexOf(targetName);
  if (targetIdx === -1) return current;
  const anchor = current.anchorName && visibleNames.includes(current.anchorName) ? current.anchorName : targetName;
  const anchorIdx = visibleNames.indexOf(anchor);
  const start = Math.min(anchorIdx, targetIdx);
  const end = Math.max(anchorIdx, targetIdx);
  const next = additive ? new Set(current.selectedNames) : new Set<string>();
  for (let i = start; i <= end; i++) {
    next.add(visibleNames[i]);
  }
  return {
    selectedNames: next,
    focusedName: targetName,
    anchorName: anchor,
  };
}

export function moveSelectionFocus(
  visibleNames: readonly string[],
  current: SelectionState,
  delta: number,
  extendShift: boolean,
): SelectionState {
  if (visibleNames.length === 0) {
    return { selectedNames: new Set(), focusedName: null, anchorName: null };
  }
  let nextIdx: number;
  if (!current.focusedName || !visibleNames.includes(current.focusedName)) {
    nextIdx = delta >= 0 ? 0 : visibleNames.length - 1;
  } else {
    const curIdx = visibleNames.indexOf(current.focusedName);
    nextIdx = Math.max(0, Math.min(visibleNames.length - 1, curIdx + delta));
  }
  const targetName = visibleNames[nextIdx];
  if (extendShift) {
    return selectRangeInList(visibleNames, current, targetName, false);
  }
  return {
    selectedNames: new Set([targetName]),
    focusedName: targetName,
    anchorName: targetName,
  };
}

export function applyMarqueeSelection(
  hitNames: readonly string[],
  baseSelection: ReadonlySet<string>,
): SelectionState {
  const next = new Set(baseSelection);
  for (const name of hitNames) next.add(name);
  const first = hitNames[0] ?? null;
  return {
    selectedNames: next,
    focusedName: first ?? (next.size > 0 ? [...next][0] : null),
    anchorName: first ?? (next.size > 0 ? [...next][0] : null),
  };
}

export function reconcileSelection(visibleNames: readonly string[], current: SelectionState): SelectionState {
  const valid = new Set(visibleNames);
  const selectedNames = new Set<string>();
  for (const name of current.selectedNames) {
    if (valid.has(name)) selectedNames.add(name);
  }
  const focusedName = current.focusedName && valid.has(current.focusedName) ? current.focusedName : null;
  const anchorName = current.anchorName && valid.has(current.anchorName) ? current.anchorName : focusedName;
  return { selectedNames, focusedName, anchorName };
}

function emptyDirectory(uriPrefix = "/"): DirectoryData {
  return {
    href: "/",
    kind: "Index",
    uri_prefix: uriPrefix,
    allow_upload: false,
    allow_delete: false,
    allow_search: false,
    allow_archive: false,
    dir_exists: true,
    auth: false,
    user: null,
    paths: [],
  };
}

function readBoolPref(storage: StorageLike | null, key: string, fallback: boolean): boolean {
  try {
    const raw = storage?.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

function readNumberPref(storage: StorageLike | null, key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = storage?.getItem(key);
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n)) return Math.max(min, Math.min(max, n));
    }
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

function readJsonPref<T>(storage: StorageLike | null, key: string, fallback: T): T {
  try {
    const raw = storage?.getItem(key);
    if (raw) return JSON.parse(raw) as T;
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

function hasExpandedAncestors(dirHref: string, expanded: ReadonlySet<string>): boolean {
  let cur = normalizeDirPath(dirHref);
  while (cur !== "/") {
    cur = getParentDirHref(cur);
    if (!expanded.has(cur)) return false;
  }
  return true;
}

function readExpandedTreePref(storage: StorageLike | null): { paths: Set<string>; persisted: boolean } {
  if (!storage) return { paths: new Set<string>(), persisted: false };
  try {
    const raw = storage.getItem("dufs_expanded_tree");
    if (raw === null || raw === undefined) return { paths: new Set(["/"]), persisted: false };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { paths: new Set(["/"]), persisted: false };
    const next = new Set<string>();
    for (const item of parsed) {
      if (typeof item === "string") next.add(normalizeDirPath(item));
    }
    return { paths: next, persisted: true };
  } catch {
    return { paths: new Set(["/"]), persisted: false };
  }
}

function defaultTheme(storage: StorageLike | null): ThemeMode {
  try {
    const saved = storage?.getItem("dufs_theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // Ignore
  }
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches) {
    return "light";
  }
  return "dark";
}

function readHistoryIndex(raw: unknown): number | null {
  if (typeof raw !== "object" || raw === null) return null;
  const idx = (raw as { wbHistoryIndex?: unknown }).wbHistoryIndex;
  return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 ? idx : null;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export interface WorkbenchStoreOptions {
  client?: DufsClient;
  storage?: StorageLike | null;
  pushHistory?: (url: string, dirHref: string, historyIndex: number) => void;
  replaceHistory?: (url: string, dirHref: string, historyIndex: number) => void;
  readHistoryState?: () => unknown;
  parsePopState?: (pathname: string, search: string) => string;
  setTitle?: (title: string) => void;
  viewportWidth?: number;
}

export class WorkbenchStore {
  readonly client: DufsClient;
  private readonly storage: StorageLike | null;
  private readonly pushHistoryFn: (url: string, dirHref: string, historyIndex: number) => void;
  private readonly replaceHistoryFn: (url: string, dirHref: string, historyIndex: number) => void;
  private readonly readHistoryStateFn: () => unknown;
  private readonly parsePopStateFn: (pathname: string, search: string) => string;
  private readonly setTitleFn: (title: string) => void;
  private listeners = new Set<() => void>();
  private navAbort: AbortController | null = null;
  private treeRefreshSeq = 0;
  private inFlightTreeFetches = new Map<string, Promise<void>>();
  private hasPersistedExpandedTree: boolean;
  private state: WorkbenchState;

  constructor(options?: WorkbenchStoreOptions) {
    this.client = options?.client ?? new DufsClient();
    this.storage = options?.storage === undefined ? defaultStorage() : options.storage;
    this.pushHistoryFn =
      options?.pushHistory ??
      ((url, dirHref, historyIndex) => {
        if (typeof window !== "undefined" && window.history?.pushState) {
          window.history.pushState({ dirHref, wbHistoryIndex: historyIndex }, "", url);
        }
      });
    this.replaceHistoryFn =
      options?.replaceHistory ??
      (options?.pushHistory
        ? () => {}
        : (url, dirHref, historyIndex) => {
            if (typeof window !== "undefined" && window.history?.replaceState) {
              const prev =
                typeof window.history.state === "object" && window.history.state !== null
                  ? window.history.state
                  : {};
              window.history.replaceState({ ...prev, dirHref, wbHistoryIndex: historyIndex }, "", url);
            }
          });
    this.readHistoryStateFn =
      options?.readHistoryState ??
      (options?.pushHistory
        ? () => null
        : () => (typeof window !== "undefined" ? window.history?.state : null));
    this.parsePopStateFn =
      options?.parsePopState ??
      ((pathname) => browserPathToDirHref(this.client.uriPrefix, pathname));
    this.setTitleFn =
      options?.setTitle ??
      ((title) => {
        if (typeof document !== "undefined") document.title = title;
      });

    const viewportWidth = options?.viewportWidth ?? (typeof window !== "undefined" ? window.innerWidth : 1440);
    const narrow = viewportWidth > 0 && viewportWidth < 960;
    const savedSort = readJsonPref<{ key?: SortKey; asc?: boolean }>(this.storage, "dufs_sort", {});
    const savedView = this.storage?.getItem("dufs_view_mode");
    const savedPins = readJsonPref<string[]>(this.storage, "dufs_pinned_dirs", ["/"]);
    const savedCols = readJsonPref<Partial<DetailsColWidths>>(this.storage, "dufs_details_cols", {});
    const expandedPref = readExpandedTreePref(this.storage);
    this.hasPersistedExpandedTree = expandedPref.persisted;
    const theme = defaultTheme(this.storage);

    this.state = {
      directory: emptyDirectory(this.client.uriPrefix),
      loading: false,
      errorBanner: null,
      viewMode: savedView === "icons" ? "icons" : "details",
      sortKey: savedSort.key === "size" || savedSort.key === "mtime" ? savedSort.key : "name",
      sortAsc: typeof savedSort.asc === "boolean" ? savedSort.asc : true,
      filter: "",
      theme,
      sidebarOpen: readBoolPref(this.storage, "dufs_sidebar_open", !narrow),
      sidebarWidth: readNumberPref(this.storage, "dufs_sidebar_width", 204, 160, 340),
      inspectorOpen: readBoolPref(this.storage, "dufs_inspector_open", !narrow),
      inspectorWidth: readNumberPref(this.storage, "dufs_inspector_width", 320, INSPECTOR_MIN_WIDTH, INSPECTOR_MAX_WIDTH),
      detailsColWidths: clampDetailsColWidths(savedCols),
      pinnedDirs: savedPins.length > 0 ? savedPins.map(normalizeDirPath) : ["/"],
      expandedTreePaths: expandedPref.paths,
      treeChildren: {},
      loadingTreePaths: new Set(),
      selection: { selectedNames: new Set(), focusedName: null, anchorName: null },
      historyIndex: 0,
      historyMaxIndex: 0,
      pendingEntryOpen: null,
      clipboard: null,
      searchQuery: null,
      searchResults: null,
      transferSummary: null,
    };

    this.applyThemeToDom(theme);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): WorkbenchState => this.state;

  private emit(patch: Partial<WorkbenchState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private persist(key: string, value: string): void {
    try {
      this.storage?.setItem(key, value);
    } catch {
      // Ignore storage quota errors
    }
  }

  private persistExpandedTree(expanded: ReadonlySet<string>): void {
    this.hasPersistedExpandedTree = true;
    this.persist("dufs_expanded_tree", JSON.stringify([...expanded]));
  }

  private applyThemeToDom(theme: ThemeMode): void {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.theme = theme;
    }
  }

  private expandedPathsWithDefaultRoot(dirHref: string): Set<string> {
    const expandedTreePaths = new Set(this.state.expandedTreePaths);
    if (dirHref === "/" && !this.hasPersistedExpandedTree) {
      expandedTreePaths.add("/");
    }
    return expandedTreePaths;
  }

  private seedTreeFromDirectory(dir: DirectoryData): Record<string, Entry[]> {
    const subDirs = dir.paths.filter(isDirEntry);
    return {
      ...this.state.treeChildren,
      [dir.href]: subDirs,
    };
  }

  getVisibleEntries(): Entry[] {
    const base = this.state.searchResults ?? this.state.directory.paths;
    return sortAndFilterEntries(base, this.state.sortKey, this.state.sortAsc, this.state.filter);
  }

  getVisibleNames(): string[] {
    return this.getVisibleEntries().map((e) => e.name);
  }

  async hydrateFromBase64(base64Payload: string): Promise<void> {
    const existingIdx = readHistoryIndex(this.readHistoryStateFn());
    const historyIndex = existingIdx ?? 0;
    const boot = parseInitialPayload(base64Payload);
    if (boot.mode === "index") {
      this.client.uriPrefix = boot.directory.uri_prefix;
      if (existingIdx === null) {
        this.replaceHistoryFn(this.client.dirUrl(boot.directory.href), boot.directory.href, historyIndex);
      }
      const treeChildren = this.seedTreeFromDirectory(boot.directory);
      const expandedTreePaths = this.expandedPathsWithDefaultRoot(boot.directory.href);
      this.setTitleFn(`Index of ${boot.directory.href} - dufs-webui`);
      this.emit({
        directory: boot.directory,
        treeChildren,
        expandedTreePaths,
        historyIndex,
        historyMaxIndex: historyIndex,
        pendingEntryOpen: null,
        errorBanner: null,
      });
      this.hydrateMissingExpandedTree();
      return;
    }

    this.client.uriPrefix = boot.payload.uri_prefix;
    if (existingIdx === null) {
      const currentHref =
        typeof window !== "undefined" && window.location?.href
          ? window.location.href
          : this.client.entryUrl(boot.parentHref, boot.targetName, false);
      this.replaceHistoryFn(currentHref, boot.parentHref, historyIndex);
    }
    this.emit({
      historyIndex,
      historyMaxIndex: historyIndex,
      pendingEntryOpen: {
        action: boot.openAction,
        entryHref: boot.entryHref,
        targetName: boot.targetName,
        editable: boot.editable,
      },
    });
    await this.navigateTo(boot.parentHref, {
      pushHistory: false,
      focusName: boot.targetName,
    });
  }

  async navigateTo(
    rawDirHref: string,
    options?: { pushHistory?: boolean; focusName?: string },
  ): Promise<void> {
    const dirHref = normalizeDirPath(rawDirHref);
    this.navAbort?.abort();
    const ac = new AbortController();
    this.navAbort = ac;

    this.emit({ loading: true, errorBanner: null });
    try {
      const dir = await this.client.listDirectory(dirHref, ac.signal);
      if (ac.signal.aborted) return;

      const treeChildren = this.seedTreeFromDirectory(dir);
      const expandedTreePaths = this.expandedPathsWithDefaultRoot(dir.href);
      const visible = sortAndFilterEntries(dir.paths, this.state.sortKey, this.state.sortAsc, "");
      const focusTarget =
        options?.focusName && visible.some((e) => e.name === options.focusName) ? options.focusName : null;

      const selection: SelectionState = focusTarget
        ? { selectedNames: new Set([focusTarget]), focusedName: focusTarget, anchorName: focusTarget }
        : { selectedNames: new Set(), focusedName: null, anchorName: null };

      this.setTitleFn(`Index of ${dir.href} - dufs-webui`);
      const push = options?.pushHistory !== false;
      const nextHistoryIndex = this.state.historyIndex + 1;
      const historyPatch = push
        ? {
            historyIndex: nextHistoryIndex,
            historyMaxIndex: nextHistoryIndex,
          }
        : {};
      if (push) {
        this.pushHistoryFn(this.client.dirUrl(dir.href), dir.href, nextHistoryIndex);
      }

      this.emit({
        directory: dir,
        loading: false,
        filter: "",
        searchQuery: null,
        searchResults: null,
        treeChildren,
        expandedTreePaths,
        selection,
        ...historyPatch,
      });
      this.hydrateMissingExpandedTree();
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      this.emit({
        loading: false,
        errorBanner: formatDufsErrorMessage(err),
      });
    }
  }

  async refresh(options?: { refreshTree?: boolean }): Promise<void> {
    if (options?.refreshTree) {
      this.refreshExpandedTree({ skipDir: this.state.directory.href });
    }
    await this.navigateTo(this.state.directory.href, {
      pushHistory: false,
      focusName: this.state.selection.focusedName ?? undefined,
    });
  }

  async goUp(): Promise<void> {
    if (this.state.directory.href === "/") return;
    await this.navigateTo(getParentDirHref(this.state.directory.href));
  }

  canGoBack(): boolean {
    return this.state.historyIndex > 0;
  }

  canGoForward(): boolean {
    return this.state.historyIndex < this.state.historyMaxIndex;
  }

  pushCurrentHistory(): void {
    const dirHref = this.state.directory.href;
    const historyIndex = this.state.historyIndex;
    this.pushHistoryFn(this.client.dirUrl(dirHref), dirHref, historyIndex);
    if (this.state.historyMaxIndex !== historyIndex) {
      this.emit({ historyMaxIndex: historyIndex });
    }
  }

  async handlePopState(pathname: string, search = "", historyState?: unknown): Promise<void> {
    const nextIdx = readHistoryIndex(historyState);
    if (nextIdx !== null) {
      this.emit({
        historyIndex: nextIdx,
        historyMaxIndex: Math.max(this.state.historyMaxIndex, nextIdx),
      });
    }
    const dirHref = this.parsePopStateFn(pathname, search);
    await this.navigateTo(dirHref, { pushHistory: false });
  }

  async toggleTreeExpand(rawDirHref: string): Promise<void> {
    const dirHref = normalizeDirPath(rawDirHref);
    const expanded = new Set(this.state.expandedTreePaths);
    if (expanded.has(dirHref)) {
      expanded.delete(dirHref);
      this.persistExpandedTree(expanded);
      this.emit({ expandedTreePaths: expanded });
      return;
    }

    expanded.add(dirHref);
    if (this.state.treeChildren[dirHref]) {
      this.persistExpandedTree(expanded);
      this.emit({ expandedTreePaths: expanded });
      this.hydrateMissingExpandedTree();
      return;
    }

    const loading = new Set(this.state.loadingTreePaths);
    loading.add(dirHref);
    this.emit({ expandedTreePaths: expanded, loadingTreePaths: loading });

    try {
      const dir = await this.client.listDirectory(dirHref);
      const nextLoading = new Set(this.state.loadingTreePaths);
      nextLoading.delete(dirHref);
      if (this.state.expandedTreePaths.has(dirHref)) {
        this.persistExpandedTree(this.state.expandedTreePaths);
      }
      this.emit({
        loadingTreePaths: nextLoading,
        treeChildren: {
          ...this.state.treeChildren,
          [dirHref]: dir.paths.filter(isDirEntry),
        },
      });
      this.hydrateMissingExpandedTree();
    } catch (err) {
      const nextLoading = new Set(this.state.loadingTreePaths);
      nextLoading.delete(dirHref);
      this.emit({
        loadingTreePaths: nextLoading,
        errorBanner: formatDufsErrorMessage(err),
      });
    }
  }

  async revealInTree(rawDirHref: string): Promise<void> {
    const dirHref = normalizeDirPath(rawDirHref);
    const ancestors: string[] = [];
    let cur = dirHref;
    while (cur !== "/") {
      cur = getParentDirHref(cur);
      ancestors.unshift(cur);
    }

    const expanded = new Set(this.state.expandedTreePaths);
    let expandedChanged = false;
    for (const ancestor of ancestors) {
      if (!expanded.has(ancestor)) {
        expanded.add(ancestor);
        expandedChanged = true;
      }
    }

    const patch: Partial<WorkbenchState> = {};
    if (!this.state.sidebarOpen) {
      this.persist("dufs_sidebar_open", "true");
      patch.sidebarOpen = true;
    }
    if (expandedChanged) {
      patch.expandedTreePaths = expanded;
    }
    if (Object.keys(patch).length > 0) {
      this.emit(patch);
    }

    const missing = ancestors.filter(
      (ancestor) => !this.state.treeChildren[ancestor] && !this.inFlightTreeFetches.has(ancestor),
    );
    const missingFetch = this.fetchTreeBranches(missing, this.treeRefreshSeq, true);
    const pendingAncestors = ancestors
      .map((ancestor) => this.inFlightTreeFetches.get(ancestor))
      .filter((p): p is Promise<void> => Boolean(p));
    await Promise.all([missingFetch, ...pendingAncestors]);
    if (expandedChanged || ancestors.length > 0) {
      this.persistExpandedTree(this.state.expandedTreePaths);
    }
  }

  getCachedSubdirectories(rawDirHref: string): Entry[] | null {
    const cached = this.state.treeChildren[normalizeDirPath(rawDirHref)];
    return cached ? sortAndFilterEntries(cached, "name", true, "") : null;
  }

  async listSubdirectories(rawDirHref: string, options?: { refresh?: boolean }): Promise<Entry[]> {
    const dirHref = normalizeDirPath(rawDirHref);
    if (!options?.refresh) {
      const cached = this.getCachedSubdirectories(dirHref);
      if (cached) return cached;
    }
    const dir = await this.client.listDirectory(dirHref);
    const subDirs = dir.paths.filter(isDirEntry);
    this.emit({
      treeChildren: {
        ...this.state.treeChildren,
        [dirHref]: subDirs,
      },
    });
    return sortAndFilterEntries(subDirs, "name", true, "");
  }

  togglePin(rawDirHref: string): void {
    const dirHref = normalizeDirPath(rawDirHref);
    const exists = this.state.pinnedDirs.includes(dirHref);
    const next = exists
      ? this.state.pinnedDirs.filter((p) => p !== dirHref)
      : [...this.state.pinnedDirs, dirHref];
    this.persist("dufs_pinned_dirs", JSON.stringify(next));
    this.emit({ pinnedDirs: next });
  }

  setViewMode(viewMode: ViewMode): void {
    this.persist("dufs_view_mode", viewMode);
    this.emit({ viewMode });
  }

  setSort(key: SortKey): void {
    const asc = this.state.sortKey === key ? !this.state.sortAsc : true;
    this.persist("dufs_sort", JSON.stringify({ key, asc }));
    this.emit({ sortKey: key, sortAsc: asc });
  }

  setFilter(filter: string): void {
    const nextVisible = sortAndFilterEntries(
      this.state.searchResults ?? this.state.directory.paths,
      this.state.sortKey,
      this.state.sortAsc,
      filter,
    ).map((e) => e.name);
    this.emit({
      filter,
      selection: reconcileSelection(nextVisible, this.state.selection),
    });
  }

  toggleTheme(): void {
    const next: ThemeMode = this.state.theme === "dark" ? "light" : "dark";
    this.applyThemeToDom(next);
    this.persist("dufs_theme", next);
    this.emit({ theme: next });
  }

  toggleSidebar(): void {
    const next = !this.state.sidebarOpen;
    this.persist("dufs_sidebar_open", String(next));
    this.emit({ sidebarOpen: next });
  }

  setSidebarWidth(width: number): void {
    const clamped = Math.max(160, Math.min(340, Math.round(width)));
    this.persist("dufs_sidebar_width", String(clamped));
    this.emit({ sidebarWidth: clamped });
  }

  toggleInspector(): void {
    const next = !this.state.inspectorOpen;
    this.persist("dufs_inspector_open", String(next));
    this.emit({ inspectorOpen: next });
  }

  setInspectorWidth(width: number): void {
    const clamped = Math.max(INSPECTOR_MIN_WIDTH, Math.min(INSPECTOR_MAX_WIDTH, Math.round(width)));
    this.persist("dufs_inspector_width", String(clamped));
    this.emit({ inspectorWidth: clamped });
  }

  setDetailsColWidths(widths: DetailsColWidths): void {
    const clamped = clampDetailsColWidths(widths);
    this.persist("dufs_details_cols", JSON.stringify(clamped));
    this.emit({ detailsColWidths: clamped });
  }

  resetDetailsColWidths(): void {
    this.setDetailsColWidths(DEFAULT_DETAILS_COL_WIDTHS);
  }

  // Selection actions
  selectSingle(name: string): void {
    this.emit({
      selection: {
        selectedNames: new Set([name]),
        focusedName: name,
        anchorName: name,
      },
    });
  }

  toggleSelect(name: string): void {
    const next = new Set(this.state.selection.selectedNames);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    this.emit({
      selection: {
        selectedNames: next,
        focusedName: name,
        anchorName: name,
      },
    });
  }

  selectRange(targetName: string, additive = false): void {
    const visibleNames = this.getVisibleNames();
    this.emit({
      selection: selectRangeInList(visibleNames, this.state.selection, targetName, additive),
    });
  }

  moveFocus(delta: number, extendShift = false): void {
    const visibleNames = this.getVisibleNames();
    this.emit({
      selection: moveSelectionFocus(visibleNames, this.state.selection, delta, extendShift),
    });
  }

  jumpFocusEdge(toEnd: boolean, extendShift = false): void {
    const visibleNames = this.getVisibleNames();
    if (visibleNames.length === 0) return;
    const targetName = toEnd ? visibleNames[visibleNames.length - 1] : visibleNames[0];
    if (extendShift) {
      this.selectRange(targetName, false);
    } else {
      this.selectSingle(targetName);
    }
  }

  selectAll(): void {
    const visibleNames = this.getVisibleNames();
    const first = visibleNames[0] ?? null;
    this.emit({
      selection: {
        selectedNames: new Set(visibleNames),
        focusedName: first,
        anchorName: first,
      },
    });
  }

  clearSelection(): void {
    this.emit({
      selection: {
        selectedNames: new Set(),
        focusedName: null,
        anchorName: null,
      },
    });
  }

  applyMarquee(hitNames: readonly string[], baseSelection: ReadonlySet<string>): void {
    this.emit({
      selection: applyMarqueeSelection(hitNames, baseSelection),
    });
  }

  // Extension slot helpers for Tickets 03, 04, 05
  setErrorBanner(errorBanner: string | null): void {
    this.emit({ errorBanner });
  }

  setPendingEntryOpen(pendingEntryOpen: PendingEntryOpen | null): void {
    this.emit({ pendingEntryOpen });
  }

  setClipboard(clipboard: ClipboardState | null): void {
    this.emit({ clipboard });
  }

  setSearchState(searchQuery: string | null, searchResults: Entry[] | null): void {
    this.emit({
      searchQuery,
      searchResults,
      selection: { selectedNames: new Set(), focusedName: null, anchorName: null },
    });
  }

  setTransferSummary(transferSummary: { activeCount: number; text: string } | null): void {
    this.emit({ transferSummary });
  }

  private hydrateMissingExpandedTree(): void {
    const targets = [...this.state.expandedTreePaths].filter(
      (dirHref) =>
        !this.state.treeChildren[dirHref] &&
        !this.state.loadingTreePaths.has(dirHref) &&
        hasExpandedAncestors(dirHref, this.state.expandedTreePaths),
    );
    this.fetchTreeBranches(targets, this.treeRefreshSeq, true);
  }

  private fetchTreeBranch(dirHref: string, seq: number, trackLoading: boolean): Promise<void> {
    const run = (async () => {
      const patch: Partial<WorkbenchState> = {};
      try {
        const dir = await this.client.listDirectory(dirHref);
        if (seq === this.treeRefreshSeq && this.state.expandedTreePaths.has(dirHref)) {
          patch.treeChildren = {
            ...this.state.treeChildren,
            [dirHref]: dir.paths.filter(isDirEntry),
          };
        }
      } catch (err) {
        if (
          seq === this.treeRefreshSeq &&
          err instanceof DufsApiError &&
          (err.status === 401 || err.status === 403 || err.status === 404)
        ) {
          const nextExpanded = new Set(this.state.expandedTreePaths);
          if (nextExpanded.delete(dirHref)) {
            this.persistExpandedTree(nextExpanded);
            patch.expandedTreePaths = nextExpanded;
          }
          if (dirHref in this.state.treeChildren) {
            const updatedChildren = { ...this.state.treeChildren };
            delete updatedChildren[dirHref];
            patch.treeChildren = updatedChildren;
          }
        }
      }
      if (trackLoading && this.state.loadingTreePaths.has(dirHref)) {
        const nextLoading = new Set(this.state.loadingTreePaths);
        nextLoading.delete(dirHref);
        patch.loadingTreePaths = nextLoading;
      }
      if (Object.keys(patch).length > 0) this.emit(patch);
    })().finally(() => {
      if (this.inFlightTreeFetches.get(dirHref) === run) {
        this.inFlightTreeFetches.delete(dirHref);
      }
    });
    this.inFlightTreeFetches.set(dirHref, run);
    return run;
  }

  private fetchTreeBranches(targets: readonly string[], seq: number, trackLoading: boolean): Promise<void> {
    if (targets.length === 0) return Promise.resolve();

    if (trackLoading) {
      const loading = new Set(this.state.loadingTreePaths);
      for (const dirHref of targets) loading.add(dirHref);
      this.emit({ loadingTreePaths: loading });
    }

    return Promise.all(targets.map((dirHref) => this.fetchTreeBranch(dirHref, seq, trackLoading))).then(() => undefined);
  }

  refreshExpandedTree(options?: { skipDir?: string }): void {
    const skipDir = options?.skipDir ? normalizeDirPath(options.skipDir) : null;
    const expanded = [...this.state.expandedTreePaths];
    const nextTreeChildren: Record<string, Entry[]> = {};
    for (const dirHref of expanded) {
      if (this.state.treeChildren[dirHref]) {
        nextTreeChildren[dirHref] = this.state.treeChildren[dirHref];
      }
    }
    this.emit({ treeChildren: nextTreeChildren });

    const targets = expanded.filter((dirHref) => dirHref !== skipDir);
    if (targets.length === 0) return;

    const seq = ++this.treeRefreshSeq;
    this.fetchTreeBranches(targets, seq, false);
  }

  updateEntryMetadata(updated: Entry): void {
    const replaceIn = (list: Entry[]): Entry[] =>
      list.map((item) => (item.name === updated.name ? updated : item));
    this.emit({
      directory: {
        ...this.state.directory,
        paths: replaceIn(this.state.directory.paths),
      },
      searchResults: this.state.searchResults ? replaceIn(this.state.searchResults) : null,
    });
  }
}

export function useWorkbenchState(store: WorkbenchStore): WorkbenchState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}
