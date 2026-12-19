# Truco Argentino

Juego de naipes españoles de 40 cartas en modalidad 1v1, disputado en manos de hasta tres bazas hasta alcanzar 15 o 30 puntos.

## Partida y Estructura

**Partida**:
Encuentro completo entre dos jugadores hasta que uno alcanza el puntaje objetivo (15 o 30 puntos).
_Avoid_: Juego, match

**Mano (ronda)**:
Cada reparto de 3 cartas por jugador, compuesto por hasta tres bazas y sus cantos asociados.
_Avoid_: Ronda, turno

**Mano (jugador)**:
El jugador que inicia la mano y desempata a favor en empates de Envido, Flor y parda total. Alterna entre ambos jugadores en cada mano.
_Avoid_: Jugador 1, primer jugador

**Pie**:
El jugador que responde en segundo lugar en la primera baza de la mano.
_Avoid_: Jugador 2, segundo jugador

**Baza**:
Cada uno de los hasta tres cruces de una carta por jugador dentro de una mano.
_Avoid_: Trick, vuelta, jugada

**Parda**:
Empate en el valor jerárquico de las dos cartas jugadas en una misma baza.
_Avoid_: Empate, tie

**Malas**:
Primera mitad del marcador de una partida (hasta 15 puntos inclusive en partidas a 30, o hasta 7 inclusive en partidas a 15).
_Avoid_: Primera mitad

**Buenas**:
Segunda mitad del marcador de una partida, alcanzada en cuanto al menos un jugador supera las Malas.
_Avoid_: Segunda mitad

## Cantos y Tantos

**Envido**:
Apuesta de tantos disputada únicamente en la primera baza antes de aceptar Truco, calculada como 20 más las dos cartas más altas del mismo palo (o el valor de la carta más alta si son de palos distintos; figuras valen 0).
_Avoid_: Tantos

**Falta Envido**:
Máximo escalón del Envido. En Malas otorga la partida completa; en Buenas otorga los puntos que le faltan al puntero para ganar la partida.
_Avoid_: Resto del Envido

**Flor**:
Canto disponible cuando la partida se juega Con Flor y un jugador recibe tres cartas del mismo palo; anula el Envido, tiene prioridad sobre el Truco en primera baza y suma 20 más el valor de las tres cartas (máximo 38). Vale 3 puntos si el rival no tiene Flor; si ambos tienen Flor, "Me achico" otorga 3 puntos y "Con Flor quiero" disputa 4 puntos.
_Avoid_: Flor de dos cartas

**Contraflor**:
Escalón superior frente a una Flor rival cuando ambos jugadores tienen Flor; vale 6 puntos si se acepta y 4 si se rechaza.
_Avoid_: Re-flor

**Contraflor al Resto**:
Máximo escalón de la Flor; si se acepta disputa los mismos puntos que la Falta Envido (el resto), y si se rechaza otorga 4 puntos (directa desde Flor) o 6 puntos (tras Contraflor).
_Avoid_: Flor al resto

**Truco**:
Apuesta por ganar la mano (al mejor de tres bazas), escalable a Retruco y Vale Cuatro.
_Avoid_: Apuesta de mano

## Jugadas

**Carta tapada**:
Carta jugada boca abajo ("ir al bulto") que pierde automáticamente la baza sin revelar su identidad; solo permitida en segunda o tercera baza, o en primera una vez resueltos Envido y Flor.
_Avoid_: Carta oculta, al bulto

**Irse al mazo**:
Rendición inmediata de la mano actual, otorgando al rival los puntos correspondientes a la mano y a los cantos pendientes o sin resolver.
_Avoid_: Fold, abandonar mano

## Salas y Sesiones

**Partida pública**:
Partida en línea emparejada automáticamente entre dos jugadores; es la única modalidad de juego que otorga monedas y progreso en misiones diarias del perfil.
_Avoid_: Matchmaking, partida ranked

**Sala privada**:
Partida en línea creada con un código de invitación para jugar con un rival conocido; no otorga monedas ni progreso en misiones diarias.
_Avoid_: Sala amistosa, custom room

**Abandono**:
Salida voluntaria de un jugador durante una partida en línea en curso, que adjudica la victoria inmediata al rival.
_Avoid_: Quit, leave

**Desconexión**:
Pérdida involuntaria de conexión de un jugador en una partida en línea en curso, que pausa el reloj y otorga un período de gracia de 15 segundos para reconectar antes de adjudicar la partida al rival.
_Avoid_: Drop, timeout de red
