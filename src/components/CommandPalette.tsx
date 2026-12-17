import { useState, useEffect, useRef } from 'react';
import { Search, FileCode, TerminalSquare, ShieldAlert, Sparkles, TrendingUp, Settings2, FolderOpen, Smartphone, FilePlus2, Layers, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  files: string[];
  onSelectFile: (fileName: string) => void;
  onExecuteCommand: (commandId: string) => void;
}

const commands = [
  { id: 'cmd-new-project', label: 'Iniciar Novo Projeto', icon: <FilePlus2 className="w-4 h-4" /> },
  { id: 'cmd-projects', label: 'Meus Projetos (Trocar / Excluir)', icon: <Layers className="w-4 h-4" /> },
  { id: 'cmd-open-project', label: 'Abrir Pasta do PC', icon: <FolderOpen className="w-4 h-4" /> },
  { id: 'cmd-delete-project', label: 'Excluir Projeto Atual', icon: <Trash2 className="w-4 h-4" /> },
  { id: 'cmd-android-builder', label: 'Gerar App Android (Capacitor)', icon: <Smartphone className="w-4 h-4" /> },
  { id: 'cmd-console', label: 'Toggle Console', icon: <TerminalSquare className="w-4 h-4" /> },
  { id: 'cmd-security', label: 'Analyze Security', icon: <ShieldAlert className="w-4 h-4" /> },
  { id: 'cmd-scalability', label: 'Analyze Scalability', icon: <TrendingUp className="w-4 h-4" /> },
  { id: 'cmd-suggestions', label: 'Analyze Suggestions', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'cmd-settings', label: 'Toggle Settings', icon: <Settings2 className="w-4 h-4" /> },
];

export function CommandPalette({ isOpen, onClose, files, onSelectFile, onExecuteCommand }: CommandPaletteProps) {
  const [search, setSearch] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setSearch('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  const filteredFiles = files.filter(f => f.toLowerCase().includes(search.toLowerCase()));
  const filteredCommands = commands.filter(c => c.label.toLowerCase().includes(search.toLowerCase()));
  
  const hasFiles = filteredFiles.length > 0;
  const hasCommands = filteredCommands.length > 0;
  
  const totalItems = filteredFiles.length + filteredCommands.length;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => (prev < totalItems - 1 ? prev + 1 : prev));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => (prev > 0 ? prev - 1 : 0));
      } else if (e.key === 'Enter' && totalItems > 0) {
        e.preventDefault();
        if (selectedIndex < filteredFiles.length) {
          onSelectFile(filteredFiles[selectedIndex]);
        } else {
          onExecuteCommand(filteredCommands[selectedIndex - filteredFiles.length].id);
        }
        onClose();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, selectedIndex, filteredFiles, filteredCommands, totalItems, onSelectFile, onExecuteCommand, onClose]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[100] flex items-start justify-center pt-[15vh]">
        <motion.div
           initial={{ opacity: 0 }}
           animate={{ opacity: 1 }}
           exit={{ opacity: 0 }}
           transition={{ duration: 0.15 }}
           className="absolute inset-0 bg-black/60 backdrop-blur-sm"
           onClick={onClose}
        />
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: -20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: -20 }}
          transition={{ duration: 0.15, ease: "easeOut" }}
          className="relative w-full max-w-xl bg-[#1e1e1e] border border-[#333] shadow-2xl rounded-xl overflow-hidden flex flex-col"
        >
          <div className="flex items-center px-4 py-3 border-b border-[#333] bg-[#141414]">
            <Search className="w-5 h-5 text-neutral-400 mr-3 shrink-0" />
            <input
              ref={inputRef}
              className="flex-1 bg-transparent border-none outline-none text-neutral-200 placeholder-neutral-500 font-sans text-sm"
              placeholder="Search files or type a command..."
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setSelectedIndex(0);
              }}
            />
            <div className="text-[10px] text-neutral-500 bg-[#2a2a2a] px-1.5 py-0.5 rounded border border-[#333]">ESC</div>
          </div>

          <div className="max-h-[300px] overflow-y-auto no-scrollbar pb-2">
             {hasFiles && (
               <div className="mt-2">
                 <div className="px-4 py-1.5 text-xs font-semibold text-neutral-500 uppercase tracking-wider">Files</div>
                 {filteredFiles.map((file, idx) => {
                   const isSelected = selectedIndex === idx;
                   return (
                     <div
                       key={file}
                       onMouseEnter={() => setSelectedIndex(idx)}
                       onClick={() => { onSelectFile(file); onClose(); }}
                       className={`flex items-center px-4 py-2.5 mx-2 rounded-lg cursor-pointer ${
                         isSelected ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' : 'text-neutral-300 border border-transparent hover:bg-[#2a2a2a]'
                       }`}
                     >
                       <FileCode className="w-4 h-4 mr-3 shrink-0 opacity-70" />
                       <span className="text-sm font-medium">{file}</span>
                     </div>
                   );
                 })}
               </div>
             )}

             {hasCommands && (
               <div className="mt-2">
                 <div className="px-4 py-1.5 text-xs font-semibold text-neutral-500 uppercase tracking-wider">Commands</div>
                 {filteredCommands.map((cmd, idx) => {
                   const absoluteIdx = filteredFiles.length + idx;
                   const isSelected = selectedIndex === absoluteIdx;
                   return (
                     <div
                       key={cmd.id}
                       onMouseEnter={() => setSelectedIndex(absoluteIdx)}
                       onClick={() => { onExecuteCommand(cmd.id); onClose(); }}
                       className={`flex items-center px-4 py-2.5 mx-2 rounded-lg cursor-pointer ${
                         isSelected ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' : 'text-neutral-300 border border-transparent hover:bg-[#2a2a2a]'
                       }`}
                     >
                       <div className="mr-3 text-neutral-400 opacity-70 shrink-0">{cmd.icon}</div>
                       <span className="text-sm font-medium">{cmd.label}</span>
                     </div>
                   );
                 })}
               </div>
             )}

             {!hasFiles && !hasCommands && (
               <div className="p-6 text-center text-sm text-neutral-500">
                 No results found for "{search}"
               </div>
             )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
