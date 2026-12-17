import http from "http";
import net from "net";
import type { Duplex } from "stream";
import type { Request, Response } from "express";

export const PREVIEW_PREFIX = "/__ws_preview";

const IDE_PROTECTED_PREFIXES = [
  "/api/chat-stream",
  "/api/ollama/",
  "/api/analyze",
  "/api/plan-project",
  "/api/reverse-blueprint",
  "/api/workspace/",
  "/api/android/",
];

const PREVIEW_SHIM_SCRIPT = `<script data-ais-preview-shim>
(function(){
  var P = "${PREVIEW_PREFIX}";
  function rw(u) {
    if (typeof u !== "string") return u;
    if (u === P || u.indexOf(P + "/") === 0) return u;
    if (u.charAt(0) === "/" && u.charAt(1) !== "/") return P + u;
    try {
      var orig = window.location.origin;
      if (orig && u.indexOf(orig + "/") === 0 && u.indexOf(orig + P) !== 0) {
        return orig + P + u.slice(orig.length);
      }
    } catch (e) {}
    return u;
  }
  function rwWs(u) {
    if (typeof u !== "string") return u;
    try {
      var parsed = new URL(u, window.location.href);
      if (parsed.host === window.location.host && parsed.pathname.indexOf(P) !== 0) {
        parsed.pathname = P + (parsed.pathname.charAt(0) === "/" ? parsed.pathname : "/" + parsed.pathname);
        return parsed.toString();
      }
    } catch (e) {}
    return u;
  }
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(input, init) {
      if (typeof input === "string") input = rw(input);
      else if (typeof Request !== "undefined" && input instanceof Request) {
        input = new Request(rw(input.url), input);
      }
      return origFetch.call(this, input, init);
    };
  }
  var origXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    var args = Array.prototype.slice.call(arguments);
    if (typeof url === "string") args[1] = rw(url);
    return origXhrOpen.apply(this, args);
  };
  if (typeof window.WebSocket === "function") {
    var OrigWS = window.WebSocket;
    window.WebSocket = function(url, protocols) {
      var nextUrl = rwWs(url);
      return arguments.length > 1 ? new OrigWS(nextUrl, protocols) : new OrigWS(nextUrl);
    };
    window.WebSocket.prototype = OrigWS.prototype;
    window.WebSocket.CONNECTING = OrigWS.CONNECTING;
    window.WebSocket.OPEN = OrigWS.OPEN;
    window.WebSocket.CLOSING = OrigWS.CLOSING;
    window.WebSocket.CLOSED = OrigWS.CLOSED;
  }
  if (typeof window.EventSource === "function") {
    var OrigES = window.EventSource;
    window.EventSource = function(url, dict) {
      return arguments.length > 1 ? new OrigES(rw(url), dict) : new OrigES(rw(url));
    };
    window.EventSource.prototype = OrigES.prototype;
  }
  try {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.getRegistrations().then(function(regs) {
        regs.forEach(function(r) { r.unregister().catch(function(){}); });
      }).catch(function(){});
      navigator.serviceWorker.register = function() {
        return Promise.resolve({
          scope: P + "/",
          active: null,
          installing: null,
          waiting: null,
          unregister: function() { return Promise.resolve(true); },
          update: function() { return Promise.resolve(); },
          addEventListener: function() {},
          removeEventListener: function() {}
        });
      };
    }
  } catch (e) {}
})();
</script>`;

export function isIdeProtectedPath(reqPath: string): boolean {
  return IDE_PROTECTED_PREFIXES.some(
    (prefix) => reqPath === prefix || reqPath.startsWith(prefix)
  );
}

export function shouldProxyPreviewRequest(req: Request, devPort: number | null): boolean {
  if (!devPort) return false;
  if (req.path === PREVIEW_PREFIX || req.path.startsWith(`${PREVIEW_PREFIX}/`)) {
    return true;
  }
  if (isIdeProtectedPath(req.path)) {
    return false;
  }
  if (req.path.startsWith("/_next/")) {
    return true;
  }
  const referer = String(req.headers.referer || "");
  if (referer.includes(PREVIEW_PREFIX)) {
    return true;
  }
  return false;
}

function stripPreviewPrefix(rawUrl: string): string {
  if (rawUrl === PREVIEW_PREFIX || rawUrl === `${PREVIEW_PREFIX}/`) {
    return "/";
  }
  if (rawUrl.startsWith(`${PREVIEW_PREFIX}/`)) {
    return rawUrl.slice(PREVIEW_PREFIX.length) || "/";
  }
  if (rawUrl.startsWith(`${PREVIEW_PREFIX}?`)) {
    return "/" + rawUrl.slice(PREVIEW_PREFIX.length);
  }
  return rawUrl || "/";
}

