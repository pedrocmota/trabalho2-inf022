import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";

const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const apiKey = process.env.GEMINI_API_KEY?.trim() ?? "";
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "127.0.0.1";

if (!apiKey) {
  console.warn("GEMINI_API_KEY não definida. Configure-a no arquivo .env ou no ambiente.");
}

createApp({ apiKey }).listen(port, host, (error) => {
  if (error) throw error;
  console.log(`Servidor disponível em http://${host}:${port}`);
});
