// Standalone server: API + the built web app.
import { serve } from "@hono/node-server";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { app, serveWebApp } from "./app.ts";

const PORT = Number(process.env.PORT ?? 8787);
serveWebApp(join(dirname(fileURLToPath(import.meta.url)), "../../web/dist"));

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`POE Navigator on http://localhost:${info.port}`);
});
