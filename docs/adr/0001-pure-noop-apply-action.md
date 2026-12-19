# `applyAction` como no-op puro ante acciones inválidas

`applyAction(state, action)` valida turno, fase y legalidad mediante `isValidAction(state, action)` y, ante una acción inválida, retorna `state` sin mutarlo en lugar de lanzar una excepción. Elegimos este contrato para preservar la firma pura `(GameState, GameAction) => GameState` y evitar crashes en tiempo de ejecución tanto en el servidor autoritativo como en la UI; quienes necesiten rechazar explícitamente y reportar errores al jugador (como `roomManager` o tests) consultan `isValidAction` antes de aplicar la acción.
