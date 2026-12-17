import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Editor from '@monaco-editor/react';
import { Panel, Group as PanelGroup, Separator as PanelResizeHandle } from "react-resizable-panels";
import { HealthRing } from './components/HealthRing';
import { Sidebar } from './components/Sidebar';
import { IntelligencePanel } from './components/IntelligencePanel';
import { ChatPanel, ChatExternalAction, ChatMessage } from './components/ChatPanel';
import { ConsolePanel, ConsoleLog } from './components/ConsolePanel';
import { CommandPalette } from './components/CommandPalette';
import { PanelLeftOpen, PanelRightOpen, X, Search, Code2, DownloadCloud, ExternalLink, CheckCircle, TerminalSquare, Settings2, Maximize2, Minimize2, FolderOpen, Play, Square, Download, RefreshCw, AlertTriangle, Loader2, Package, Smartphone, Monitor, FilePlus2, Layers, Activity, Eye, Map, ChevronDown, ShieldCheck } from 'lucide-react';
import { ExportHub } from './components/ExportHub';
import { BlueprintPanel } from './components/BlueprintPanel';
import { EmptyPreviewCanvas, InitialLayoutSelector } from './components/PreviewWelcomeAndSelector';
import { ImportProjectModal } from './components/ImportProjectModal';
import { AndroidBuilderModal } from './components/AndroidBuilderModal';
import { ProjectsModal } from './components/ProjectsModal';
import { SystemMemoryModal, SystemResourceSnapshotClient, formatBytes, estimateModelRamFallback } from './components/SystemMemoryModal';
import { LayoutPreset, ProjectMap, RoadmapPhase, enforceLayoutDiversity, normalizeLayoutPreset, upsertLayoutTokensInCSS } from './types/blueprint';
import { WorkspaceAnalysis, WorkspaceRuntimeInfo } from './types/workspace';
import { useAI } from './contexts/AIContext';
import {
  AIAuditIssue,
  analyzeProjectStatic,
  AuditTab,
  computeCategoryScore,
  StaticAuditSummary,
} from './utils/staticCodeAnalyzer';
import {
  createSandboxProjectId,
  deleteSavedProject,
  deriveSandboxProjectMeta,
  getCurrentSandboxId,
  isSandboxProjectMeaningful,
  loadSavedProjects,
  SavedSandboxProject,
  setCurrentSandboxId,
  upsertSavedProject,
} from './utils/projectLibrary';

const STORAGE_KEYS = {
  files: 'ais_ws_files_v1',
  openFiles: 'ais_ws_openFiles_v1',
  activeFile: 'ais_ws_activeFile_v1',
  chat: 'ais_ws_chat_v1',
};

const INITIAL_CHAT_MESSAGES: ChatMessage[] = [
  {
    id: "welcome",
    role: "ai",
    content: "Olá! O ambiente está limpo e pronto para criar seu próximo aplicativo.\n\n**Como funciona agora:**\n1. Descreva o que deseja construir (ex: *\"aplicativo de gerenciamento de negócios\"*).\n2. Vou estruturar todas as **fases e etapas** no **Mapa do Projeto** e propor **5 layouts sob medida** no Preview.\n3. Assim que você escolher um layout (ou deixar a IA escolher automaticamente), implemento a **Fase 1 (Base Principal)** para você já navegar e testar."
  }
];

const INITIAL_FILES: Record<string, string> = {
  "README.md": `# Workspace Limpo

Descreva seu projeto no chat à esquerda para iniciar:

1. **Planejamento em Fases**: A IA estrutura todo o roadmap em etapas com checkboxes no **Mapa do Projeto**.
2. **5 Layouts Sob Medida**: Você escolhe entre 5 propostas visuais feitas para o seu aplicativo (ou deixa a IA escolher automaticamente).
3. **Base Principal + Evolução**: A Fase 1 constrói a base navegável e funcional. Depois você implementa as demais fases uma a uma.`,
  "project_map.json": `{
  "projectName": "Novo Projeto",
  "description": "Aguardando descrição do projeto no chat.",
  "createdAt": "2026-07-27T18:00:00Z",
  "updatedAt": "2026-07-27T18:00:00Z",
  "layouts": [],
  "files": [],
  "roadmap": []
}`,
  "index.html": `<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Novo Projeto</title>
    <script src="https://cdn.tailwindcss.com"></script>
  </head>
  <body class="bg-slate-950 text-slate-100 min-h-screen flex items-center justify-center p-6">
    <main class="text-center space-y-2">
      <h1 class="text-xl font-semibold">Canvas Limpo</h1>
      <p class="text-sm text-slate-400">Aguardando a geração da Base Principal.</p>
    </main>
  </body>
</html>`,
  "styles.css": `/* --- Estilos Gerais do Projeto --- */
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  padding: 0;
}`,
  "script.js": `/* --- Comportamento do Projeto --- */
`
};

function parseProjectMap(rawJson?: string): ProjectMap | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson);
    if (parsed && Array.isArray(parsed.layouts) && parsed.layouts.length > 0) {
      parsed.layouts = enforceLayoutDiversity(
        parsed.layouts.slice(0, 5).map((l: any, idx: number) => normalizeLayoutPreset(l, idx))
      );
    }
    return parsed;
  } catch {
    return null;
  }
}

function loadStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getMonacoLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'css';
  if (lower.endsWith('.html')) return 'html';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'typescript';
  if (lower.endsWith('.kt') || lower.endsWith('.kts')) return 'kotlin';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.xml')) return 'xml';
  if (lower.endsWith('.gradle')) return 'groovy';
  if (lower.endsWith('.swift')) return 'swift';
  if (lower.endsWith('.dart')) return 'dart';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml';
  if (lower.endsWith('.sh')) return 'shell';
  return 'javascript';
}

