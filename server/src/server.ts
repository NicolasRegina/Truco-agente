import { initDatabase, closeDatabase } from './db';
import { createAppServer, clientDistPath } from './app';

// Initialize SQLite database
initDatabase();

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3001;
const app = createAppServer();

// Graceful Shutdown Handlers (SIGTERM / SIGINT)
let isShuttingDown = false;

function gracefulShutdown(signal: string) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n[Server] Señal ${signal} recibida. Iniciando cierre ordenado (Graceful Shutdown)...`);

  app.close()
    .catch((err) => {
      console.error('[Server] Error durante el cierre:', err);
    })
    .finally(() => {
      closeDatabase();
      console.log('[Server] Cierre ordenado finalizado.');
      process.exit(0);
    });

  setTimeout(() => {
    closeDatabase();
    process.exit(0);
  }, 5000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

app.server.listen(PORT, () => {
  console.log(`[Truco Server] Authoritative WebSocket & SQLite server running on port ${PORT}`);
  console.log(`[Truco Server] Frontend servido desde: ${clientDistPath}`);
});
