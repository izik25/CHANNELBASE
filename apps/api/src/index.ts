import { env } from "@channelbase/config";
import { createLogger } from "@channelbase/logger";
import { buildServer } from "./app.js";

const log = createLogger("api:bootstrap");

async function main() {
  const app = await buildServer();
  // Hosts like Railway/Render assign the port via PORT.
  const port = Number(process.env.PORT) || env.API_PORT;
  await app.listen({ port, host: "0.0.0.0" });
  log.info({ port }, `API listening on http://localhost:${port}`);
}

main().catch((err) => {
  log.error({ err }, "failed to start API server");
  process.exit(1);
});
