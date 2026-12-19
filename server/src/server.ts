import { initDatabase, closeDatabase } from './db';
import { createAppServer, createGracefulShutdown, clientDistPath } from './app';

// Initialize SQLite database
initDatabase();

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;
const app = createAppServer();

const gracefulShutdown = createGracefulShutdown(app, {
  closeDb: closeDatabase,
  exit: (code) => process.exit(code),
  timeoutMs: 5000
});

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

app.server.listen(PORT, () => {
  console.log(`[Truco Server] Authoritative WebSocket & SQLite server running on port ${PORT}`);
  console.log(`[Truco Server] Frontend servido desde: ${clientDistPath}`);
});
