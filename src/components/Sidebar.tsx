import { ChevronRight, ChevronDown, PanelLeftClose, Search, Plus, Trash2, Check, X, Edit2, Folder, FolderOpen } from "lucide-react";
import { useState, useRef, useEffect, useMemo } from "react";

interface SidebarProps {
  activeFile: string | null;
  setActiveFile: (file: string) => void;
  files: string[];
  onClose: () => void;
  onCreateFile: (fileName: string) => void;
  onDeleteFile: (fileName: string) => void;
  onRenameFile?: (oldName: string, newName: string) => void;
}

interface TreeNode {
  name: string;
  path: string;
  isFolder: boolean;
  children: TreeNode[];
}

function buildFileTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const fullPath of paths) {
    const parts = fullPath.split("/").filter(Boolean);
    if (parts.length === 0) continue;

    let currentLevel = root;
    let accumulatedPath = "";

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      accumulatedPath = accumulatedPath ? `${accumulatedPath}/${part}` : part;
      const isLast = i === parts.length - 1;

      let existing = currentLevel.find(
        (node) => node.name === part && node.isFolder === !isLast
      );

      if (!existing) {
        existing = {
          name: part,
          path: accumulatedPath,
          isFolder: !isLast,
          children: [],
        };
        currentLevel.push(existing);
      }

      currentLevel = existing.children;
    }
  }

  const sortNodes = (nodes: TreeNode[]): TreeNode[] => {
    nodes.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.isFolder) sortNodes(node.children);
    }
    return nodes;
  };

  return sortNodes(root);
}

function getFileIcon(fileName: string): { label: string; colorClass: string } {
  if (fileName.endsWith(".json")) return { label: "{}", colorClass: "text-yellow-400 font-mono" };
  if (fileName.endsWith(".tsx") || fileName.endsWith(".ts"))
    return { label: "TS", colorClass: "text-blue-400 font-bold" };
  if (fileName.endsWith(".jsx") || fileName.endsWith(".js"))
    return { label: "JS", colorClass: "text-yellow-400 font-bold" };
  if (fileName.endsWith(".html")) return { label: "<>", colorClass: "text-orange-400 font-mono" };
  if (fileName.endsWith(".css") || fileName.endsWith(".scss"))
    return { label: "#", colorClass: "text-sky-400 font-bold" };
  if (fileName.endsWith(".md")) return { label: "MD", colorClass: "text-indigo-400 font-bold" };
  if (fileName.endsWith(".kt") || fileName.endsWith(".kts"))
    return { label: "KT", colorClass: "text-purple-400 font-bold" };
  if (fileName.endsWith(".java")) return { label: "JV", colorClass: "text-orange-400 font-bold" };
  if (fileName.endsWith(".xml")) return { label: "XML", colorClass: "text-emerald-400 font-mono" };
  if (fileName.endsWith(".gradle")) return { label: "GR", colorClass: "text-teal-400 font-bold" };
  if (fileName.endsWith(".swift")) return { label: "SW", colorClass: "text-rose-400 font-bold" };
  if (fileName.endsWith(".dart")) return { label: "DT", colorClass: "text-cyan-400 font-bold" };
  return { label: "•", colorClass: "text-neutral-400 font-bold" };
}