function isBundlerEntryHtml(html: string): boolean {
  return /<script\b[^>]*\bsrc\s*=\s*["']\/(?:src\/|@vite\/|@react-refresh)/i.test(html);
}

function stripStrayMarkdownFences(code: string): string {
  return code
    .replace(/^\s*```[^\r\n]*\r?\n/, "")
    .replace(/\r?\n\s*```\s*$/, "")
    .trim();
}

function buildPreviewHtml(
  files: Record<string, string>,
  includeConsoleInterceptor: boolean,
  entryHtmlFile = 'index.html'
): string {
  const rawHtml =
    files[entryHtmlFile] ||
    files['index.html'] ||
    `<html><body><h1>index.html not found</h1></body></html>`;
  const html = stripStrayMarkdownFences(rawHtml) || `<html><body><h1>index.html not found</h1></body></html>`;
  if (isBundlerEntryHtml(html)) {
    return `<!DOCTYPE html>
<html lang="pt-BR">
  <body style="margin:0;background:#0e1015;color:#e2e8f0;font-family:system-ui,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;">
    <div style="max-width:460px;">
      <h2 style="margin:0 0 8px 0;font-size:16px;">Projeto Vite/React requer servidor de execução</h2>
      <p style="margin:0;color:#94a3b8;font-size:13px;line-height:1.5;">Este <code>index.html</code> importa módulos via bundler (<code>/src/...</code>). Reabra o projeto em <strong>Projetos</strong> ou <strong>Abrir Projeto</strong> e clique em <strong>Rodar</strong> para visualizar ao vivo.</p>
    </div>
  </body>
</html>`;
  }
  let styledHtml = html;

  const headAdditions: string[] = [];
  if (!styledHtml.includes('tailwindcss.com')) {
    headAdditions.push(`<script src="https://cdn.tailwindcss.com"></script>`);
  }
  const cleanCss = files['styles.css'] ? stripStrayMarkdownFences(files['styles.css']) : '';
  if (cleanCss) {
    headAdditions.push(`<style>${cleanCss.replace(/<\/style>/gi, '<\\/style>')}</style>`);
  }

  if (headAdditions.length > 0) {
    const headBlock = headAdditions.join('\n');
    if (/<\/head>/i.test(styledHtml)) {
      styledHtml = styledHtml.replace(/<\/head>/i, `${headBlock}\n</head>`);
    } else if (/<body\b/i.test(styledHtml)) {
      styledHtml = styledHtml.replace(/<body\b/i, `<head>${headBlock}</head>\n<body`);
    } else {
      styledHtml = `<head>${headBlock}</head>\n${styledHtml}`;
    }
  }

  const availableHtmlFiles = Object.keys(files).filter((k) => /\.html?$/i.test(k));
  const safeHtmlFilesJson = JSON.stringify(availableHtmlFiles).replace(/</g, '\\u003c');

  const navigationGuardScript = `
      <script>
        (function() {
          var availableHtmlFiles = ${safeHtmlFilesJson};
          function findHtmlTarget(rawHref) {
            var clean = String(rawHref || '')
              .split('#')[0]
              .split('?')[0]
              .replace(/^\\.\\//, '')
              .replace(/^\\/+/, '');
            if (!clean) return null;
            for (var i = 0; i < availableHtmlFiles.length; i++) {
              if (availableHtmlFiles[i].toLowerCase() === clean.toLowerCase()) {
                return availableHtmlFiles[i];
              }
            }
            if (!/\\.html?$/i.test(clean)) {
              for (var j = 0; j < availableHtmlFiles.length; j++) {
                if (availableHtmlFiles[j].toLowerCase() === (clean + '.html').toLowerCase()) {
                  return availableHtmlFiles[j];
                }
              }
            }
            return null;
          }

          function toHashSlug(rawHref) {
            var s = String(rawHref || '')
              .replace(/^https?:\\/\\/[^/]+/i, '')
              .split('#')[0]
              .replace(/^\\/+/, '')
              .replace(/\\.html?$/i, '');
            if (s.indexOf('?') === 0) s = s.slice(1);
            return s || 'home';
          }

          try {
            var origPush = window.history.pushState.bind(window.history);
            var origReplace = window.history.replaceState.bind(window.history);
            window.history.pushState = function(state, title, url) {
              try {
                if (typeof url === 'string' && !url.startsWith('#')) {
                  window.location.hash = '#' + toHashSlug(url);
                  return;
                }
                return origPush(state, title, url);
              } catch (e) {
                if (typeof url === 'string') window.location.hash = '#' + toHashSlug(url);
              }
            };
            window.history.replaceState = function(state, title, url) {
              try {
                if (typeof url === 'string' && !url.startsWith('#')) {
                  window.location.hash = '#' + toHashSlug(url);
                  return;
                }
                return origReplace(state, title, url);
              } catch (e) {
                if (typeof url === 'string') window.location.hash = '#' + toHashSlug(url);
              }
            };
          } catch (e) {}

          document.addEventListener('click', function(e) {
            if (e.defaultPrevented) return;
            var el = e.target && e.target.closest ? e.target.closest('a[href]') : null;
            if (!el) return;
            var href = (el.getAttribute('href') || '').trim();
            if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) return;

            if (/^https?:\\/\\//i.test(href)) {
              if (el.getAttribute('target') !== '_blank') {
                e.preventDefault();
                window.open(href, '_blank', 'noopener,noreferrer');
              }
              return;
            }

            e.preventDefault();
            var targetHtml = findHtmlTarget(href);
            if (targetHtml && window.parent && window.parent !== window) {
              window.parent.postMessage({ type: 'IDE_NAVIGATE_PAGE', page: targetHtml }, '*');
              return;
            }

            var slug = toHashSlug(href);
            window.location.hash = '#' + slug;
            window.dispatchEvent(new CustomEvent('ide:navigate', { detail: { href: href, slug: slug } }));
          }, false);

          document.addEventListener('submit', function(e) {
            if (e.defaultPrevented) return;
            var form = e.target;
            var action = form && form.getAttribute ? (form.getAttribute('action') || '').trim() : '';
            if (!/^https?:\\/\\//i.test(action) || form.getAttribute('target') !== '_blank') {
              e.preventDefault();
            }
          }, false);
        })();
      </script>
    `;

  const interceptorScript = includeConsoleInterceptor
    ? `
      <script>
        (function() {
          const originalConsole = {
            log: console.log,
            error: console.error,
            warn: console.warn,
            info: console.info
          };
          
          function sendToParent(level, args) {
            const parsedArgs = Array.from(args).map(arg => {
              if (typeof arg === 'object') {
                try { return JSON.stringify(arg, null, 2); } catch (e) { return String(arg); }
              }
              return String(arg);
            });
            window.parent.postMessage({ type: 'IDE_CONSOLE', level, args: parsedArgs }, '*');
          }
          
          console.log = function() { sendToParent('log', arguments); originalConsole.log.apply(console, arguments); };
          console.error = function() { sendToParent('error', arguments); originalConsole.error.apply(console, arguments); };
          console.warn = function() { sendToParent('warn', arguments); originalConsole.warn.apply(console, arguments); };
          console.info = function() { sendToParent('info', arguments); originalConsole.info.apply(console, arguments); };
          
          window.onerror = function(message, source, lineno, colno) {
            window.parent.postMessage({ type: 'IDE_ERROR', message: \`\${message} at \${source}:\${lineno}:\${colno}\` }, '*');
            return false;
          };
        })();
      </script>
    `
    : '';

  const headScripts = `${navigationGuardScript}${interceptorScript}`;
  if (/<head[^>]*>/i.test(styledHtml)) {
    styledHtml = styledHtml.replace(/<head[^>]*>/i, (match) => `${match}${headScripts}`);
  } else {
    styledHtml = headScripts + styledHtml;
  }

  const cleanJs = files['script.js'] ? stripStrayMarkdownFences(files['script.js']) : '';
  if (cleanJs) {
    const safeJs = cleanJs.replace(/<\/script>/gi, '<\\/script>');
    const scriptTag = `<script>\ntry {\n${safeJs}\n} catch (err) { console.error("Erro no script.js:", err); }\n</script>`;
    if (/<\/body>/i.test(styledHtml)) {
      styledHtml = styledHtml.replace(/<\/body>/i, `${scriptTag}\n</body>`);
    } else {
      styledHtml = `${styledHtml}\n${scriptTag}`;
    }
  }
  return styledHtml;
}

export default function App() {
  const [files, setFiles] = useState<Record<string, string>>(() => {
    const stored = loadStoredJson<Record<string, string> | null>(STORAGE_KEYS.files, null);
    if (
      stored &&
      typeof stored === 'object' &&
      Object.keys(stored).length > 0 &&
      !(stored['package.json'] && isBundlerEntryHtml(stored['index.html'] || ''))
    ) {
      return stored;
    }
    return INITIAL_FILES;
  });
  const filesRef = useRef<Record<string, string>>(files);
  filesRef.current = files;

  const [activeFile, setActiveFile] = useState<string | null>(() => {
    const stored = loadStoredJson<string | null>(STORAGE_KEYS.activeFile, "README.md");
    return stored;
  });
  const activeFileRef = useRef<string | null>(activeFile);
  activeFileRef.current = activeFile;

  const [openFiles, setOpenFiles] = useState<string[]>(() => {
    const stored = loadStoredJson<string[] | null>(STORAGE_KEYS.openFiles, null);
    return Array.isArray(stored) && stored.length > 0
      ? stored
      : ["README.md", "project_map.json", "index.html", "script.js"];
  });
  const openFilesRef = useRef<string[]>(openFiles);
  openFilesRef.current = openFiles;

  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isPanelOpen, setIsPanelOpen] = useState<boolean>(false);
  const [activeIntelligenceTab, setActiveIntelligenceTab] = useState<"seguranca" | "escalabilidade" | "sugestoes">("seguranca");
  const [isChatPanelOpen, setIsChatPanelOpen] = useState<boolean>(true);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(() => {
    const stored = loadStoredJson<ChatMessage[] | null>(STORAGE_KEYS.chat, null);
    return Array.isArray(stored) && stored.length > 0 ? stored : INITIAL_CHAT_MESSAGES;
  });
  const chatMessagesRef = useRef<ChatMessage[]>(chatMessages);
  chatMessagesRef.current = chatMessages;
  const [chatInput, setChatInput] = useState("");

  const [activeMainTab, setActiveMainTab] = useState<'preview' | 'code' | 'blueprint'>('preview');
  const [isPlanningProject, setIsPlanningProject] = useState<boolean>(false);
  const [awaitingLayoutPrompt, setAwaitingLayoutPrompt] = useState<string | null>(null);
  const [pendingChatAction, setPendingChatAction] = useState<ChatExternalAction | null>(null);
  const [isChatBusy, setIsChatBusy] = useState<boolean>(false);
  const [isPreviewFullscreen, setIsPreviewFullscreen] = useState<boolean>(false);
  const [activePreviewHtmlFile, setActivePreviewHtmlFile] = useState<string>('index.html');
  const [staticAudit, setStaticAudit] = useState<StaticAuditSummary>(() =>
    analyzeProjectStatic(INITIAL_FILES)
  );
  const [aiAuditResults, setAiAuditResults] = useState<
    Record<AuditTab, AIAuditIssue[] | null>
  >({
    seguranca: null,
    escalabilidade: null,
    sugestoes: null,
  });

  const scores = useMemo(
    () => ({
      security: computeCategoryScore([
        ...staticAudit.security,
        ...(aiAuditResults.seguranca || []),
      ]),
      scalability: computeCategoryScore([
        ...staticAudit.scalability,
        ...(aiAuditResults.escalabilidade || []),
      ]),
      suggestions: computeCategoryScore([
        ...staticAudit.suggestions,
        ...(aiAuditResults.sugestoes || []),
      ]),
    }),
    [staticAudit, aiAuditResults]
  );

  const [hasSyncedWorkspaceStatus, setHasSyncedWorkspaceStatus] = useState<boolean>(false);
  const [workspaceInfo, setWorkspaceInfo] = useState<WorkspaceRuntimeInfo>({
    workspace: null,
    status: 'idle',
    devPort: null,
    devUrl: null,
  });
  const workspaceInfoRef = useRef<WorkspaceRuntimeInfo>(workspaceInfo);
  workspaceInfoRef.current = workspaceInfo;

  useEffect(() => {
    if (!hasSyncedWorkspaceStatus || workspaceInfo.workspace) return;
    try {
      localStorage.setItem(STORAGE_KEYS.files, JSON.stringify(files));
    } catch {
      // Ignore quota errors
    }
  }, [files, hasSyncedWorkspaceStatus, workspaceInfo.workspace]);

  useEffect(() => {
    if (!hasSyncedWorkspaceStatus || workspaceInfo.workspace) return;
    try {
      localStorage.setItem(STORAGE_KEYS.openFiles, JSON.stringify(openFiles));
    } catch {}
  }, [openFiles, hasSyncedWorkspaceStatus, workspaceInfo.workspace]);

  useEffect(() => {
    if (!hasSyncedWorkspaceStatus || workspaceInfo.workspace) return;
    try {
      localStorage.setItem(STORAGE_KEYS.activeFile, JSON.stringify(activeFile));
    } catch {}
  }, [activeFile, hasSyncedWorkspaceStatus, workspaceInfo.workspace]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.chat, JSON.stringify(chatMessages));
    } catch {}
  }, [chatMessages]);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  
  const [logs, setLogs] = useState<ConsoleLog[]>([]);
  const [isConsoleOpen, setIsConsoleOpen] = useState(false);

  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Editor Configs & Header Dropdowns
  const [editorWordWrap, setEditorWordWrap] = useState<'on' | 'off'>('on');
  const [editorMinimap, setEditorMinimap] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [openHeaderMenu, setOpenHeaderMenu] = useState<'projects' | 'quality' | 'export' | null>(null);
  const headerMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setOpenHeaderMenu(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenHeaderMenu(null);
        setIsSettingsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);
  
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState<boolean>(false);
  const [isExportHubOpen, setIsExportHubOpen] = useState<boolean>(false);
  const { reverseEngineerProject, selectedModel, ollamaSettings, ramSaverMode } = useAI();
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [isAndroidModalOpen, setIsAndroidModalOpen] = useState<boolean>(false);
  const [isProjectsModalOpen, setIsProjectsModalOpen] = useState<boolean>(false);
  const [isMemoryModalOpen, setIsMemoryModalOpen] = useState<boolean>(false);
  const [systemRamSnapshot, setSystemRamSnapshot] = useState<SystemResourceSnapshotClient | null>(null);
  const [savedProjects, setSavedProjects] = useState<SavedSandboxProject[]>(() => loadSavedProjects());
  const [currentSandboxId, setCurrentSandboxIdState] = useState<string>(() => {
    const existing = getCurrentSandboxId();
    if (existing) return existing;
    const fresh = createSandboxProjectId();
    setCurrentSandboxId(fresh);
    return fresh;
  });
  const currentSandboxIdRef = useRef<string>(currentSandboxId);
  currentSandboxIdRef.current = currentSandboxId;
  const [previewDeviceMode, setPreviewDeviceMode] = useState<'desktop' | 'mobile'>('desktop');
  const [isGeneratingBlueprint, setIsGeneratingBlueprint] = useState<boolean>(false);
  const [previewIframeNonce, setPreviewIframeNonce] = useState<number>(0);

  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (message: string) => {
    setToastMessage(message);
  };

  useEffect(() => {
    let isMounted = true;

    fetch('/api/workspace/status')
      .then((res) => (res.ok ? res.json() : null))
      .then(async (data) => {
        if (!isMounted) return;
        if (!data) {
          setHasSyncedWorkspaceStatus(true);
          return;
        }
        setWorkspaceInfo({
          workspace: data.workspace || null,
          status: data.status || 'idle',
          devPort: data.devPort || null,
          devUrl: data.devUrl || null,
        });
        if (data.workspace) {
          try {
            const filesRes = await fetch('/api/workspace/files');
            if (filesRes.ok && isMounted) {
              const filesPayload = await filesRes.json();
              const loadedFiles = filesPayload?.files;
              if (loadedFiles && typeof loadedFiles === 'object') {
                setFiles(loadedFiles);
                const allKeys = Object.keys(loadedFiles).sort();
                const priorityCandidates = [
                  'package.json',
                  'README.md',
                  'src/App.tsx',
                  'src/App.jsx',
                  'src/main.tsx',
                  'app/page.tsx',
                  'index.html',
                ];
                const pickedTabs = priorityCandidates.filter((k) => loadedFiles[k] !== undefined).slice(0, 4);
                const initialTabs = pickedTabs.length > 0 ? pickedTabs : allKeys.slice(0, 4);
                setOpenFiles(initialTabs);
                setActiveFile(
                  ['src/App.tsx', 'src/App.jsx', 'app/page.tsx', 'index.html', 'package.json'].find(
                    (k) => loadedFiles[k] !== undefined
                  ) ||
                    initialTabs[0] ||
                    null
                );
              }
            }
          } catch {
            // Ignore file restore failures
          }
        }
        if (Array.isArray(data.recentLogs) && data.recentLogs.length > 0) {
          setLogs((prev) => {
            if (prev.length > 0) return prev;
            return data.recentLogs.map((entry: any, idx: number) => ({
              id: `ws-init-${entry.timestamp}-${idx}`,
              type: entry.level || 'log',
              content: [entry.text || ''],
              timestamp: entry.timestamp || Date.now(),
            }));
          });
        }
        if (isMounted) setHasSyncedWorkspaceStatus(true);
      })
      .catch(() => {
        if (isMounted) setHasSyncedWorkspaceStatus(true);
      });

    const sse = new EventSource('/api/workspace/events');
    sse.onmessage = (event) => {
      if (!isMounted) return;
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === 'status') {
          setWorkspaceInfo({
            workspace: payload.workspace ?? null,
            status: payload.status ?? 'idle',
            devPort: payload.devPort ?? null,
            devUrl: payload.devUrl ?? null,
          });
        } else if (payload.type === 'log') {
          setLogs((prev) => {
            const next = [
              ...prev,
              {
                id: `ws-${payload.timestamp}-${Math.random().toString(36).slice(2, 7)}`,
                type: payload.level || 'log',
                content: [payload.text || ''],
                timestamp: payload.timestamp || Date.now(),
              } as ConsoleLog,
            ];
            return next.length > 400 ? next.slice(next.length - 400) : next;
          });
        }
      } catch {
        // Ignore malformed SSE events
      }
    };

    return () => {
      isMounted = false;
      sse.close();
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (toastMessage) {
      const timer = setTimeout(() => setToastMessage(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [toastMessage]);

  useEffect(() => {
    let active = true;
    const pollResources = () => {
      if (document.visibilityState === 'hidden') return;
      fetch(`/api/system/resources?ollamaUrl=${encodeURIComponent(ollamaSettings.baseUrl || 'http://localhost:11434')}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (active && data?.ok) setSystemRamSnapshot(data);
        })
        .catch(() => {});
    };
    pollResources();
    const interval = setInterval(pollResources, 12000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [ollamaSettings.baseUrl]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === 'IDE_CONSOLE') {
        setLogs(prev => [...prev, {
          id: Date.now().toString() + Math.random().toString(36).substring(2, 9),
          type: event.data.level,
          content: event.data.args,
          timestamp: Date.now()
        }]);
      } else if (event.data?.type === 'IDE_ERROR') {
         setLogs(prev => [...prev, {
          id: Date.now().toString() + Math.random().toString(36).substring(2, 9),
          type: 'error',
          content: [event.data.message],
          timestamp: Date.now()
        }]);
      } else if (event.data?.type === 'IDE_NAVIGATE_PAGE') {
        const targetPage = String(event.data.page || '');
        if (targetPage && filesRef.current[targetPage] !== undefined) {
          setActivePreviewHtmlFile(targetPage);
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Toggle command palette on Cmd+P or Ctrl+P
      if ((e.metaKey || e.ctrlKey) && e.key === 'p') {
        e.preventDefault();
        setIsCommandPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleDownloadCode = () => {
    const blob = new Blob([JSON.stringify(files, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'projeto.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("Projeto exportado com sucesso (projeto.json).");
  };

  const syncSubsetToDisk = useCallback((subset: Record<string, string>) => {
    if (!workspaceInfoRef.current.workspace || Object.keys(subset).length === 0) return;
    fetch('/api/workspace/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: subset }),
    }).catch(() => {});
  }, []);

  const handleUpdateFilesFromChildren = useCallback(
    (updater: React.SetStateAction<Record<string, string>>) => {
      setFiles((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        if (workspaceInfoRef.current.workspace) {
          const changed: Record<string, string> = {};
          for (const [key, val] of Object.entries(next)) {
            if (prev[key] !== val) {
              changed[key] = val;
            }
          }
          if (Object.keys(changed).length > 0) {
            syncSubsetToDisk(changed);
          }
        }
        return next;
      });
    },
    [syncSubsetToDisk]
  );

  const handleExternalPreview = () => {
    if (workspaceInfo.status === 'running' && (workspaceInfo.devPort || workspaceInfo.devUrl)) {
      const proxyUrl = `${window.location.origin}/__ws_preview/`;
      const link = document.createElement('a');
      link.href = proxyUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast(`Preview aberto em nova aba (porta ${workspaceInfo.devPort || ''})`);
      return;
    }

    const html = buildPreviewHtml(files, false, activePreviewHtmlFile);
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showToast("Preview aberto em uma nova aba!");
  };

  useEffect(() => {
    if (workspaceInfo.workspace) return;
    if (!isSandboxProjectMeaningful(files, chatMessages)) return;

    const timer = setTimeout(() => {
      const { name, description } = deriveSandboxProjectMeta(files);
      const nextList = upsertSavedProject({
        id: currentSandboxId,
        name,
        description,
        updatedAt: Date.now(),
        files,
        openFiles,
        activeFile,
        chatMessages,
      });
      setSavedProjects(nextList);
    }, 600);

    return () => clearTimeout(timer);
  }, [files, openFiles, activeFile, chatMessages, workspaceInfo.workspace, currentSandboxId]);

  const handleStartNewProject = useCallback((saveCurrent = true) => {
    let savedPrevious = false;
    if (
      saveCurrent &&
      !workspaceInfoRef.current.workspace &&
      isSandboxProjectMeaningful(filesRef.current, chatMessagesRef.current)
    ) {
      const { name, description } = deriveSandboxProjectMeta(filesRef.current);
      const nextList = upsertSavedProject({
        id: currentSandboxIdRef.current,
        name,
        description,
        updatedAt: Date.now(),
        files: filesRef.current,
        openFiles: openFilesRef.current,
        activeFile: activeFileRef.current,
        chatMessages: chatMessagesRef.current,
      });
      setSavedProjects(nextList);
      savedPrevious = true;
    }

    fetch('/api/workspace/close', { method: 'POST' }).catch(() => {});
    const newId = createSandboxProjectId();
    setCurrentSandboxIdState(newId);
    setCurrentSandboxId(newId);

    setWorkspaceInfo({ workspace: null, status: 'idle', devPort: null, devUrl: null });
    setFiles(INITIAL_FILES);
    setOpenFiles(["README.md", "project_map.json", "index.html", "script.js"]);
    setActiveFile("README.md");
    setChatMessages(INITIAL_CHAT_MESSAGES);
    setChatInput("");
    setLogs([]);
    setAwaitingLayoutPrompt(null);
    setIsPlanningProject(false);
    setPendingChatAction(null);
    setIsPreviewFullscreen(false);
    setActivePreviewHtmlFile('index.html');
    setAiAuditResults({ seguranca: null, escalabilidade: null, sugestoes: null });
    setActiveMainTab('preview');
    Object.values(STORAGE_KEYS).forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {}
    });
    showToast(
      savedPrevious
        ? "Novo projeto iniciado! O anterior foi salvo em Meus Projetos."
        : "Novo projeto iniciado! Workspace limpo."
    );
  }, []);

  const handleDeleteCurrentProject = useCallback(async () => {
    const ws = workspaceInfoRef.current.workspace;
    if (ws?.mode === 'managed') {
      await fetch('/api/workspace/delete-managed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: ws.workspaceId }),
      }).catch(() => {});
    } else if (ws?.mode === 'local-path') {
      await fetch('/api/workspace/close', { method: 'POST' }).catch(() => {});
    } else {
      setSavedProjects(deleteSavedProject(currentSandboxIdRef.current));
    }

    handleStartNewProject(false);
    showToast(
      ws?.mode === 'local-path'
        ? "Pasta desconectada e workspace limpo."
        : "Projeto excluído e workspace limpo."
    );
  }, [handleStartNewProject]);

  const handleOpenSandboxProject = useCallback((project: SavedSandboxProject) => {
    if (
      !workspaceInfoRef.current.workspace &&
      currentSandboxIdRef.current !== project.id &&
      isSandboxProjectMeaningful(filesRef.current, chatMessagesRef.current)
    ) {
      const { name, description } = deriveSandboxProjectMeta(filesRef.current);
      const nextList = upsertSavedProject({
        id: currentSandboxIdRef.current,
        name,
        description,
        updatedAt: Date.now(),
        files: filesRef.current,
        openFiles: openFilesRef.current,
        activeFile: activeFileRef.current,
        chatMessages: chatMessagesRef.current,
      });
      setSavedProjects(nextList);
    }

    if (workspaceInfoRef.current.workspace) {
      fetch('/api/workspace/close', { method: 'POST' }).catch(() => {});
    }

    setWorkspaceInfo({ workspace: null, status: 'idle', devPort: null, devUrl: null });
    setCurrentSandboxIdState(project.id);
    setCurrentSandboxId(project.id);
    setFiles(project.files);

    const fileKeys = Object.keys(project.files);
    const nextOpen = project.openFiles.filter((k) => project.files[k] !== undefined);
    setOpenFiles(nextOpen.length > 0 ? nextOpen : fileKeys.slice(0, 4));
    setActiveFile(
      project.activeFile && project.files[project.activeFile] !== undefined
        ? project.activeFile
        : fileKeys[0] || null
    );
    setChatMessages(
      Array.isArray(project.chatMessages) && project.chatMessages.length > 0
        ? project.chatMessages
        : INITIAL_CHAT_MESSAGES
    );
    setChatInput("");
    setLogs([]);
    setAwaitingLayoutPrompt(null);
    setIsPlanningProject(false);
    setPendingChatAction(null);
    setActivePreviewHtmlFile('index.html');
    setAiAuditResults({ seguranca: null, escalabilidade: null, sugestoes: null });
    setActiveMainTab('preview');
    showToast(`Projeto "${project.name}" carregado!`);
  }, []);

  const handleDeleteSandboxProject = useCallback(
    (id: string) => {
      setSavedProjects(deleteSavedProject(id));
      if (!workspaceInfoRef.current.workspace && id === currentSandboxIdRef.current) {
        handleStartNewProject(false);
      }
      showToast("Projeto excluído.");
    },
    [handleStartNewProject]
  );

  const handleDeleteManagedWorkspace = useCallback(
    (_workspaceId: string, wasActive: boolean) => {
      if (wasActive) {
        handleStartNewProject(false);
      }
    },
    [handleStartNewProject]
  );

  const handleWorkspaceLoaded = useCallback((analysis: WorkspaceAnalysis, loadedFiles: Record<string, string>) => {
    setWorkspaceInfo({
      workspace: analysis,
      status: 'idle',
      devPort: null,
      devUrl: null,
    });
    setFiles(loadedFiles);
    setAwaitingLayoutPrompt(null);
    setPendingChatAction(null);
    setAiAuditResults({ seguranca: null, escalabilidade: null, sugestoes: null });

    const allKeys = Object.keys(loadedFiles).sort();
    const priorityCandidates = [
      'package.json',
      'README.md',
      'src/App.tsx',
      'src/App.jsx',
      'src/main.tsx',
      'src/index.tsx',
      'app/page.tsx',
      'index.html',
    ];
    const pickedTabs = priorityCandidates.filter((k) => loadedFiles[k] !== undefined).slice(0, 4);
    const initialTabs = pickedTabs.length > 0 ? pickedTabs : allKeys.slice(0, 4);
    const primaryEntry =
      ['src/App.tsx', 'src/App.jsx', 'app/page.tsx', 'index.html', 'package.json'].find(
        (k) => loadedFiles[k] !== undefined
      ) ||
      initialTabs[0] ||
      null;

    setOpenFiles(initialTabs);
    setActiveFile(primaryEntry);

    const missingText =
      analysis.hasPackageJson && analysis.missingCount > 0
        ? `Detectei **${analysis.missingCount} dependência(s) faltando** no \`node_modules\`. Clique em **"Instalar Dependências"** na janela aberta ou no topo para preparar o ambiente.`
        : analysis.hasPackageJson
        ? `Todas as **${analysis.dependencies.length} dependências** parecem instaladas. Você já pode clicar em **"Iniciar Projeto"** para rodar o servidor ao vivo.`
        : `Projeto sem \`package.json\` — pronto para edição direta no Code e Preview.`;

    setChatMessages((prev) => [
      ...prev,
      {
        id: `ws-opened-${Date.now()}`,
        role: 'ai',
        content: `📂 **Projeto aberto:** \`${analysis.projectName}\` (${analysis.totalFilesCount} arquivos, stack: **${analysis.framework}**).\n\n${missingText}\n\nTodas as edições feitas no editor ou por mim no chat serão sincronizadas automaticamente com os arquivos do projeto.`,
      },
    ]);
  }, []);

  const handleWorkspaceUpdated = useCallback((partial: Partial<WorkspaceRuntimeInfo>) => {
    setWorkspaceInfo((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleAndroidPrepared = useCallback(
    (analysis: WorkspaceAnalysis, updatedFiles: Record<string, string>) => {
      setWorkspaceInfo((prev) => ({
        ...prev,
        workspace: analysis,
        status: 'idle',
      }));
      setFiles(updatedFiles);
      setOpenFiles((prev) => {
        const validPrev = prev.filter((f) => updatedFiles[f] !== undefined);
        if (updatedFiles['capacitor.config.json'] && !validPrev.includes('capacitor.config.json')) {
          return ['capacitor.config.json', ...validPrev].slice(0, 5);
        }
        return validPrev.length > 0 ? validPrev : Object.keys(updatedFiles).slice(0, 4);
      });
      setActiveFile((prevActive) => {
        if (prevActive && updatedFiles[prevActive] !== undefined) return prevActive;
        if (updatedFiles['capacitor.config.json'] !== undefined) return 'capacitor.config.json';
        return Object.keys(updatedFiles)[0] || null;
      });
    },
    []
  );

  const handleQuickInstall = useCallback(async () => {
    setIsConsoleOpen(true);
    showToast("Instalando dependências do projeto...");
    try {
      const res = await fetch('/api/workspace/install', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Falha ao instalar dependências.');
      setWorkspaceInfo((prev) => ({ ...prev, workspace: data.analysis, status: 'idle' }));
      showToast("Dependências instaladas com sucesso!");
    } catch (err: any) {
      showToast(err?.message || "Erro ao instalar dependências.");
    }
  }, []);

  const handleQuickStart = useCallback(async () => {
    setIsConsoleOpen(true);
    showToast("Iniciando servidor do projeto...");
    try {
      const res = await fetch('/api/workspace/start', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Falha ao iniciar servidor.');
      setWorkspaceInfo({
        workspace: data.workspace,
        status: 'running',
        devPort: data.port,
        devUrl: data.url,
      });
      setActiveMainTab('preview');
      setPreviewIframeNonce((n) => n + 1);
      showToast(`Projeto rodando na porta ${data.port}! Preview carregado.`);
    } catch (err: any) {
      showToast(err?.message || "Erro ao iniciar servidor.");
    }
  }, []);

  const handleQuickStop = useCallback(async () => {
    try {
      await fetch('/api/workspace/stop', { method: 'POST' });
      setWorkspaceInfo((prev) => ({ ...prev, status: 'idle', devPort: null, devUrl: null }));
      showToast("Servidor do projeto parado.");
    } catch {
      // Ignore
    }
  }, []);

  const handleCreateFile = (fileName: string) => {
    if (files[fileName]) {
      showToast("Arquivo já existe!");
      return;
    }
    setFiles(prev => ({ ...prev, [fileName]: "" }));
    setOpenFiles(prev => [...prev, fileName]);
    setActiveFile(fileName);
    syncSubsetToDisk({ [fileName]: "" });
  };

  const handleDeleteFile = (fileName: string) => {
    const newFiles = { ...files };
    delete newFiles[fileName];
    setFiles(newFiles);
    
    setOpenFiles(prev => {
      const newOpenFiles = prev.filter(f => f !== fileName);
      if (activeFile === fileName) {
        setActiveFile(newOpenFiles.length > 0 ? newOpenFiles[0] : null);
      }
      return newOpenFiles;
    });

    if (workspaceInfoRef.current.workspace) {
      fetch('/api/workspace/delete-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: fileName }),
      }).catch(() => {});
    }
  };

  const handleRenameFile = (oldName: string, newName: string) => {
    if (files[newName]) {
      showToast("Já existe um arquivo com esse nome.");
      return;
    }
    
    setFiles(prev => {
      const newFiles = { ...prev };
      newFiles[newName] = newFiles[oldName];
      delete newFiles[oldName];
      return newFiles;
    });

    setOpenFiles(prev => prev.map(f => f === oldName ? newName : f));

    if (activeFile === oldName) {
      setActiveFile(newName);
    }

    if (workspaceInfoRef.current.workspace) {
      fetch('/api/workspace/rename-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPath: oldName, newPath: newName }),
      }).catch(() => {});
    }
  };

  const handleFileSelect = (fileName: string) => {
    if (!openFiles.includes(fileName)) {
      setOpenFiles(prev => [...prev, fileName]);
    }
    setActiveFile(fileName);
  };

  const handleCloseFileTab = (fileName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setOpenFiles(prev => {
      const newOpenFiles = prev.filter(f => f !== fileName);
      if (activeFile === fileName) {
        setActiveFile(newOpenFiles.length > 0 ? newOpenFiles[newOpenFiles.length - 1] : null);
      }
      return newOpenFiles;
    });
  };

  const currentCode = activeFile && files[activeFile] !== undefined ? files[activeFile] : "";

  const handleEditorChange = (value: string | undefined) => {
    if (value !== undefined && activeFile) {
      const targetFile = activeFile;
      setFiles(prev => ({ ...prev, [targetFile]: value }));
      if (workspaceInfoRef.current.workspace) {
        if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
        syncTimerRef.current = setTimeout(() => {
          syncSubsetToDisk({ [targetFile]: value });
        }, 350);
      }
    }
  };

  const openIntelligenceTab = (tab: "seguranca" | "escalabilidade" | "sugestoes") => {
    setIsPanelOpen(true);
    setActiveIntelligenceTab(tab);
  };

  const handleUpdateFile = (fileName: string, newCode: string) => {
    setFiles(prev => ({ ...prev, [fileName]: newCode }));
    syncSubsetToDisk({ [fileName]: newCode });
  };

  const executeCommand = (commandId: string) => {
    switch (commandId) {
      case 'cmd-new-project':
        handleStartNewProject(true);
        break;
      case 'cmd-projects':
        setIsProjectsModalOpen(true);
        break;
      case 'cmd-delete-project':
        setIsProjectsModalOpen(true);
        break;
      case 'cmd-open-project':
        setIsImportModalOpen(true);
        break;
      case 'cmd-android-builder':
        setIsAndroidModalOpen(true);
        break;
      case 'cmd-console':
        setIsConsoleOpen(prev => !prev);
        break;
      case 'cmd-security':
        openIntelligenceTab('seguranca');
        break;
      case 'cmd-scalability':
        openIntelligenceTab('escalabilidade');
        break;
      case 'cmd-suggestions':
        openIntelligenceTab('sugestoes');
        break;
      case 'cmd-settings':
        setIsSettingsOpen(prev => !prev);
        break;
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setStaticAudit(analyzeProjectStatic(files));
    }, 450);
    return () => clearTimeout(timer);
  }, [files]);

  const handleAiResultsChange = useCallback(
    (tab: AuditTab, issues: AIAuditIssue[] | null) => {
      setAiAuditResults((prev) => ({ ...prev, [tab]: issues }));
    },
    []
  );

  const currentProjectMap = parseProjectMap(files["project_map.json"]);
  const isInitialEmptyPreview =
    !workspaceInfo.workspace &&
    !awaitingLayoutPrompt &&
    (!currentProjectMap || currentProjectMap.roadmap.length === 0) &&
    files["index.html"] === INITIAL_FILES["index.html"];

  const awaitingPromptRef = useRef<string | null>(null);
  awaitingPromptRef.current = awaitingLayoutPrompt;

  const handleLayoutsProposed = useCallback((_map: ProjectMap, originalPrompt: string) => {
    setAwaitingLayoutPrompt(originalPrompt);
    setActiveMainTab('preview');
  }, []);

  const handleSelectInitialLayout = useCallback((layout: LayoutPreset) => {
    const prompt = awaitingPromptRef.current;
    if (!prompt) return;
    awaitingPromptRef.current = null;
    setAwaitingLayoutPrompt(null);

    const latestFiles = filesRef.current;
    const latestMap = parseProjectMap(latestFiles["project_map.json"]);
    const nextFiles: Record<string, string> = {
      ...latestFiles,
      "styles.css": upsertLayoutTokensInCSS(latestFiles["styles.css"] || "", layout),
    };
    if (latestMap) {
      latestMap.selectedLayoutId = layout.id;
      latestMap.updatedAt = new Date().toISOString();
      nextFiles["project_map.json"] = JSON.stringify(latestMap, null, 2);
    }

    setFiles(nextFiles);
    setPendingChatAction({ type: "build-base", prompt, layout });
    setActiveMainTab('preview');
    showToast(`Layout "${layout.name}" selecionado! Construindo Fase 1 (Base Principal)...`);
  }, []);

  const handleExecutePhase = useCallback((phase: RoadmapPhase) => {
    setPendingChatAction({ type: "execute-phase", phase });
    setActiveMainTab('preview');
    showToast(`Iniciando implementação da ${phase.title.split(':')[0]}...`);
  }, []);

  const handleAdaptLayoutWithAI = useCallback((layout: LayoutPreset) => {
    setPendingChatAction({ type: "adapt-layout", layout });
    setActiveMainTab('preview');
    showToast(`Reestruturando interface para "${layout.name}"...`);
  }, []);

  const handleGenerateReverseBlueprint = useCallback(async () => {
    const ws = workspaceInfoRef.current.workspace;
    const latestFiles = filesRef.current;
    setIsGeneratingBlueprint(true);
    try {
      const map = await reverseEngineerProject({
        projectName: ws?.projectName || "Projeto Importado",
        framework: ws?.framework || "unknown",
        packageManager: ws?.packageManager || "npm",
        files: latestFiles,
      });
      const serialized = JSON.stringify(map, null, 2);
      handleUpdateFilesFromChildren((prev) => ({
        ...prev,
        "project_map.json": serialized,
      }));
      showToast(`Mapa do Projeto gerado para "${map.projectName}"!`);
    } catch (err: any) {
      showToast(err?.message || "Não foi possível gerar o Mapa do Projeto.");
    } finally {
      setIsGeneratingBlueprint(false);
    }
  }, [reverseEngineerProject, handleUpdateFilesFromChildren]);

  const chatNode = (
    <ChatPanel
      onClose={() => setIsChatPanelOpen(false)}
      onShowToast={showToast}
      files={files}
      onUpdateFiles={handleUpdateFilesFromChildren}
      messages={chatMessages}
      setMessages={setChatMessages}
      inputValue={chatInput}
      setInputValue={setChatInput}
      onPlanningStateChange={setIsPlanningProject}
      onLayoutsProposed={handleLayoutsProposed}
      pendingAction={pendingChatAction}
      onConsumePendingAction={() => setPendingChatAction(null)}
      onGeneratingChange={setIsChatBusy}
      onNewProject={() => handleStartNewProject(true)}
      onDeleteCurrentProject={handleDeleteCurrentProject}
      activeFile={activeFile}
      workspaceMeta={workspaceInfo.workspace}
      onOpenMemoryMonitor={() => setIsMemoryModalOpen(true)}
    />
  );

  const collapsedChatRail = (
    <div className="w-11 bg-[#14151a] border-r border-[#272a34] flex flex-col items-center py-2.5 flex-shrink-0 z-10">
      <button
        onClick={() => setIsChatPanelOpen(true)}
        className="text-neutral-400 hover:text-white transition-colors bg-[#20222b] hover:bg-[#2a2d3a] p-1.5 rounded-lg border border-[#2d303d] cursor-pointer"
        aria-label="Abrir Painel do Chat"
        title="Abrir Painel do Chat"
      >
        <PanelRightOpen className="w-4 h-4 transform rotate-180" />
      </button>
    </div>
  );

  const avgQualityScore = Math.round((scores.security + scores.scalability + scores.suggestions) / 3);

  const workspaceNode = (
      <div className={isPreviewFullscreen ? "fixed inset-0 z-[80] flex flex-col overflow-hidden bg-[#0e0f13]" : "flex flex-1 h-full flex-col overflow-hidden relative bg-[#0e0f13]"}>
        <CommandPalette 
          isOpen={isCommandPaletteOpen}
          onClose={() => setIsCommandPaletteOpen(false)}
          files={Object.keys(files)}
          onSelectFile={handleFileSelect}
          onExecuteCommand={executeCommand}
        />
        <ExportHub 
          isOpen={isExportHubOpen}
          onClose={() => setIsExportHubOpen(false)}
          files={files}
          onShowToast={showToast}
        />
        <ImportProjectModal
          isOpen={isImportModalOpen}
          onClose={() => setIsImportModalOpen(false)}
          workspaceInfo={workspaceInfo}
          onWorkspaceLoaded={handleWorkspaceLoaded}
          onWorkspaceUpdated={handleWorkspaceUpdated}
          onWorkspaceDisconnected={() => handleStartNewProject(false)}
          onOpenCodeTab={() => setActiveMainTab('code')}
          onOpenPreviewTab={() => setActiveMainTab('preview')}
          onOpenConsole={() => setIsConsoleOpen(true)}
          onShowToast={showToast}
        />
        <ProjectsModal
          isOpen={isProjectsModalOpen}
          onClose={() => setIsProjectsModalOpen(false)}
          savedProjects={savedProjects}
          currentSandboxId={currentSandboxId}
          workspaceInfo={workspaceInfo}
          onStartNewProject={() => handleStartNewProject(true)}
          onDeleteCurrentAndReset={handleDeleteCurrentProject}
          onOpenSandboxProject={handleOpenSandboxProject}
          onDeleteSandboxProject={handleDeleteSandboxProject}
          onOpenManagedWorkspace={handleWorkspaceLoaded}
          onDeleteManagedWorkspace={handleDeleteManagedWorkspace}
          onOpenImportModal={() => setIsImportModalOpen(true)}
          onShowToast={showToast}
        />
        <AndroidBuilderModal
          isOpen={isAndroidModalOpen}
          onClose={() => setIsAndroidModalOpen(false)}
          files={files}
          projectNameHint={
            workspaceInfo.workspace?.projectName ||
            currentProjectMap?.projectName ||
            'Meu App'
          }
          workspaceInfo={workspaceInfo}
          onWorkspacePrepared={handleAndroidPrepared}
          onOpenConsole={() => setIsConsoleOpen(true)}
          onOpenPreviewMobile={() => {
            setPreviewDeviceMode('mobile');
            setActiveMainTab('preview');
          }}
          onShowToast={showToast}
        />
        <SystemMemoryModal
          isOpen={isMemoryModalOpen}
          onClose={() => setIsMemoryModalOpen(false)}
          onShowToast={showToast}
        />
        {/* Clean 48px Top Header — 3 balanced zones, zero overflow */}
        <div ref={headerMenuRef} className="h-12 border-b border-[#272a34] flex items-center px-3.5 bg-[#14151a] justify-between z-30 shrink-0 gap-3">
          {/* Left Zone: Main View Switcher + Active Project Status */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-0.5 bg-[#1c1e26] rounded-lg p-0.5 border border-[#2a2d3a] shrink-0">
              <button
                type="button"
                onClick={() => setActiveMainTab('preview')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeMainTab === 'preview'
                    ? 'bg-[#2a2d3a] text-white shadow-sm'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                <Eye className="w-3.5 h-3.5 text-sky-400" />
                <span>Preview</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveMainTab('code')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeMainTab === 'code'
                    ? 'bg-[#2a2d3a] text-white shadow-sm'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                <Code2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>Código</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveMainTab('blueprint')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeMainTab === 'blueprint'
                    ? 'bg-[#2a2d3a] text-white shadow-sm'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                <Map className="w-3.5 h-3.5 text-blue-400" />
                <span>Mapa do Projeto</span>
              </button>
            </div>

            {workspaceInfo.workspace ? (
              <div className="hidden lg:flex items-center gap-1.5 bg-[#1b1d25] border border-[#2c303d] rounded-lg px-2.5 py-1 text-xs min-w-0">
                <button
                  type="button"
                  onClick={() => setIsImportModalOpen(true)}
                  className="flex items-center gap-1.5 text-neutral-200 hover:text-blue-400 transition-colors cursor-pointer min-w-0"
                  title="Gerenciar projeto aberto e dependências"
                >
                  <Package className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span className="font-medium max-w-[115px] truncate">{workspaceInfo.workspace.projectName}</span>
                </button>
                {workspaceInfo.workspace.hasPackageJson && workspaceInfo.workspace.missingCount > 0 && (
                  <button
                    type="button"
                    disabled={workspaceInfo.status === 'installing'}
                    onClick={handleQuickInstall}
                    className="ml-1 px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
                    title="Instalar dependências faltando"
                  >
                    <Download className="w-3 h-3" />
                    <span>{workspaceInfo.workspace.missingCount}</span>
                  </button>
                )}
                {workspaceInfo.workspace.recommendedDevScript && (
                  workspaceInfo.status === 'running' ? (
                    <button
                      type="button"
                      onClick={handleQuickStop}
                      className="ml-1 px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
                      title="Parar servidor do projeto"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      <span>:{workspaceInfo.devPort}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={workspaceInfo.status === 'installing'}
                      onClick={handleQuickStart}
                      className="ml-1 px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
                      title="Iniciar servidor do projeto"
                    >
                      {workspaceInfo.status === 'installing' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Play className="w-2.5 h-2.5 fill-current" />
                      )}
                      <span>Rodar</span>
                    </button>
                  )
                )}
              </div>
            ) : !isInitialEmptyPreview && currentProjectMap?.projectName ? (
              <span className="hidden xl:inline-block text-xs text-neutral-400 truncate max-w-[140px] pl-1 border-l border-[#2a2d3a]">
                {currentProjectMap.projectName}
              </span>
            ) : null}
          </div>

          {/* Right Zone: Clean Grouped Actions */}
          <div className="flex items-center gap-2 text-neutral-300 text-xs shrink-0">
            {/* 1. Projetos Menu (Novo + Meus Projetos + Abrir do PC) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenHeaderMenu(prev => (prev === 'projects' ? null : 'projects'))}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  openHeaderMenu === 'projects'
                    ? 'bg-[#252836] border-blue-500/50 text-white'
                    : 'bg-[#1c1e26] hover:bg-[#242733] border-[#2c303d] text-neutral-200'
                }`}
                title="Criar, alternar ou abrir projetos"
              >
                <Layers className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden sm:inline">Projetos</span>
                {savedProjects.length > 0 && (
                  <span className="text-[10px] font-mono px-1.5 rounded bg-[#2a2f3d] text-neutral-300">
                    {savedProjects.length}
                  </span>
                )}
                <ChevronDown className="w-3 h-3 text-neutral-400" />
              </button>

              {openHeaderMenu === 'projects' && (
                <div className="absolute right-0 top-10 w-56 bg-[#181920] border border-[#2f3342] rounded-xl shadow-2xl p-1.5 z-50 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenHeaderMenu(null);
                      handleStartNewProject(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs text-neutral-200 hover:bg-[#242733] transition-colors cursor-pointer"
                  >
                    <FilePlus2 className="w-4 h-4 text-sky-400 shrink-0" />
                    <div>
                      <div className="font-medium">Novo Projeto</div>
                      <div className="text-[10px] text-neutral-500">Salva o atual automaticamente</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenHeaderMenu(null);
                      setIsProjectsModalOpen(true);
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left text-xs text-neutral-200 hover:bg-[#242733] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Layers className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="font-medium">Meus Projetos</span>
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#252834] text-neutral-400">
                      {savedProjects.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenHeaderMenu(null);
                      setIsImportModalOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs text-neutral-200 hover:bg-[#242733] transition-colors cursor-pointer"
                  >
                    <FolderOpen className="w-4 h-4 text-blue-400 shrink-0" />
                    <div>
                      <div className="font-medium">Abrir Projeto do PC</div>
                      <div className="text-[10px] text-neutral-500">Pasta local ou arquivo .zip</div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* 2. Qualidade Compacta (substitui os 3 HealthRings grandes no cabeçalho) */}
            {!isInitialEmptyPreview && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenHeaderMenu(prev => (prev === 'quality' ? null : 'quality'))}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    openHeaderMenu === 'quality'
                      ? 'bg-[#252836] border-emerald-500/50 text-white'
                      : 'bg-[#1c1e26] hover:bg-[#242733] border-[#2c303d] text-neutral-200'
                  }`}
                  title="Segurança, Escalabilidade e Sugestões de IA"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="hidden md:inline">Qualidade</span>
                  <span className="font-mono text-[11px] text-emerald-400">{avgQualityScore}</span>
                  <ChevronDown className="w-3 h-3 text-neutral-400" />
                </button>

                {openHeaderMenu === 'quality' && (
                  <div className="absolute right-0 top-10 w-72 bg-[#181920] border border-[#2f3342] rounded-xl shadow-2xl p-3 z-50 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-neutral-400 uppercase tracking-wider">
                        Auditoria do Código
                      </span>
                      <span className="text-[10px] text-emerald-400 flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        Tempo Real
                      </span>
                    </div>
                    <div className="flex items-center justify-around py-1">
                      <HealthRing
                        score={scores.security}
                        label="Segurança"
                        onClick={() => {
                          setOpenHeaderMenu(null);
                          openIntelligenceTab('seguranca');
                        }}
                      />
                      <HealthRing
                        score={scores.scalability}
                        label="Escala"
                        onClick={() => {
                          setOpenHeaderMenu(null);
                          openIntelligenceTab('escalabilidade');
                        }}
                      />
                      <HealthRing
                        score={scores.suggestions}
                        label="Sugestões"
                        onClick={() => {
                          setOpenHeaderMenu(null);
                          openIntelligenceTab('sugestoes');
                        }}
                      />
                    </div>
                    <div className="text-[10px] text-neutral-400 bg-[#121319] border border-[#242733] rounded-lg px-2.5 py-1.5 flex items-center justify-between">
                      <span>
                        Monitor local: {staticAudit.security.length + staticAudit.scalability.length + staticAudit.suggestions.length} alerta(s)
                      </span>
                      <span className="text-neutral-500">
                        IA: {Object.values(aiAuditResults).filter((v) => v !== null).length}/3 guias
                      </span>
                    </div>
                    <p className="text-[10px] text-neutral-500 text-center">
                      Clique em qualquer indicador para abrir o painel detalhado.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* 3. Monitor de RAM */}
            {(() => {
              const isOllama = selectedModel.provider === 'ollama';
              const modelName = ollamaSettings.modelName || 'llama3';
              const matched = systemRamSnapshot?.ollamaModels.find((m) => m.name === modelName);
              const needed = isOllama
                ? matched
                  ? ramSaverMode
                    ? matched.estimatedRamSaverBytes
                    : matched.estimatedRamBytes
                  : estimateModelRamFallback(modelName, ramSaverMode)
                : 0;
              const freeRam = systemRamSnapshot?.freeRamBytes || 0;
              const isLoaded = Boolean(
                systemRamSnapshot?.loadedOllamaModels.some((m) => m.name === modelName)
              );
              const lowRam = Boolean(systemRamSnapshot) && isOllama && !isLoaded && freeRam < needed * 0.9;
              const tightRam = !lowRam && Boolean(systemRamSnapshot) && isOllama && !isLoaded && freeRam < needed * 1.1;

              return (
                <button
                  type="button"
                  onClick={() => setIsMemoryModalOpen(true)}
                  title={
                    systemRamSnapshot
                      ? `RAM livre: ${formatBytes(freeRam)} de ${formatBytes(systemRamSnapshot.totalRamBytes)}${isOllama ? ` • ${modelName} precisa ~${formatBytes(needed)}` : ''}. Clique para gerenciar memória.`
                      : 'Monitor de Memória RAM e Ollama'
                  }
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    lowRam
                      ? 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/40 text-rose-200'
                      : tightRam
                      ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-200'
                      : 'bg-[#1c1e26] hover:bg-[#242733] border-[#2c303d] text-neutral-200'
                  }`}
                >
                  <Activity
                    className={`w-3.5 h-3.5 ${
                      lowRam ? 'text-rose-400 animate-pulse' : tightRam ? 'text-amber-400' : 'text-cyan-400'
                    }`}
                  />
                  <span className="hidden lg:inline font-mono text-[11px]">
                    {systemRamSnapshot ? `RAM ${formatBytes(freeRam)}` : 'Memória'}
                  </span>
                </button>
              );
            })()}

            {/* 4. Menu Exportar (Código/ZIP + App Android) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenHeaderMenu(prev => (prev === 'export' ? null : 'export'))}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  openHeaderMenu === 'export'
                    ? 'bg-[#252836] border-blue-500/50 text-white'
                    : workspaceInfo.workspace?.hasAndroidDir
                    ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 text-emerald-200'
                    : 'bg-[#1c1e26] hover:bg-[#242733] border-[#2c303d] text-neutral-200'
                }`}
                title="Exportar projeto ou gerar App Android"
              >
                <DownloadCloud className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden sm:inline">Exportar</span>
                <ChevronDown className="w-3 h-3 text-neutral-400" />
              </button>

              {openHeaderMenu === 'export' && (
                <div className="absolute right-0 top-10 w-56 bg-[#181920] border border-[#2f3342] rounded-xl shadow-2xl p-1.5 z-50 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenHeaderMenu(null);
                      setIsExportHubOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs text-neutral-200 hover:bg-[#242733] transition-colors cursor-pointer"
                  >
                    <DownloadCloud className="w-4 h-4 text-sky-400 shrink-0" />
                    <div>
                      <div className="font-medium">Baixar ZIP / Código</div>
                      <div className="text-[10px] text-neutral-500">Exportação web pronta para deploy</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenHeaderMenu(null);
                      setIsAndroidModalOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs text-neutral-200 hover:bg-[#242733] transition-colors cursor-pointer"
                  >
                    <Smartphone className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div>
                      <div className="font-medium">App Android (Capacitor)</div>
                      <div className="text-[10px] text-neutral-500">
                        {workspaceInfo.workspace?.hasAndroidDir ? 'Projeto Android configurado' : 'Converter para projeto nativo'}
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* 5. Utilitários rápidos: Console + Busca (Ctrl+P) */}
            <div className="flex items-center gap-1 pl-1.5 border-l border-[#272a34]">
              <button
                type="button"
                title="Abrir Console"
                onClick={() => setIsConsoleOpen(!isConsoleOpen)}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer flex items-center gap-1 ${
                  isConsoleOpen
                    ? 'bg-blue-500/15 text-blue-400'
                    : 'text-neutral-400 hover:text-neutral-200 hover:bg-[#222530]'
                }`}
              >
                <TerminalSquare className="w-4 h-4" />
                {logs.length > 0 && (
                  <span className="text-[10px] font-mono bg-[#252834] px-1 rounded text-neutral-300">
                    {logs.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                title="Pesquisar arquivos e comandos (Ctrl+P)"
                onClick={() => setIsCommandPaletteOpen(true)}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-200 hover:bg-[#222530] cursor-pointer transition-colors"
              >
                <Search className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Global Toast Notification Component */}
        {toastMessage && (
          <div className="absolute top-[56px] right-4 bg-[#1d2029] border border-[#2f3342] text-neutral-200 text-xs font-medium py-2 px-3.5 rounded-lg shadow-xl z-50 flex items-center gap-2 animate-in fade-in slide-in-from-top-2">
            <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}

        <div className="flex-1 flex overflow-hidden relative">
        {activeMainTab === 'blueprint' ? (
          <BlueprintPanel 
            files={files} 
            onUpdateFiles={handleUpdateFilesFromChildren} 
            onSelectFile={(f) => { handleFileSelect(f); setActiveMainTab('code'); }} 
            onShowToast={showToast}
            isGenerating={isChatBusy}
            onExecutePhase={handleExecutePhase}
            onAdaptLayoutWithAI={handleAdaptLayoutWithAI}
            workspaceMeta={workspaceInfo.workspace}
            onGenerateReverseBlueprint={handleGenerateReverseBlueprint}
            isGeneratingBlueprint={isGeneratingBlueprint}
          />
        ) : activeMainTab === 'preview' ? (
           <div className="flex-1 min-w-0 flex overflow-hidden relative bg-[#0b0c10]">
             {workspaceInfo.workspace && workspaceInfo.workspace.framework !== 'static-html' ? (
               workspaceInfo.status === 'running' && (workspaceInfo.devPort || workspaceInfo.devUrl) ? (
                  <div className="flex-1 flex flex-col w-full h-full">
                    <div className="h-9 bg-[#14151b] border-b border-[#272a36] px-3 flex items-center justify-between text-xs shrink-0">
                      <div className="flex items-center gap-2 text-neutral-300 font-mono">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                        <span>Preview Ao Vivo (porta {workspaceInfo.devPort})</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex items-center bg-[#1c1f29] border border-[#2a2e3c] rounded-lg p-0.5">
                          <button
                            type="button"
                            onClick={() => setPreviewDeviceMode('desktop')}
                            className={`px-2 py-0.5 rounded-md flex items-center gap-1 text-[11px] cursor-pointer transition-colors ${
                              previewDeviceMode === 'desktop'
                                ? 'bg-[#2c3142] text-white'
                                : 'text-neutral-400 hover:text-neutral-200'
                            }`}
                            title="Visualização Desktop"
                          >
                            <Monitor className="w-3 h-3" />
                            <span className="hidden md:inline">Desktop</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewDeviceMode('mobile')}
                            className={`px-2 py-0.5 rounded-md flex items-center gap-1 text-[11px] cursor-pointer transition-colors ${
                              previewDeviceMode === 'mobile'
                                ? 'bg-emerald-600/30 text-emerald-200'
                                : 'text-neutral-400 hover:text-neutral-200'
                            }`}
                            title="Simulador Mobile (390×844)"
                          >
                            <Smartphone className="w-3 h-3" />
                            <span className="hidden md:inline">Mobile</span>
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPreviewIframeNonce((n) => n + 1)}
                          className="px-2 py-1 rounded bg-[#222530] hover:bg-[#2c303e] text-neutral-300 flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Recarregar</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleExternalPreview}
                          className="px-2 py-1 rounded bg-[#222530] hover:bg-[#2c303e] text-neutral-300 flex items-center gap-1 cursor-pointer"
                          title="Abrir preview em nova aba"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span className="hidden md:inline">Nova Aba</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsPreviewFullscreen(prev => !prev)}
                          className={`px-2 py-1 rounded flex items-center gap-1 cursor-pointer ${
                            isPreviewFullscreen
                              ? 'bg-blue-500/20 text-blue-300'
                              : 'bg-[#222530] hover:bg-[#2c303e] text-neutral-300'
                          }`}
                          title={isPreviewFullscreen ? 'Sair da Tela Cheia' : 'Expandir Tela Cheia'}
                        >
                          {isPreviewFullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={handleQuickStop}
                          className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 flex items-center gap-1 cursor-pointer"
                        >
                          <Square className="w-2.5 h-2.5 fill-current" />
                          <span>Parar</span>
                        </button>
                      </div>
                    </div>
                    {previewDeviceMode === 'mobile' ? (
                      <div className="flex-1 overflow-auto flex items-center justify-center p-4 bg-[#0b0d12]">
                        <div className="w-[390px] h-[800px] max-h-full rounded-[36px] border-[10px] border-[#1f222c] bg-black shadow-2xl overflow-hidden flex flex-col shrink-0">
                          <div className="h-6 bg-black text-[10px] text-neutral-300 px-5 flex items-center justify-between shrink-0 select-none">
                            <span className="font-semibold">9:41</span>
                            <div className="w-16 h-3 rounded-full bg-[#181a20]" />
                            <span>5G 100%</span>
                          </div>
                          <iframe
                            key={`mob-${workspaceInfo.devPort}-${previewIframeNonce}`}
                            title="Workspace Mobile Preview"
                            className="w-full flex-1 border-none bg-white"
                            src="/__ws_preview/"
                          />
                          <div className="h-4 bg-black flex items-center justify-center shrink-0">
                            <div className="w-24 h-1 rounded-full bg-neutral-700" />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <iframe
                        key={`desk-${workspaceInfo.devPort}-${previewIframeNonce}`}
                        title="Workspace Live Preview"
                        className="w-full flex-1 border-none bg-white"
                        src="/__ws_preview/"
                      />
                    )}
                  </div>
               ) : (
                 <div className="flex-1 flex items-center justify-center p-6">
                   <div className="max-w-lg w-full bg-[#151720] border border-[#2c303d] rounded-2xl p-6 space-y-5">
                     <div className="flex items-start justify-between gap-3">
                       <div>
                         <span className="text-[10px] uppercase tracking-wider font-mono px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30">
                           {workspaceInfo.workspace.framework} • {workspaceInfo.workspace.packageManager}
                         </span>
                         <h2 className="text-lg font-bold text-neutral-100 mt-2">
                           {workspaceInfo.workspace.projectName}
                         </h2>
                         <p className="text-xs text-neutral-400 mt-0.5">
                           {workspaceInfo.workspace.totalFilesCount} arquivos carregados • {workspaceInfo.workspace.dependencies.length} dependências detectadas
                         </p>
                       </div>
                     </div>

                     {workspaceInfo.workspace.hasPackageJson && workspaceInfo.workspace.missingCount > 0 && (
                       <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2">
                         <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                         <span>
                           Existem <strong>{workspaceInfo.workspace.missingCount}</strong> dependência(s) ainda não instaladas em <code className="text-amber-100">node_modules</code>.
                         </span>
                       </div>
                     )}

                     <div className="flex flex-wrap gap-2">
                       {workspaceInfo.workspace.hasPackageJson && (
                         <button
                           type="button"
                           disabled={workspaceInfo.status === 'installing'}
                           onClick={handleQuickInstall}
                           className="flex-1 min-w-[170px] py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                         >
                           {workspaceInfo.status === 'installing' ? (
                             <Loader2 className="w-4 h-4 animate-spin" />
                           ) : (
                             <Download className="w-4 h-4" />
                           )}
                           <span>
                             {workspaceInfo.status === 'installing'
                               ? 'Instalando...'
                               : workspaceInfo.workspace.missingCount > 0
                               ? `Instalar (${workspaceInfo.workspace.missingCount})`
                               : 'Instalar Dependências'}
                           </span>
                         </button>
                       )}

                       {workspaceInfo.workspace.recommendedDevScript && (
                         <button
                           type="button"
                           disabled={workspaceInfo.status === 'installing'}
                           onClick={handleQuickStart}
                           className="flex-1 min-w-[170px] py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                         >
                           <Play className="w-3.5 h-3.5 fill-current" />
                           <span>Iniciar ({workspaceInfo.workspace.recommendedDevScript})</span>
                         </button>
                       )}
                     </div>

                     <div className="flex items-center justify-between pt-2 border-t border-[#252834] text-xs">
                       <button
                         type="button"
                         onClick={() => setIsImportModalOpen(true)}
                         className="text-blue-400 hover:text-blue-300 cursor-pointer"
                       >
                         Ver todas as dependências
                       </button>
                       <button
                         type="button"
                         onClick={() => setActiveMainTab('code')}
                         className="text-neutral-300 hover:text-white cursor-pointer"
                       >
                         Abrir Editor de Código →
                       </button>
                     </div>
                   </div>
                 </div>
               )
             ) : awaitingLayoutPrompt && currentProjectMap && currentProjectMap.layouts.length > 0 ? (
               <InitialLayoutSelector
                 projectMap={currentProjectMap}
                 onSelectLayout={handleSelectInitialLayout}
               />
             ) : isInitialEmptyPreview ? (
               <EmptyPreviewCanvas
                 isPlanning={isPlanningProject}
                 onOpenProject={() => setIsImportModalOpen(true)}
               />
             ) : (
               <div className="flex-1 flex flex-col w-full h-full overflow-hidden">
                 <div className="h-9 bg-[#14151a] border-b border-[#272a34] px-3.5 flex items-center justify-between text-xs shrink-0">
                   <div className="flex items-center gap-2 text-[11px] text-neutral-400">
                     <span>
                       {previewDeviceMode === 'mobile'
                         ? 'Simulação Mobile (390×844)'
                         : 'Visualização Desktop ao vivo'}
                     </span>
                     {activePreviewHtmlFile !== 'index.html' && (
                       <button
                         type="button"
                         onClick={() => setActivePreviewHtmlFile('index.html')}
                         className="px-2 py-0.5 rounded bg-[#222533] hover:bg-[#2c3144] text-blue-300 text-[10px] font-mono cursor-pointer"
                         title="Voltar para index.html"
                       >
                         {activePreviewHtmlFile} • Início
                       </button>
                     )}
                   </div>
                   <div className="flex items-center gap-1.5">
                     <div className="flex items-center bg-[#1c1f29] border border-[#2a2e3c] rounded-lg p-0.5">
                       <button
                         type="button"
                         onClick={() => setPreviewDeviceMode('desktop')}
                         className={`px-2 py-0.5 rounded-md flex items-center gap-1 text-[11px] cursor-pointer transition-colors ${
                           previewDeviceMode === 'desktop'
                             ? 'bg-[#2c3142] text-white'
                             : 'text-neutral-400 hover:text-neutral-200'
                         }`}
                       >
                         <Monitor className="w-3 h-3" />
                         <span>Desktop</span>
                       </button>
                       <button
                         type="button"
                         onClick={() => setPreviewDeviceMode('mobile')}
                         className={`px-2 py-0.5 rounded-md flex items-center gap-1 text-[11px] cursor-pointer transition-colors ${
                           previewDeviceMode === 'mobile'
                             ? 'bg-emerald-600/30 text-emerald-200'
                             : 'text-neutral-400 hover:text-neutral-200'
                         }`}
                       >
                         <Smartphone className="w-3 h-3" />
                         <span>Mobile</span>
                       </button>
                     </div>
                     <button
                       type="button"
                       onClick={() => setPreviewIframeNonce((n) => n + 1)}
                       className="px-2 py-1 rounded-md bg-[#1f222d] hover:bg-[#2a2e3c] text-neutral-300 flex items-center gap-1 cursor-pointer transition-colors"
                       title="Recarregar Preview"
                     >
                       <RefreshCw className="w-3 h-3" />
                       <span className="hidden md:inline">Recarregar</span>
                     </button>
                     <button
                       type="button"
                       onClick={handleExternalPreview}
                       className="px-2 py-1 rounded-md bg-[#1f222d] hover:bg-[#2a2e3c] text-neutral-300 flex items-center gap-1 cursor-pointer transition-colors"
                       title="Abrir em Nova Aba"
                     >
                       <ExternalLink className="w-3 h-3" />
                       <span className="hidden md:inline">Nova Aba</span>
                     </button>
                     <button
                       type="button"
                       onClick={() => setIsPreviewFullscreen(prev => !prev)}
                       className={`p-1.5 rounded-md flex items-center cursor-pointer transition-colors ${
                         isPreviewFullscreen
                           ? 'bg-blue-500/20 text-blue-300'
                           : 'bg-[#1f222d] hover:bg-[#2a2e3c] text-neutral-300'
                       }`}
                       title={isPreviewFullscreen ? 'Sair da Tela Cheia' : 'Expandir Tela Cheia'}
                     >
                       {isPreviewFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                     </button>
                   </div>
                 </div>
                 {previewDeviceMode === 'mobile' ? (
                   <div className="flex-1 overflow-auto flex items-center justify-center p-4 bg-[#0b0d12]">
                     <div className="w-[390px] h-[800px] max-h-full rounded-[36px] border-[10px] border-[#1f222c] bg-black shadow-2xl overflow-hidden flex flex-col shrink-0">
                       <div className="h-6 bg-black text-[10px] text-neutral-300 px-5 flex items-center justify-between shrink-0 select-none">
                         <span className="font-semibold">9:41</span>
                         <div className="w-16 h-3 rounded-full bg-[#181a20]" />
                         <span>5G 100%</span>
                       </div>
                       <iframe
                         key={`mob-static-${activePreviewHtmlFile}-${previewIframeNonce}`}
                         data-ide-preview="true"
                         title="Mobile Live Preview"
                         className="w-full flex-1 border-none bg-white"
                         sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                         srcDoc={buildPreviewHtml(files, true, activePreviewHtmlFile)}
                       />
                       <div className="h-4 bg-black flex items-center justify-center shrink-0">
                         <div className="w-24 h-1 rounded-full bg-neutral-700" />
                       </div>
                     </div>
                   </div>
                 ) : (
                   <iframe
                     key={`desk-static-${activePreviewHtmlFile}-${previewIframeNonce}`}
                     data-ide-preview="true"
                     title="Live Preview"
                     className="w-full flex-1 border-none bg-white"
                     sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                     srcDoc={buildPreviewHtml(files, true, activePreviewHtmlFile)}
                   />
                 )}
               </div>
             )}
             
           </div>
        ) : (
           <div className="flex flex-1 min-w-0 flex-col overflow-hidden bg-[#0e0e0e] relative">
             {isMobile && isSidebarOpen && (
               <div className="absolute inset-0 z-50 flex">
                 <div className="w-[85%] max-w-[300px] h-full shadow-2xl flex flex-col bg-[#141414]">
                   <Sidebar 
                     activeFile={activeFile} 
                     setActiveFile={(f) => { handleFileSelect(f); setIsSidebarOpen(false); }} 
                     files={Object.keys(files)} 
                     onClose={() => setIsSidebarOpen(false)}
                     onCreateFile={handleCreateFile}
                     onDeleteFile={handleDeleteFile}
                     onRenameFile={handleRenameFile}
                   />
                 </div>
                 <div className="flex-1 bg-black/50 backdrop-blur-sm" onClick={() => setIsSidebarOpen(false)} />
               </div>
             )}

             <PanelGroup orientation="horizontal" className="flex flex-1 overflow-hidden relative border-[#2d2d2d]">
               {!isMobile && isSidebarOpen ? (
                 <Panel id="code-sidebar" defaultSize="22%" minSize="15%" maxSize="38%">
                   <Sidebar 
                     activeFile={activeFile} 
                     setActiveFile={handleFileSelect} 
                     files={Object.keys(files)} 
                     onClose={() => setIsSidebarOpen(false)}
                     onCreateFile={handleCreateFile}
                     onDeleteFile={handleDeleteFile}
                     onRenameFile={handleRenameFile}
                   />
                 </Panel>
               ) : !isMobile && !isSidebarOpen ? (
                 <div className="w-12 bg-[#141414] border-r border-[#2d2d2d] flex flex-col items-center py-3 flex-shrink-0 overflow-hidden z-10">
                   <button onClick={() => setIsSidebarOpen(true)} className="text-neutral-500 hover:text-neutral-300 transition-colors bg-[#2a2a2a] p-1.5 rounded" aria-label="Abrir Explorer">
                     <PanelLeftOpen className="w-4 h-4" />
                   </button>
                 </div>
               ) : null}

               {!isMobile && isSidebarOpen && <PanelResizeHandle className="w-1 bg-[#272a34] hover:bg-blue-500 transition-colors cursor-col-resize z-20" />}
               
               <Panel id="code-editor" minSize="45%">
                 <main className="h-full border-r border-[#2d2d2d] bg-[#1e1e1e] flex flex-col min-w-0">
                 {openFiles.length > 0 ? (
                   <>
                     <div className="h-9 bg-[#14151a] border-b border-[#272a34] flex items-center justify-between px-2 flex-shrink-0 gap-2">
                        <div className="flex items-center overflow-x-auto flex-nowrap hide-scrollbar min-w-0">
                          {isMobile && !isSidebarOpen && (
                            <button onClick={() => setIsSidebarOpen(true)} className="p-1.5 mr-2 text-neutral-400 hover:text-neutral-200 transition-colors bg-[#2a2a2a] hover:bg-[#333] rounded shrink-0">
                              <PanelLeftOpen className="w-4 h-4" />
                            </button>
                          )}
                          {openFiles.map(file => (
                            <div
                              key={file}
                              onClick={() => handleFileSelect(file)}
                              className={`flex items-center gap-2 px-3 py-1.5 border border-[#272a34] border-b-transparent mt-1 rounded-t-lg text-sm min-w-min justify-between group cursor-pointer transition-colors ${
                                activeFile === file ? 'bg-[#1e1e1e] text-neutral-200' : 'bg-[#14151a] text-neutral-500 hover:text-neutral-300 hover:bg-[#1a1c24]'
                              }`}
                            >
                              <div className="flex items-center gap-2 whitespace-nowrap text-[13px]">
                                {file.endsWith('.json') && <span className="text-yellow-400 font-mono text-xs">{"{}"}</span>}
                                {(file.endsWith('.tsx') || file.endsWith('.ts')) && <span className="text-blue-400 font-bold text-xs">{"≡"}</span>}
                                {file.endsWith('.js') && <span className="text-yellow-400 font-bold text-xs">JS</span>}
                                {file.endsWith('.html') && <span className="text-orange-400 font-mono text-xs">{"<>"}</span>}
                                {file.endsWith('.css') && <span className="text-sky-400 font-bold text-xs">{"#"}</span>}
                                {(file.endsWith('.kt') || file.endsWith('.kts')) && <span className="text-purple-400 font-bold text-xs">KT</span>}
                                {file.endsWith('.java') && <span className="text-orange-400 font-bold text-xs">JV</span>}
                                {file.endsWith('.xml') && <span className="text-emerald-400 font-mono text-xs">XML</span>}
                                {file.endsWith('.gradle') && <span className="text-teal-400 font-bold text-xs">GR</span>}
                                {file}
                              </div>
                              <button
                                onClick={(e) => handleCloseFileTab(file, e)}
                                className={`rounded transition-colors ml-2 ${activeFile === file ? 'text-neutral-400 hover:text-neutral-200 opacity-100' : 'text-neutral-500 opacity-0 group-hover:opacity-100 hover:text-neutral-300'}`}
                                aria-label="Fechar Arquivo"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>

                        <div className="relative shrink-0">
                          <button
                            type="button"
                            title="Preferências do Editor"
                            onClick={() => setIsSettingsOpen(!isSettingsOpen)}
                            className={`p-1.5 rounded-md transition-colors cursor-pointer flex items-center gap-1 text-xs ${
                              isSettingsOpen ? 'bg-blue-500/15 text-blue-400' : 'text-neutral-400 hover:text-neutral-200 hover:bg-[#222530]'
                            }`}
                          >
                            <Settings2 className="w-3.5 h-3.5" />
                            <span className="hidden lg:inline text-[11px]">Editor</span>
                          </button>
                          {isSettingsOpen && (
                            <div className="absolute top-8 right-0 bg-[#181920] border border-[#2f3342] shadow-2xl rounded-xl p-3 w-48 z-50 flex flex-col gap-3">
                              <h3 className="text-[11px] font-semibold text-neutral-400 uppercase tracking-wider">Editor</h3>
                              <label className="flex items-center justify-between cursor-pointer">
                                <span className="text-xs text-neutral-200">Minimap</span>
                                <input type="checkbox" checked={editorMinimap} onChange={(e) => setEditorMinimap(e.target.checked)} className="accent-blue-500" />
                              </label>
                              <label className="flex items-center justify-between cursor-pointer">
                                <span className="text-xs text-neutral-200">Word Wrap</span>
                                <input type="checkbox" checked={editorWordWrap === 'on'} onChange={(e) => setEditorWordWrap(e.target.checked ? 'on' : 'off')} className="accent-blue-500" />
                              </label>
                            </div>
                          )}
                        </div>
                     </div>
                     {activeFile && (
                       <div className="flex-1">
                         <Editor
                           height="100%"
                           language={getMonacoLanguage(activeFile)}
                           defaultLanguage={getMonacoLanguage(activeFile)}
                           theme="vs-dark"
                           value={currentCode}
                           onChange={handleEditorChange}
                           path={activeFile} // Enables Monaco multi-file proper support
                           options={{
                             minimap: { enabled: editorMinimap },
                             fontSize: 14,
                             fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                             lineHeight: 24,
                             padding: { top: 16 },
                             scrollBeyondLastLine: false,
                             wordWrap: editorWordWrap
                           }}
                         />
                       </div>
                     )}
                   </>
                 ) : (
                   <div className="flex-1 flex items-center justify-center text-neutral-600 flex-col gap-4 bg-[#141414]">
                     <Code2 className="w-16 h-16 opacity-20" />
                     <p className="font-medium text-[13px]">Selecione um arquivo no Explorer para editar</p>
                   </div>
                 )}
               </main>
             </Panel>
           </PanelGroup>
         </div>
        )}

          {isConsoleOpen && (
            <ConsolePanel 
              logs={logs} 
              onClear={() => setLogs([])}
              onClose={() => setIsConsoleOpen(false)}
            />
          )}

          {isPanelOpen && (
            <IntelligencePanel 
              activeTab={activeIntelligenceTab}
              onSelectTab={(tab) => setActiveIntelligenceTab(tab)}
              files={files}
              currentFileName={activeFile}
              staticAudit={staticAudit}
              aiResults={aiAuditResults}
              onAiResultsChange={handleAiResultsChange}
              onUpdateFile={handleUpdateFile}
              onJumpToFile={(file) => {
                handleFileSelect(file);
                setActiveMainTab('code');
              }}
              onClose={() => setIsPanelOpen(false)}
              onShowToast={showToast}
            />
          )}
        </div>
      </div>
  );

  return (
    <div className="flex h-screen bg-[#0e0f13] text-neutral-300 font-sans selection:bg-blue-500/30 overflow-hidden">
      {!isMobile ? (
        <PanelGroup orientation="horizontal" className="flex-1 h-full overflow-hidden">
          {!isPreviewFullscreen && (
            isChatPanelOpen ? (
              <>
                <Panel id="ide-chat" defaultSize="30%" minSize="22%" maxSize="48%">
                  {chatNode}
                </Panel>
                <PanelResizeHandle className="w-1 bg-[#272a34]/70 hover:bg-blue-500/80 transition-colors cursor-col-resize z-30" />
              </>
            ) : (
              collapsedChatRail
            )
          )}
          <Panel id="ide-workspace" minSize="45%">
            {workspaceNode}
          </Panel>
        </PanelGroup>
      ) : (
        <>
          {!isPreviewFullscreen && (isChatPanelOpen ? chatNode : collapsedChatRail)}
          {workspaceNode}
        </>
      )}
    </div>
  );
}
