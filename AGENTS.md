# Truco Argentino (`truco-agente`)

Monorepo con npm workspaces (`core`, `server`, `client`) para un juego de Truco Argentino 1v1 (offline contra bot y online en tiempo real por WebSockets).

## Estructura del proyecto

- `core/` (`@truco/core`): motor de reglas (`trucoStateMachine.ts`, `card.ts`, `envido.ts`, `flor.ts`), tipos e IA (`ai/`). Tests con Vitest en `core/tests/`.
- `server/` (`@truco/server`): servidor HTTP + WebSocket autoritativo (`server.ts`, `app.ts`, `staticServer.ts`, `roomManager.ts`, `socketHandler.ts`, `cryptoTokens.ts`), persistencia SQLite (`db.ts`) y perfiles/misiones/tienda (`profileService.ts`, `missionsPool.ts`).
- `client/` (`@truco/client`): frontend React 19 + Vite + Tailwind CSS (`components/`, `hooks/`, `services/`, `themes/`, `utils/`).
- `DESIGN.md`: sistema de diseño visual (`npm run lint:design`).

## Comandos

- Tests (core, server, client): `npm test`
- Build completo: `npm run build`
- Type-check: `npx tsc -p core/tsconfig.json --noEmit`, `npx tsc -p server/tsconfig.json --noEmit`, `npx tsc -p client/tsconfig.json --noEmit`
- Desarrollo: `npm run dev:server` y `npm run dev:client`

## Soporte de navegadores

**Browser Support:** Baseline Widely Available sin polyfills externos; usar degradación progresiva o fallbacks livianos (<= 20 líneas) para mejoras como `closedby` y `overscroll-behavior: contain`.

## Agent skills

### Issue tracker

GitHub Issues in `NicolasRegina/Truco-agente` via `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context (`CONTEXT.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