export function Sidebar({
  activeFile,
  setActiveFile,
  files,
  onClose,
  onCreateFile,
  onDeleteFile,
  onRenameFile,
}: SidebarProps) {
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({
    src: true,
    "src/components": true,
    public: true,
  });

  const [creatingInFolder, setCreatingInFolder] = useState<string | null>(null);
  const [newFileName, setNewFileName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [renamingFile, setRenamingFile] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (creatingInFolder !== null && inputRef.current) {
      inputRef.current.focus();
    }
  }, [creatingInFolder]);

  useEffect(() => {
    if (isSearchOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isSearchOpen]);

  useEffect(() => {
    if (renamingFile && renameInputRef.current) {
      renameInputRef.current.focus();
      const baseIndex = renameValue.lastIndexOf("/") + 1;
      const lastDotIndex = renameValue.lastIndexOf(".");
      if (lastDotIndex > baseIndex) {
        renameInputRef.current.setSelectionRange(baseIndex, lastDotIndex);
      } else {
        renameInputRef.current.setSelectionRange(baseIndex, renameValue.length);
      }
    }
  }, [renamingFile]);

  // Auto-expand parent folders of active file
  useEffect(() => {
    if (!activeFile || !activeFile.includes("/")) return;
    const parts = activeFile.split("/");
    parts.pop();
    setExpandedFolders((prev) => {
      const next = { ...prev };
      let path = "";
      for (const p of parts) {
        path = path ? `${path}/${p}` : p;
        next[path] = true;
      }
      return next;
    });
  }, [activeFile]);

  const filteredFiles = useMemo(
    () => files.filter((f) => f.toLowerCase().includes(searchQuery.toLowerCase())),
    [files, searchQuery]
  );

  const tree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);

  const startCreatingIn = (folderPath: string) => {
    if (folderPath) {
      setExpandedFolders((prev) => ({ ...prev, [folderPath]: true }));
    }
    setCreatingInFolder(folderPath);
    setNewFileName("");
  };

  const handleCreateSubmit = () => {
    const cleanName = newFileName.trim().replace(/^\/+/, "");
    if (cleanName) {
      const fullPath = creatingInFolder ? `${creatingInFolder}/${cleanName}` : cleanName;
      onCreateFile(fullPath);
    }
    setCreatingInFolder(null);
    setNewFileName("");
  };

  const handleCreateCancel = () => {
    setCreatingInFolder(null);
    setNewFileName("");
  };

  const handleRenameSubmit = () => {
    const clean = renameValue.trim().replace(/^\/+/, "");
    if (clean && renamingFile && clean !== renamingFile) {
      onRenameFile?.(renamingFile, clean);
    }
    setRenamingFile(null);
  };

  const toggleFolder = (path: string) => {
    setExpandedFolders((prev) => ({ ...prev, [path]: !(prev[path] ?? true) }));
  };

  const renderInlineCreateInput = (depth: number) => (
    <div
      className="flex items-center gap-1.5 py-1 pr-2"
      style={{ paddingLeft: `${depth * 12 + 10}px` }}
    >
      <span className="w-4 text-center shrink-0 text-neutral-400 text-[10px]">+</span>
      <input
        ref={inputRef}
        type="text"
        value={newFileName}
        onChange={(e) => setNewFileName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") handleCreateSubmit();
          if (e.key === "Escape") handleCreateCancel();
        }}
        className="flex-1 bg-[#1e1e1e] border border-blue-500/50 text-[12px] text-neutral-200 px-1.5 py-0.5 rounded outline-none min-w-0"
        placeholder="arquivo.ext ou pasta/arquivo.ext"
      />
      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={handleCreateSubmit}
          className="text-emerald-400 hover:text-emerald-300 p-0.5"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={handleCreateCancel}
          className="text-rose-400 hover:text-rose-300 p-0.5"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  const renderNodes = (nodes: TreeNode[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      if (node.isFolder) {
        const isExpanded = searchQuery ? true : expandedFolders[node.path] ?? true;
        return (
          <div key={`folder:${node.path}`}>
            <div
              onClick={() => toggleFolder(node.path)}
              className="flex items-center justify-between py-1 pr-2 rounded group transition-colors cursor-pointer text-neutral-300 hover:bg-[#222]"
              style={{ paddingLeft: `${depth * 12 + 6}px` }}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 opacity-60 shrink-0" />
                )}
                {isExpanded ? (
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
                ) : (
                  <Folder className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
                )}
                <span className="text-[13px] font-medium truncate">{node.name}</span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  startCreatingIn(node.path);
                }}
                className="opacity-0 group-hover:opacity-100 p-0.5 text-neutral-500 hover:text-neutral-200 rounded hover:bg-[#333] transition-all"
                title={`Novo arquivo em ${node.path}`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {isExpanded && (
              <div>
                {renderNodes(node.children, depth + 1)}
                {creatingInFolder === node.path && renderInlineCreateInput(depth + 1)}
              </div>
            )}
          </div>
        );
      }

      const icon = getFileIcon(node.name);
      if (renamingFile === node.path) {
        return (
          <div
            key={`rename:${node.path}`}
            className="flex items-center gap-2 py-1 pr-2 rounded bg-[#2a2a2a]"
            style={{ paddingLeft: `${depth * 12 + 12}px` }}
          >
            <span className={`w-4 text-center shrink-0 ${icon.colorClass} text-[10px]`}>
              {icon.label}
            </span>
            <input
              ref={renameInputRef}
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleRenameSubmit();
                if (e.key === "Escape") setRenamingFile(null);
              }}
              onBlur={handleRenameSubmit}
              className="flex-1 bg-[#1e1e1e] border border-blue-500/50 text-[13px] text-neutral-200 px-1.5 py-0.5 rounded outline-none w-full min-w-0"
            />
          </div>
        );
      }

      const isActive = activeFile === node.path;
      return (
        <div
          key={`file:${node.path}`}
          className={`flex items-center justify-between py-1 pr-2 rounded group transition-colors ${
            isActive
              ? "bg-[#2a2a2a] text-white"
              : "text-neutral-400 hover:bg-[#222] hover:text-neutral-200"
          }`}
          style={{ paddingLeft: `${depth * 12 + 14}px` }}
        >
          <button
            type="button"
            className="flex items-center gap-2 flex-1 text-left text-[13px] overflow-hidden cursor-pointer"
            onClick={() => setActiveFile(node.path)}
          >
            <span className={`w-4 text-center shrink-0 ${icon.colorClass} text-[10px]`}>
              {icon.label}
            </span>
            <span className="truncate">{node.name}</span>
          </button>
          <div className="opacity-0 group-hover:opacity-100 flex items-center shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRenameValue(node.path);
                setRenamingFile(node.path);
              }}
              className="p-1 hover:bg-blue-500/20 hover:text-blue-400 rounded text-neutral-500 transition-all cursor-pointer"
              title="Renomear arquivo"
            >
              <Edit2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteFile(node.path);
              }}
              className="p-1 hover:bg-rose-500/20 hover:text-rose-400 rounded text-neutral-500 transition-all ml-0.5 cursor-pointer"
              title="Deletar arquivo"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      );
    });

  return (
    <aside className="w-full bg-[#141414] border-r border-[#2d2d2d] flex flex-col h-full overflow-x-hidden relative z-20">
      <div className="p-3 border-b border-[#2d2d2d] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold uppercase tracking-wider text-neutral-400 truncate">
            Arquivos
          </span>
          <span className="text-[10px] font-mono bg-[#222] text-neutral-400 px-1.5 py-0.5 rounded">
            {files.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setIsSearchOpen(!isSearchOpen);
              if (isSearchOpen) setSearchQuery("");
            }}
            className={`transition-colors p-1 rounded hover:bg-[#2a2a2a] cursor-pointer ${
              isSearchOpen ? "text-blue-400" : "text-neutral-500 hover:text-neutral-300"
            }`}
            title="Buscar arquivo"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => startCreatingIn("")}
            className="text-neutral-500 hover:text-neutral-300 transition-colors p-1 rounded hover:bg-[#2a2a2a] cursor-pointer"
            title="Novo arquivo na raiz"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="text-neutral-500 hover:text-neutral-300 transition-colors p-1 rounded hover:bg-[#2a2a2a] cursor-pointer"
            aria-label="Fechar Explorer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>
      </div>

      {isSearchOpen && (
        <div className="px-3 pt-2.5 pb-1 shrink-0">
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filtrar arquivos..."
            className="w-full bg-[#1e1e1e] border border-[#333] text-[13px] text-neutral-200 px-2 py-1.5 rounded outline-none focus:border-blue-500/50"
          />
        </div>
      )}

      <div className="p-2 flex-1 overflow-y-auto space-y-0.5">
        {renderNodes(tree, 0)}
        {creatingInFolder === "" && renderInlineCreateInput(0)}
        {filteredFiles.length === 0 && creatingInFolder === null && (
          <div className="px-3 py-3 text-xs text-neutral-600 italic text-center">
            Nenhum arquivo encontrado.
          </div>
        )}
      </div>
    </aside>
  );
}
