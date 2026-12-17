import { X, Trash2, Ban } from 'lucide-react';

export interface ConsoleLog {
  id: string;
  type: 'log' | 'error' | 'warn' | 'info';
  content: string[];
  timestamp: number;
}

interface ConsolePanelProps {
  logs: ConsoleLog[];
  onClear: () => void;
  onClose: () => void;
}

export function ConsolePanel({ logs, onClear, onClose }: ConsolePanelProps) {
  return (
    <div className="absolute bottom-0 left-0 right-0 h-64 bg-[#141414] border-t border-[#2d2d2d] flex flex-col z-30 shadow-2xl">
      <div className="h-9 border-b border-[#2d2d2d] flex items-center justify-between px-4 shrink-0 bg-[#1e1e1e]">
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-neutral-300">Console</span>
          <span className="bg-[#2d2d2d] text-neutral-400 text-[10px] px-1.5 py-0.5 rounded-full">
            {logs.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button 
            onClick={onClear} 
            className="text-neutral-500 hover:text-neutral-300 transition-colors p-1 rounded" 
            title="Limpar Console"
          >
            <Ban className="w-3.5 h-3.5" />
          </button>
          <button 
            onClick={onClose} 
            className="text-neutral-500 hover:text-neutral-300 transition-colors p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-2 font-mono text-[12px] flex flex-col space-y-1">
        {logs.length === 0 ? (
          <div className="text-neutral-600 text-center mt-4 italic">Nenhum log registrado.</div>
        ) : (
          logs.map((log) => (
            <div 
              key={log.id} 
              className={`px-2 py-1.5 rounded border-l-2 flex flex-col ${
                log.type === 'error' ? 'bg-rose-500/10 border-rose-500 text-rose-300' :
                log.type === 'warn' ? 'bg-amber-500/10 border-amber-500 text-amber-300' :
                log.type === 'info' ? 'bg-blue-500/10 border-blue-500 text-blue-300' :
                'border-neutral-500 text-neutral-300 hover:bg-[#2a2a2a]'
              }`}
            >
              <div className="flex gap-2">
                <span className="text-neutral-500 shrink-0 select-none">
                  {new Date(log.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
                <span className="whitespace-pre-wrap break-all flex-1">
                  {log.content.join(' ')}
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
