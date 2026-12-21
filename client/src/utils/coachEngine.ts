import {
  ActionType,
  calculateEnvido,
  calculateFlorValue,
  Card,
  GameState,
  getAvailableActions,
  hasFlor,
  PlayerId
} from '@truco/core';

export interface CoachAdvice {
  recommendedAction?: ActionType;
  recommendedCardId?: string;
  badge: string;
  title: string;
  explanation: string;
}

function isCoveredOpponentCard(played?: { card: Card; isCovered?: boolean }): boolean {
  if (!played) return false;
  return Boolean(
    played.isCovered ||
      played.card.isCovered ||
      played.card.id?.startsWith('hidden') ||
      (played.card.suit as string) === 'hidden'
  );
}

function formatCardLabel(card: Card): string {
  const suitName = card.suit.charAt(0).toUpperCase() + card.suit.slice(1);
  return `${card.value} de ${suitName}`;
}

function validateAdvice(
  advice: CoachAdvice | null,
  availableActions: ActionType[],
  hand: Card[]
): CoachAdvice | null {
  if (!advice) return null;

  if (advice.recommendedAction && !availableActions.includes(advice.recommendedAction)) {
    return null;
  }

  if (advice.recommendedCardId) {
    if (!availableActions.includes('PLAY_CARD')) return null;
    if (!hand.some(c => c.id === advice.recommendedCardId)) return null;
  }

  return advice;
}

