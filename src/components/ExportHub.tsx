import { useState, useEffect } from 'react';
import { X, Download, Github, ExternalLink, Globe, BookOpen, Terminal, CheckCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import JSZip from 'jszip';

interface ExportHubProps {
  isOpen: boolean;
  onClose: () => void;
  files: Record<string, string>;
  onShowToast: (message: string) => void;
}

export function ExportHub({ isOpen, onClose, files, onShowToast }: ExportHubProps) {
  const [activeTab, setActiveTab] = useState<'zip' | 'github' | 'deploy'>('zip');
  const [isExportingZip, setIsExportingZip] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!isOpen) return null;

  const handleDownloadZip = async () => {
    setIsExportingZip(true);
    try {
      const zip = new JSZip();

      // Add user files to zip
      Object.entries(files).forEach(([fileName, content]) => {
        zip.file(fileName, content);
      });

      let projectSlug = "ai-studio-web-ide-project";
      try {
        if (files["project_map.json"]) {
          const parsedMap = JSON.parse(files["project_map.json"]);
          if (parsedMap?.projectName) {
            const slug = String(parsedMap.projectName)
              .toLowerCase()
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "")
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-+|-+$/g, "");
            if (slug) projectSlug = slug;
          }
        }
      } catch {
        // Use default slug
      }

      // Inject standard package.json only if project doesn't already have one
      if (!files["package.json"]) {
        const packageJsonContent = {
          name: projectSlug,
          private: true,
          version: "1.0.0",
          type: "module",
          scripts: {
            "dev": "vite",
            "build": "vite build",
            "preview": "vite preview"
          },
          devDependencies: {
            "vite": "^5.0.0",
            "tailwindcss": "^3.4.0"
          }
        };
        zip.file("package.json", JSON.stringify(packageJsonContent, null, 2));
      }

      // Inject standard vite.config.js only if no vite config exists
      if (!files["vite.config.js"] && !files["vite.config.ts"]) {
        const viteConfigContent = `import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 3000,
    open: true
  }
});`;
        zip.file("vite.config.js", viteConfigContent);
      }

      // Inject startup README if missing
      if (!files["README-STARTUP.md"]) {
        const readmeContent = `# ${projectSlug}

Este projeto foi desenvolvido/editado no **IDE Web Inteligente**.

## Como Rodar Localmente

1. Extraia os arquivos deste ZIP em uma pasta.
2. Abra o terminal nessa pasta.
3. Instale as dependências:
   \`\`\`bash
   npm install
   \`\`\`
4. Inicie o servidor local:
   \`\`\`bash
   npm run dev
   \`\`\`
5. Acesse [http://localhost:3000](http://localhost:3000).
`;
        zip.file("README-STARTUP.md", readmeContent);
      }

      const blob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(blob);
      
      const a = document.createElement("a");
      a.href = url;
      a.download = `${projectSlug}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      onShowToast(`Projeto "${projectSlug}.zip" exportado com sucesso!`);
    } catch (err) {
      console.error(err);
      onShowToast("Erro ao gerar o arquivo ZIP.");
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(files, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'projeto.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onShowToast("Projeto JSON exportado com sucesso.");
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-black/75 backdrop-blur-md"
          onClick={onClose}
        />

        {/* Modal Window */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="relative w-full max-w-2xl bg-[#141414] border border-[#2d2d2d] rounded-xl overflow-hidden flex flex-col shadow-2xl h-[550px]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-[#2d2d2d] bg-[#1a1a1a]">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-blue-500/10 text-blue-400 rounded-lg">
                <Github className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-neutral-100 uppercase tracking-wider">Open Source & Export Hub</h2>
                <p className="text-xs text-neutral-400">Exporte seu projeto para código aberto e configure o ambiente local</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 text-neutral-400 hover:text-neutral-200 hover:bg-[#2a2a2a] rounded-md transition-colors"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Tab Selection */}
          <div className="flex border-b border-[#2d2d2d] bg-[#181818] px-4">
            <button
              onClick={() => setActiveTab('zip')}
              className={`flex items-center gap-2 px-4 py-3 text-xs font-semibold uppercase tracking-wider border-b-2 transition-all ${
                activeTab === 'zip'
                  ? 'border-blue-500 text-neutral-100 bg-[#202020]'
                  : 'border-transparent text-neutral-400 hover:text-neutral-200'
              }`}
            >
              <Download className="w-4 h-4" /> Exportar Código
            </button>
            <button
              onClick={() => setActiveTab('github')}
              className={`flex items-center gap-2 px-4 py-3 text-xs font-semibold uppercase tracking-wider border-b-2 transition-all ${
                activeTab === 'github'
                  ? 'border-blue-500 text-neutral-100 bg-[#202020]'
                  : 'border-transparent text-neutral-400 hover:text-neutral-200'
              }`}
            >
              <Github className="w-4 h-4" /> Publicar no GitHub
            </button>
            <button
              onClick={() => setActiveTab('deploy')}
              className={`flex items-center gap-2 px-4 py-3 text-xs font-semibold uppercase tracking-wider border-b-2 transition-all ${
                activeTab === 'deploy'
                  ? 'border-blue-500 text-neutral-100 bg-[#202020]'
                  : 'border-transparent text-neutral-400 hover:text-neutral-200'
              }`}
            >
              <Globe className="w-4 h-4" /> Deploy na Nuvem
            </button>
          </div>

          {/* Tab Content */}
          <div className="flex-1 overflow-y-auto p-6 bg-[#141414] text-neutral-300">
            {activeTab === 'zip' && (
              <div className="flex flex-col gap-6 h-full justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-neutral-200 mb-2">Selecione o formato de exportação ideal para você</h3>
                  <p className="text-xs text-neutral-400 mb-4">
                    Ambos os formatos garantem que você não perca seu progresso. No entanto, o formato ZIP é o ideal para desenvolvedores que desejam configurar e rodar o projeto localmente ou disponibilizá-lo em plataformas Git.
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Zip Export */}
                    <div className="p-4 rounded-xl border border-blue-500/20 bg-blue-500/5 hover:bg-blue-500/10 transition-colors flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold uppercase text-blue-400 tracking-wider">Altamente Recomendado</span>
                          <span className="text-[10px] bg-blue-500/20 text-blue-300 px-1.5 py-0.5 rounded">Vite + Tailwind</span>
                        </div>
                        <h4 className="text-sm font-bold text-neutral-200 mb-1">Projeto Completo (ZIP)</h4>
                        <p className="text-xs text-neutral-400 leading-relaxed">
                          Contém todos os seus arquivos, mais configurações locais (<span className="font-mono text-neutral-300">package.json</span>, <span className="font-mono text-neutral-300">vite.config.js</span>, <span className="font-mono text-neutral-300">README</span>) para rodar o app localmente com comando único no terminal.
                        </p>
                      </div>
                      <button
                        onClick={handleDownloadZip}
                        disabled={isExportingZip}
                        className="mt-4 flex items-center justify-center gap-2 w-full bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs py-2 rounded-lg transition-colors cursor-pointer"
                      >
                        {isExportingZip ? (
                          <>Gerando ZIP...</>
                        ) : (
                          <>
                            <Download className="w-4 h-4" /> Baixar Projeto (ZIP)
                          </>
                        )}
                      </button>
                    </div>

                    {/* Json Backup */}
                    <div className="p-4 rounded-xl border border-[#2d2d2d] bg-[#1a1a1a] hover:bg-[#202020] transition-colors flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold uppercase text-neutral-500 tracking-wider">Backup Simples</span>
                        </div>
                        <h4 className="text-sm font-bold text-neutral-200 mb-1">Sandbox Flat (JSON)</h4>
                        <p className="text-xs text-neutral-400 leading-relaxed">
                          Exporta todo o projeto em um único arquivo estruturado em JSON contendo o mapeamento de chaves e conteúdos dos arquivos. Perfeito para restaurar em ambientes de prototipagem web ou importar em instâncias semelhantes.
                        </p>
                      </div>
                      <button
                        onClick={handleDownloadJson}
                        className="mt-4 flex items-center justify-center gap-2 w-full bg-[#2a2a2a] hover:bg-[#333] text-neutral-200 font-medium text-xs py-2 rounded-lg transition-colors cursor-pointer"
                      >
                        <Download className="w-4 h-4" /> Baixar Backup (JSON)
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 bg-[#1a1a1a] p-3 rounded-lg border border-[#2d2d2d]">
                  <BookOpen className="w-4 h-4 text-neutral-400 shrink-0" />
                  <span className="text-xs text-neutral-400 leading-relaxed">
                    <strong>Dica de Desenvolvimento:</strong> Ao rodar localmente com o comando <code className="bg-[#2a2a2a] px-1 py-0.5 rounded text-neutral-200">npm run dev</code>, você ganha acesso completo ao terminal local, depuração nativa no navegador e sincronização instantânea.
                  </span>
                </div>
              </div>
            )}

            {activeTab === 'github' && (
              <div className="flex flex-col gap-4">
                <h3 className="text-sm font-semibold text-neutral-200 flex items-center gap-2">
                  <Github className="w-4 h-4 text-neutral-400" /> Como publicar seu código aberto no GitHub
                </h3>
                <p className="text-xs text-neutral-400 leading-relaxed">
                  Tornar seu código aberto permite que outros programadores visualizem, sugiram melhorias (via Pull Requests) e colaborem com o seu software. Siga as etapas abaixo para publicar seu repositório:
                </p>

                <div className="space-y-3 mt-1">
                  <div className="p-3 bg-[#181818] rounded-lg border border-[#2d2d2d] flex items-start gap-3">
                    <div className="w-5 h-5 rounded-full bg-blue-500/15 text-blue-400 flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">1</div>
                    <div>
                      <h4 className="text-xs font-bold text-neutral-200">Crie um repositório vazio no GitHub</h4>
                      <p className="text-[11px] text-neutral-400 mt-0.5">
                        Vá em <a href="https://github.com/new" target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline inline-flex items-center gap-0.5">github.com/new <ExternalLink className="w-2.5 h-2.5" /></a>, dê um nome elegante e defina como <strong>Público</strong> para que seja código aberto.
                      </p>
                    </div>
                  </div>

                  <div className="p-3 bg-[#181818] rounded-lg border border-[#2d2d2d] flex items-start gap-3">
                    <div className="w-5 h-5 rounded-full bg-blue-500/15 text-blue-400 flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">2</div>
                    <div className="flex-1">
                      <h4 className="text-xs font-bold text-neutral-200">Inicialize o Git no seu projeto extraído</h4>
                      <p className="text-[11px] text-neutral-400 mt-0.5 mb-2">
                        No terminal do seu computador (dentro da pasta do projeto ZIP extraído), execute os comandos:
                      </p>
                      <div className="bg-[#0e0e0e] p-2.5 rounded font-mono text-[11px] text-emerald-400 flex flex-col gap-1 select-all relative group">
                        <span>git init</span>
                        <span>git add .</span>
                        <span>git commit -m "feat: commit inicial do projeto do AI Studio IDE"</span>
                        <span>git branch -M main</span>
                        <span>git remote add origin https://github.com/SEU-USUARIO/SEU-REPOSITORIO.git</span>
                        <span>git push -u origin main</span>
                      </div>
                    </div>
                  </div>

                  <div className="p-3 bg-[#181818] rounded-lg border border-[#2d2d2d] flex items-start gap-3">
                    <div className="w-5 h-5 rounded-full bg-blue-500/15 text-blue-400 flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">3</div>
                    <div>
                      <h4 className="text-xs font-bold text-neutral-200">Adicione uma licença de uso livre</h4>
                      <p className="text-[11px] text-neutral-400 mt-0.5">
                        Adicionar uma licença como a <strong>MIT License</strong> garante que qualquer pessoa possa usar e contribuir para seu projeto mantendo os seus créditos autorais devidos.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'deploy' && (
              <div className="flex flex-col gap-4">
                <h3 className="text-sm font-semibold text-neutral-200 flex items-center gap-2">
                  <Globe className="w-4 h-4 text-neutral-400" /> Publique seu App gratuitamente na nuvem
                </h3>
                <p className="text-xs text-neutral-400 leading-relaxed">
                  Após colocar seu projeto no GitHub, você pode compartilhá-lo com amigos e usuários utilizando serviços modernos de hospedagem estática gratuitos. Nossas recomendações principais:
                </p>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-1">
                  <div className="p-4 bg-[#181818] rounded-lg border border-[#2d2d2d] flex flex-col justify-between">
                    <div>
                      <div className="font-bold text-neutral-200 text-xs mb-1">▲ Vercel</div>
                      <p className="text-[11px] text-neutral-400 leading-relaxed">
                        A plataforma de deploy mais popular. Sincroniza diretamente com o seu GitHub e atualiza a cada novo push.
                      </p>
                    </div>
                    <a href="https://vercel.com" target="_blank" rel="noopener noreferrer" className="mt-3 text-[11px] text-blue-400 hover:underline flex items-center gap-1">
                      Acessar Vercel <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  <div className="p-4 bg-[#181818] rounded-lg border border-[#2d2d2d] flex flex-col justify-between">
                    <div>
                      <div className="font-bold text-neutral-200 text-xs mb-1">⬡ Netlify</div>
                      <p className="text-[11px] text-neutral-400 leading-relaxed">
                        Extremamente amigável. Suporta conexão contínua com repositório ou upload direto por arrastar e soltar (drag and drop) da sua pasta de build.
                      </p>
                    </div>
                    <a href="https://netlify.com" target="_blank" rel="noopener noreferrer" className="mt-3 text-[11px] text-blue-400 hover:underline flex items-center gap-1">
                      Acessar Netlify <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  <div className="p-4 bg-[#181818] rounded-lg border border-[#2d2d2d] flex flex-col justify-between">
                    <div>
                      <div className="font-bold text-neutral-200 text-xs mb-1">⚙️ GitHub Pages</div>
                      <p className="text-[11px] text-neutral-400 leading-relaxed">
                        Hospedagem nativa do próprio repositório GitHub. Perfeito para manter o código-fonte e o link de demonstração unificados.
                      </p>
                    </div>
                    <a href="https://pages.github.com" target="_blank" rel="noopener noreferrer" className="mt-3 text-[11px] text-blue-400 hover:underline flex items-center gap-1">
                      Acessar Pages <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                <div className="flex items-center gap-2 bg-[#241c0d] border border-amber-900/50 text-amber-200/90 p-3 rounded-lg mt-1">
                  <Terminal className="w-4 h-4 text-amber-500 shrink-0" />
                  <span className="text-[11px] leading-normal">
                    <strong>Aviso importante de Build:</strong> Na hora de configurar o comando de build nas plataformas acima, defina o comando como <code className="bg-black/40 px-1 py-0.5 rounded text-amber-300">npm run build</code> e o diretório de saída (Output Directory) como <code className="bg-black/40 px-1 py-0.5 rounded text-amber-300">dist</code>.
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-6 py-4 border-t border-[#2d2d2d] bg-[#1a1a1a] flex justify-end gap-3 shrink-0">
            <button
              onClick={onClose}
              className="px-4 py-2 bg-[#2a2a2a] hover:bg-[#333] text-neutral-200 text-xs font-medium rounded-lg transition-colors cursor-pointer"
            >
              Fechar
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