function rewriteHtmlContent(html: string): string {
  let out = html.replace(
    /(\s(?:src|href|action|poster|data-src)\s*=\s*)(["'])\/(?!\/|__ws_preview(?:\/|$))/gi,
    `$1$2${PREVIEW_PREFIX}/`
  );

  // Rewrite inline ESM imports inside <script type="module">
  out = out.replace(
    /(\bfrom\s*)(["'])\/(?!\/|__ws_preview(?:\/|$))/g,
    `$1$2${PREVIEW_PREFIX}/`
  );
  out = out.replace(
    /(\bimport\s+)(["'])\/(?!\/|__ws_preview(?:\/|$))/g,
    `$1$2${PREVIEW_PREFIX}/`
  );
  out = out.replace(
    /(\bimport\s*\(\s*)(["'])\/(?!\/|__ws_preview(?:\/|$))/g,
    `$1$2${PREVIEW_PREFIX}/`
  );

  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (match) => `${match}\n${PREVIEW_SHIM_SCRIPT}`);
  } else {
    out = `${PREVIEW_SHIM_SCRIPT}\n${out}`;
  }

  return out;
}

function rewriteJsContent(js: string): string {
  let out = js.replace(
    /(\bfrom\s*)(["'])\/(?!\/|__ws_preview(?:\/|$))/g,
    `$1$2${PREVIEW_PREFIX}/`
  );
  out = out.replace(
    /(\bimport\s+)(["'])\/(?!\/|__ws_preview(?:\/|$))/g,
    `$1$2${PREVIEW_PREFIX}/`
  );
  out = out.replace(
    /(\bimport\s*\(\s*)(["'])\/(?!\/|__ws_preview(?:\/|$))/g,
    `$1$2${PREVIEW_PREFIX}/`
  );
  return out;
}

function rewriteCssContent(css: string): string {
  return css.replace(
    /url\(\s*(["']?)\/(?!\/|__ws_preview(?:\/|$))/gi,
    `url($1${PREVIEW_PREFIX}/`
  );
}

function rewriteLocationHeader(location: string, devPort: number): string {
  const localPrefixes = [
    `http://127.0.0.1:${devPort}`,
    `http://localhost:${devPort}`,
    `https://127.0.0.1:${devPort}`,
    `https://localhost:${devPort}`,
  ];
  for (const prefix of localPrefixes) {
    if (location.startsWith(prefix)) {
      const rest = location.slice(prefix.length) || "/";
      return rest.startsWith(PREVIEW_PREFIX) ? rest : `${PREVIEW_PREFIX}${rest.startsWith("/") ? rest : "/" + rest}`;
    }
  }
  if (location.startsWith("/") && !location.startsWith("//") && !location.startsWith(PREVIEW_PREFIX)) {
    return `${PREVIEW_PREFIX}${location}`;
  }
  return location;
}

function buildUpstreamHeaders(req: Request, hostTarget: string, devPort: number): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = { ...req.headers };
  headers.host = `${hostTarget}:${devPort}`;
  headers.origin = `http://${hostTarget}:${devPort}`;
  headers["accept-encoding"] = "identity";
  headers.connection = "close";
  if (typeof headers.referer === "string") {
    const idx = headers.referer.indexOf(PREVIEW_PREFIX);
    if (idx !== -1) {
      const rest = headers.referer.slice(idx + PREVIEW_PREFIX.length) || "/";
      headers.referer = `http://${hostTarget}:${devPort}${rest.startsWith("/") ? rest : "/" + rest}`;
    }
  }
  return headers;
}

export function handleWorkspacePreviewHttp(req: Request, res: Response, devPort: number) {
  const targetPath = stripPreviewPrefix(req.originalUrl || req.url || "/");
  if (/^\/(dev-sw|sw|service-worker)\.js(\?|$)/i.test(targetPath)) {
    res.status(200).type("application/javascript").send("/* Service Worker desativado no preview embutido */");
    return;
  }
  const canRetryIpv6 = req.method === "GET" || req.method === "HEAD";

  const forwardToHost = (hostTarget: string, allowFallback: boolean) => {
    const headers = buildUpstreamHeaders(req, hostTarget, devPort);

    const proxyReq = http.request(
      {
        hostname: hostTarget,
        port: devPort,
        method: req.method,
        path: targetPath,
        headers,
      },
      (proxyRes) => {
        const cleanHeaders: http.OutgoingHttpHeaders = { ...proxyRes.headers };
        delete cleanHeaders["x-frame-options"];
        delete cleanHeaders["content-security-policy"];
        delete cleanHeaders["content-security-policy-report-only"];
        delete cleanHeaders["cross-origin-embedder-policy"];
        delete cleanHeaders["cross-origin-opener-policy"];

        if (typeof cleanHeaders.location === "string") {
          cleanHeaders.location = rewriteLocationHeader(cleanHeaders.location, devPort);
        }

        const contentType = String(proxyRes.headers["content-type"] || "").toLowerCase();
        const isHtml = contentType.includes("text/html");
        const isCss = contentType.includes("text/css");
        const isJs =
          !isHtml &&
          !isCss &&
          !contentType.includes("json") &&
          (contentType.includes("javascript") ||
            contentType.includes("ecmascript") ||
            /\.(m?js|tsx?|jsx)(\?|$)/i.test(targetPath));

        if (!isHtml && !isCss && !isJs) {
          res.status(proxyRes.statusCode || 200);
          for (const [k, v] of Object.entries(cleanHeaders)) {
            if (v !== undefined) res.setHeader(k, v as any);
          }
          proxyRes.pipe(res);
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const MAX_REWRITE_BYTES = 12 * 1024 * 1024;
        let overflow = false;

        proxyRes.on("data", (chunk: Buffer) => {
          if (overflow) return;
          totalBytes += chunk.length;
          if (totalBytes > MAX_REWRITE_BYTES) {
            overflow = true;
            res.status(502).send("Arquivo de resposta muito grande para o proxy.");
            proxyRes.destroy();
            return;
          }
          chunks.push(chunk);
        });

        proxyRes.on("end", () => {
          if (overflow || res.headersSent) return;
          const raw = Buffer.concat(chunks).toString("utf-8");
          let rewritten = raw;
          if (isHtml) rewritten = rewriteHtmlContent(raw);
          else if (isJs) rewritten = rewriteJsContent(raw);
          else if (isCss) rewritten = rewriteCssContent(raw);

          delete cleanHeaders["content-length"];
          delete cleanHeaders["content-encoding"];
          const buf = Buffer.from(rewritten, "utf-8");
          res.status(proxyRes.statusCode || 200);
          for (const [k, v] of Object.entries(cleanHeaders)) {
            if (v !== undefined) res.setHeader(k, v as any);
          }
          res.setHeader("Content-Length", String(buf.length));
          res.end(buf);
        });
      }
    );

    proxyReq.on("error", (err: any) => {
      if (allowFallback && err?.code === "ECONNREFUSED") {
        forwardToHost("::1", false);
        return;
      }
      if (!res.headersSent) {
        res.status(502).type("text/html").send(`<!DOCTYPE html>
<html lang="pt-BR"><body style="background:#0e1015;color:#e2e8f0;font-family:sans-serif;padding:2rem;">
  <h2 style="margin:0 0 .5rem 0;">Aguardando servidor do projeto (porta ${devPort})...</h2>
  <p style="color:#94a3b8;font-size:14px;">Não foi possível conectar ao servidor interno (${err?.message || "ECONNREFUSED"}). Verifique o Console ou clique em Recarregar.</p>
</body></html>`);
      }
    });

    if (req.method !== "GET" && req.method !== "HEAD") {
      req.pipe(proxyReq);
    } else {
      proxyReq.end();
    }
  };

  forwardToHost("127.0.0.1", canRetryIpv6);
}

export function handleWorkspacePreviewUpgrade(
  req: http.IncomingMessage,
  clientSocket: Duplex,
  head: Buffer,
  devPort: number | null
): boolean {
  if (!devPort) return false;
  const rawUrl = req.url || "/";
  const isPreviewPath = rawUrl === PREVIEW_PREFIX || rawUrl.startsWith(`${PREVIEW_PREFIX}/`);
  const protocol = String(req.headers["sec-websocket-protocol"] || "");
  const isChildViteHmr = protocol.includes("vite-hmr") && (isPreviewPath || String(req.headers.origin || "").length > 0);

  if (!isPreviewPath && !isChildViteHmr) {
    return false;
  }

  const targetPath = stripPreviewPrefix(rawUrl);
  const upstream = net.connect({ port: devPort, host: "127.0.0.1" }, () => {
    const headerLines: string[] = [`${req.method || "GET"} ${targetPath} HTTP/${req.httpVersion || "1.1"}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i];
      const val = req.rawHeaders[i + 1];
      if (/^host$/i.test(name)) {
        headerLines.push(`Host: 127.0.0.1:${devPort}`);
      } else if (/^origin$/i.test(name)) {
        headerLines.push(`Origin: http://127.0.0.1:${devPort}`);
      } else {
        headerLines.push(`${name}: ${val}`);
      }
    }
    headerLines.push("", "");
    upstream.write(headerLines.join("\r\n"));
    if (head && head.length > 0) {
      upstream.write(head);
    }
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });

  upstream.on("error", () => {
    clientSocket.destroy();
  });
  clientSocket.on("error", () => {
    upstream.destroy();
  });

  return true;
}