export function getCoachAdvice(state: GameState, player: PlayerId): CoachAdvice | null {
  if (state.phase === 'hand_ended' || state.phase === 'match_ended') return null;
  if (state.turn !== player) return null;

  const availableActions = getAvailableActions(state, player);
  if (availableActions.length === 0) return null;

  const hand = state.hands[player] || [];
  // If player's hand contains hidden placeholder cards, coach cannot advise
  if (hand.some(c => c.id?.startsWith('hidden'))) return null;

  const allPlayerCards = hand.concat(state.playedCards[player] || []);
  const envidoPts = calculateEnvido(allPlayerCards);
  const playerHasFlor = state.config.withFlor && hasFlor(allPlayerCards);
  const florPts = playerHasFlor ? calculateFlorValue(allPlayerCards) : 0;

  let advice: CoachAdvice | null = null;

  // 1. Flor is pending (Opponent called Flor / Contraflor / Contraflor al Resto)
  if (state.phase === 'flor_pending') {
    if (!playerHasFlor) return null;
    const lastCall = state.flor.history[state.flor.history.length - 1] ?? state.flor.currentCall;

    if (lastCall === 'contraflor_al_resto') {
      advice =
        florPts >= 33
          ? {
              recommendedAction: 'QUIERO',
              badge: 'Flor Alta',
              title: '¡Con Flor quiero!',
              explanation: `Tenés ${florPts} de Flor. Es un puntaje muy fuerte para pelear la Contraflor al Resto.`
            }
          : {
              recommendedAction: 'NO_QUIERO',
              badge: 'Cuidar Puntos',
              title: 'Me achico',
              explanation: `Con ${florPts} de Flor es arriesgado aceptar una Contraflor al Resto.`
            };
    } else if (lastCall === 'contraflor') {
      if (florPts >= 34 && availableActions.includes('CALL_CONTRAFLOR_AL_RESTO')) {
        advice = {
          recommendedAction: 'CALL_CONTRAFLOR_AL_RESTO',
          badge: 'Flor Imponente',
          title: '¡Contraflor al Resto!',
          explanation: `Tenés ${florPts} de Flor. Es momento de redoblar al máximo.`
        };
      } else if (florPts >= 29) {
        advice = {
          recommendedAction: 'QUIERO',
          badge: 'Buena Flor',
          title: '¡Con Flor quiero!',
          explanation: `Con ${florPts} de Flor tenés buenas chances de ganar la Contraflor.`
        };
      } else {
        advice = {
          recommendedAction: 'NO_QUIERO',
          badge: 'Prudencia',
          title: 'Me achico',
          explanation: `Con ${florPts} de Flor conviene cuidar puntos antes de arriesgar 6.`
        };
      }
    } else {
      if (florPts >= 35 && availableActions.includes('CALL_CONTRAFLOR_AL_RESTO')) {
        advice = {
          recommendedAction: 'CALL_CONTRAFLOR_AL_RESTO',
          badge: 'Flor Máxima',
          title: '¡Contraflor al Resto!',
          explanation: `Tenés ${florPts} de Flor. Aprovechá para jugar el resto.`
        };
      } else if (florPts >= 31 && availableActions.includes('CALL_CONTRAFLOR')) {
        advice = {
          recommendedAction: 'CALL_CONTRAFLOR',
          badge: 'Redoblar Flor',
          title: '¡Contraflor!',
          explanation: `Tenés ${florPts} de Flor. Subí la apuesta frente a la Flor rival.`
        };
      } else if (florPts >= 26) {
        advice = {
          recommendedAction: 'QUIERO',
          badge: 'Flor Pareja',
          title: '¡Con Flor quiero!',
          explanation: `Con ${florPts} de Flor vale la pena disputar los puntos.`
        };
      } else {
        advice = {
          recommendedAction: 'NO_QUIERO',
          badge: 'Flor Baja',
          title: 'Me achico',
          explanation: `Con ${florPts} de Flor conviene achicarse y ceder solo 3 puntos.`
        };
      }
    }
  }

  // 2. Envido is pending (Opponent called Envido / Real Envido / Falta Envido)
  else if (state.phase === 'envido_pending') {
    const currentCall = state.envido.currentCall;
    const history = state.envido.history;
    const lastCall = history[history.length - 1];

    if (playerHasFlor && availableActions.includes('CALL_FLOR')) {
      advice = {
        recommendedAction: 'CALL_FLOR',
        badge: 'La Flor va primero',
        title: '¡Cantá Flor!',
        explanation: 'La Flor anula el Envido y pone tu canto por delante en esta mano.'
      };
    } else if (lastCall === 'falta_envido' || currentCall === 'falta_envido') {
      advice =
        envidoPts >= 31
          ? {
              recommendedAction: 'QUIERO',
              badge: 'Gran Envido',
              title: '¡Quiero!',
              explanation: `Tenés ${envidoPts} de Envido. Es un puntaje muy alto para pelear la Falta Envido.`
            }
          : {
              recommendedAction: 'NO_QUIERO',
              badge: 'Prudencia',
              title: 'No Quiero',
              explanation: `Con ${envidoPts} puntos es arriesgado aceptar la Falta Envido.`
            };
    } else if (lastCall === 'real_envido' || currentCall === 'real_envido') {
      advice =
        envidoPts >= 29
          ? {
              recommendedAction: 'QUIERO',
              badge: 'Buen Envido',
              title: '¡Quiero!',
              explanation: `Con ${envidoPts} puntos tenés excelentes chances de ganar el Real Envido.`
            }
          : {
              recommendedAction: 'NO_QUIERO',
              badge: 'Cuidar Puntos',
              title: 'No Quiero',
              explanation: `Con ${envidoPts} puntos es preferible no arriesgar 3 puntos.`
            };
    } else if (envidoPts >= 32 && availableActions.includes('CALL_REAL_ENVIDO')) {
      advice = {
        recommendedAction: 'CALL_REAL_ENVIDO',
        badge: 'Redoblar',
        title: '¡Real Envido!',
        explanation: `Tenés un excelente Envido (${envidoPts} pts). ¡Aumentá la apuesta a Real Envido!`
      };
    } else if (envidoPts >= 27) {
      advice = {
        recommendedAction: 'QUIERO',
        badge: 'Buen Envido',
        title: '¡Quiero!',
        explanation: `Tenés ${envidoPts} puntos. Son buenos puntos para aceptar el Envido.`
      };
    } else {
      advice = {
        recommendedAction: 'NO_QUIERO',
        badge: 'Envido Bajo',
        title: 'No Quiero',
        explanation: `Tenés solo ${envidoPts} puntos. Mejor no arriesgar puntos de Envido.`
      };
    }
  }

  // 3. Truco is pending (Opponent called Truco / Retruco / Vale Cuatro)
  else if (state.phase === 'truco_pending') {
    const lostFirstTrick =
      Boolean(state.tricks[0]?.winner) &&
      state.tricks[0]?.winner !== player &&
      state.tricks[0]?.winner !== 'parda';

    if (playerHasFlor && availableActions.includes('CALL_FLOR')) {
      advice = {
        recommendedAction: 'CALL_FLOR',
        badge: 'La Flor va primero',
        title: '¡Cantá Flor!',
        explanation: 'Por ley del Truco, la Flor tiene prioridad sobre el canto rival en la primera baza.'
      };
    } else if (envidoPts >= 28 && availableActions.includes('CALL_ENVIDO')) {
      advice = {
        recommendedAction: 'CALL_ENVIDO',
        badge: 'El Envido va primero',
        title: '¡Cantá Envido!',
        explanation: `Por ley del Truco, el Envido va antes. Tenés ${envidoPts} de Envido para aprovechar.`
      };
    } else if (lostFirstTrick) {
      advice = {
        recommendedAction: 'NO_QUIERO',
        badge: 'Cuidar Puntos',
        title: 'No Quiero',
        explanation: 'Perdiste la primera baza. Evaluá si conviene cuidar los puntos antes de seguir.'
      };
    } else {
      advice = {
        recommendedAction: 'QUIERO',
        badge: 'Pelea la Mano',
        title: 'Quiero',
        explanation: 'La mano está abierta, confiá en tus cartas.'
      };
    }
  }

  // 4. Normal turn (waiting_action: can play card, call Envido, Flor or Truco)
  else if (state.phase === 'waiting_action') {
    // A) In first baza, suggest Flor or Envido before playing a card
    if (state.currentTrickIndex === 0 && !state.envido.isResolved && state.envido.history.length === 0) {
      if (playerHasFlor && availableActions.includes('CALL_FLOR')) {
        advice = {
          recommendedAction: 'CALL_FLOR',
          badge: '¡Flor Criolla!',
          title: '¡Cantá Flor!',
          explanation: 'Tenés tres cartas del mismo palo. ¡Cantá Flor antes de tirar carta!'
        };
      } else if (envidoPts >= 28 && availableActions.includes('CALL_ENVIDO')) {
        advice = {
          recommendedAction: 'CALL_ENVIDO',
          badge: 'Buen Envido',
          title: '¡Cantá Envido primero!',
          explanation: `Tenés ${envidoPts} puntos de Envido. Si tirás carta sin cantar, perdés la oportunidad.`
        };
      }
    }

    if (!advice && (hand.length === 0 || !availableActions.includes('PLAY_CARD'))) {
      return null;
    }

    // B) Card recommendation
    if (!advice) {
      const currentTrick = state.tricks[state.currentTrickIndex];
      const opponentPlayed = currentTrick?.cards.find(c => c.player !== player);
      const sortedCards = hand.toSorted((a, b) => a.rank - b.rank);

      // Case B1: Opponent already played a card in this baza
      if (opponentPlayed) {
        if (isCoveredOpponentCard(opponentPlayed)) {
          const lowestCard = sortedCards[0];
          advice = {
            recommendedCardId: lowestCard.id,
            badge: 'Ganar Baza',
            title: `Superá la carta tapada con el ${formatCardLabel(lowestCard)}`,
            explanation: 'El rival jugó una carta tapada y pierde la baza automáticamente; ganala con tu carta más baja.'
          };
        } else {
          const opponentCard = opponentPlayed.card;
          const winningCard = sortedCards.find(c => c.rank > opponentCard.rank);
          const tieCard = sortedCards.find(c => c.rank === opponentCard.rank);

          if (winningCard) {
            if (state.currentTrickIndex === 2) {
              advice = {
                recommendedCardId: winningCard.id,
                badge: 'Definir Mano',
                title: `¡Matá con el ${formatCardLabel(winningCard)}!`,
                explanation: `Superás el ${formatCardLabel(opponentCard)} del rival y te llevás la mano definitiva.`
              };
            } else {
              advice = {
                recommendedCardId: winningCard.id,
                badge: 'Ganar Baza',
                title: `Matá con el ${formatCardLabel(winningCard)}`,
                explanation: `Jugá tu ${formatCardLabel(winningCard)} para superar el ${formatCardLabel(opponentCard)} del rival con la carta más justa.`
              };
            }
          } else if (tieCard && state.currentTrickIndex === 0) {
            advice = {
              recommendedCardId: tieCard.id,
              badge: 'Pardar',
              title: `Empardá con el ${formatCardLabel(tieCard)}`,
              explanation: 'Pardar la primera baza beneficia a quien es mano para definir en segunda.'
            };
          } else {
            const lowestCard = sortedCards[0];
            if (state.currentTrickIndex === 2) {
              advice = {
                recommendedCardId: lowestCard.id,
                badge: 'Última Carta',
                title: `Jugá el ${formatCardLabel(lowestCard)}`,
                explanation: `No alcanza para superar el ${formatCardLabel(opponentCard)} del rival. Es tu última carta para cerrar la mano.`
              };
            } else if (sortedCards.length > 1) {
              advice = {
                recommendedCardId: lowestCard.id,
                badge: 'Descarte',
                title: `Quemá el ${formatCardLabel(lowestCard)}`,
                explanation: `No podés matar el ${formatCardLabel(opponentCard)}. Tirale tu carta más baja y guardate las mejores para después.`
              };
            } else {
              advice = {
                recommendedCardId: lowestCard.id,
                badge: 'Completar Baza',
                title: `Tirá el ${formatCardLabel(lowestCard)}`,
                explanation: `No podés matar el ${formatCardLabel(opponentCard)}. Jugá tu carta para completar la baza.`
              };
            }
          }
        }
      }

      // Case B2: Player is leading this baza
      else if (state.currentTrickIndex === 0) {
        const highestCard = sortedCards[sortedCards.length - 1];
        if (sortedCards.length >= 2 && sortedCards[1].rank >= 9) {
          const midCard = sortedCards[1];
          advice = {
            recommendedCardId: midCard.id,
            badge: 'Salida Estratégica',
            title: `Salí con el ${formatCardLabel(midCard)}`,
            explanation: `Iniciá la baza con el ${formatCardLabel(midCard)} para sondear al rival sin quemar tu carta más alta.`
          };
        } else {
          advice = {
            recommendedCardId: highestCard.id,
            badge: 'Asegurar Primera',
            title: `Salí con el ${formatCardLabel(highestCard)}`,
            explanation: 'En el Truco, "primera baza vale doble". Buscá ganar la primera.'
          };
        }
      } else if (state.currentTrickIndex === 1) {
        const wonTrick0 = state.tricks[0]?.winner === player;
        const highestCard = sortedCards[sortedCards.length - 1];
        advice = wonTrick0
          ? {
              recommendedCardId: highestCard.id,
              badge: 'Definir Mano',
              title: `¡Rematá con el ${formatCardLabel(highestCard)}!`,
              explanation: 'Ganaste la primera baza. Si ganás esta, te llevás los puntos de la mano.'
            }
          : {
              recommendedCardId: highestCard.id,
              badge: 'Obligado a Ganar',
              title: `Tirá tu mejor carta (${formatCardLabel(highestCard)})`,
              explanation: 'Tenés que ganar esta baza sí o sí para forzar la tercera.'
            };
      } else {
        const finalCard = sortedCards[0];
        advice = {
          recommendedCardId: finalCard.id,
          badge: 'Definición Final',
          title: `Tirá el ${formatCardLabel(finalCard)}`,
          explanation: '¡Todo se define en esta baza! Tirá tu última carta con fe.'
        };
      }
    }
  }

  return validateAdvice(advice, availableActions, hand);
}
