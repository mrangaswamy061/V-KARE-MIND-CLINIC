import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnvLocalIntoProcess() {
  const envPath = path.resolve(__dirname, ".env.local");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[m[1]]) {
      process.env[m[1]] = val;
    }
  }
}

async function runDesktopExcelSync() {
  const mod = await import("./scripts/sync-patients-excel.mjs");
  const sql = mod.getSqlClient();
  return mod.exportFromDatabase(sql, mod.DEFAULT_TARGET_XLSX, { returnLockResult: true });
}

function localApiPlugin(): Plugin {
  const apiRoutes: Record<string, string> = {
    "/api/appointments": "/api/appointments.ts",
    "/api/patients": "/api/patients.ts",
    "/api/clinic-data": "/api/clinic-data.ts",
    "/api/payments": "/api/payments.ts",
    "/api/notifications": "/api/notifications.ts",
    "/api/patient-sheets": "/api/patient-sheets.ts",
    "/api/send-appointment-reminders": "/api/send-appointment-reminders.ts",
    "/api/handover-clear": "/api/handover-clear.ts",
  };

  return {
    name: "vkare-local-api",
    configureServer(server) {
      loadEnvLocalIntoProcess();

      const g = globalThis as unknown as { __vkareExcelWatcherTimer?: NodeJS.Timeout; __vkareExcelWatcherBooted?: boolean };
      if (!g.__vkareExcelWatcherBooted) {
        g.__vkareExcelWatcherBooted = true;
        import("./scripts/sync-patients-excel.mjs")
          .then(async (mod) => {
            const sql = mod.getSqlClient();
            g.__vkareExcelWatcherTimer = await mod.watchDatabase(sql, mod.DEFAULT_TARGET_XLSX, 3000);
          })
          .catch((err) => {
            console.warn("Auto Excel watcher could not start:", err?.message || err);
          });
      }

      server.middlewares.use(async (req, res, next) => {
        const urlPath = (req.url || "").split("?")[0];

        if (urlPath === "/api/sync-excel" && (req.method || "GET").toUpperCase() === "POST") {
          try {
            const syncRes = await runDesktopExcelSync();
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ...syncRes, syncedToDesktop: true }));
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: false, error: err?.message || "Excel sync failed" }));
          }
          return;
        }

        const modPath = apiRoutes[urlPath];
        if (!modPath) {
          return next();
        }

        try {
          const mod = await server.ssrLoadModule(modPath);
          const method = (req.method || "GET").toUpperCase();
          const handler = mod[method];
          if (typeof handler !== "function") {
            res.statusCode = 405;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: false, error: `Method ${method} not allowed` }));
            return;
          }

          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const bodyBuf = Buffer.concat(chunks);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === "string") headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(", "));
          }

          const fullUrl = `http://${req.headers.host || "localhost:5173"}${req.url || urlPath}`;
          const webReq = new Request(fullUrl, {
            method,
            headers,
            body: method === "GET" || method === "HEAD" ? undefined : bodyBuf,
          });

          const webRes: Response = await handler(webReq);
          res.statusCode = webRes.status;
          webRes.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });
          const outText = await webRes.text();
          res.end(outText);

          // Automatically trigger desktop Excel sync whenever appointments/patients change
          if (
            webRes.ok &&
            ((urlPath === "/api/appointments" && (method === "PATCH" || method === "POST")) ||
              (urlPath === "/api/patients" && method === "POST") ||
              (urlPath === "/api/handover-clear" && method === "POST"))
          ) {
            void runDesktopExcelSync().catch(() => {
              // Watcher will retry every 3s if file is locked
            });
          }
        } catch (err: any) {
          console.error(`Local API ${urlPath} error:`, err);
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ ok: false, error: err?.message || "Local API error" }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localApiPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom"],
          "vendor-motion": ["framer-motion"],
          "vendor-xlsx": ["xlsx"],
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
