import { Card } from '../types';
import { calculateEnvido } from '../envido';
import { createDeck } from '../card';

export interface EnvidoOdds {
  myValue: number;
  winProbability: number; // 0 to 1
  tieProbability: number;
  lossProbability: number;
}

export function estimateEnvidoOdds(
  myCards: Card[],
  opponentVisibleCards: Card[] = [],
  isMano: boolean = false,
  rng: () => number = Math.random
): EnvidoOdds {
  const myValue = calculateEnvido(myCards);
  const visibleOpp = opponentVisibleCards.filter(c => !c.isCovered).slice(0, 3);
  const knownCards = new Set([...myCards, ...visibleOpp].map(c => c.id));
  const remainingDeck = createDeck().filter(c => !knownCards.has(c.id));
  const needed = Math.max(0, 3 - visibleOpp.length);
  const drawCount = Math.min(needed, remainingDeck.length);

  if (drawCount === 0) {
    const oppValue = calculateEnvido(visibleOpp);
    if (myValue > oppValue) {
      return { myValue, winProbability: 1, tieProbability: 0, lossProbability: 0 };
    }
    if (myValue < oppValue) {
      return { myValue, winProbability: 0, tieProbability: 0, lossProbability: 1 };
    }
    return {
      myValue,
      winProbability: isMano ? 1 : 0,
      tieProbability: 1,
      lossProbability: isMano ? 0 : 1
    };
  }

  // Fast Monte Carlo sampling (500 random completions of opponent's 3-card hand)
  const SAMPLES = 500;
  let wins = 0;
  let ties = 0;
  let losses = 0;

  for (let s = 0; s < SAMPLES; s++) {
    const pool = remainingDeck.slice();
    const sampled: Card[] = [];

    for (let k = 0; k < drawCount; k++) {
      const remaining = pool.length - k;
      const offset = Math.min(remaining - 1, Math.max(0, Math.floor(rng() * remaining)));
      const pick = k + offset;
      const tmp = pool[k];
      pool[k] = pool[pick];
      pool[pick] = tmp;
      sampled.push(pool[k]);
    }

    const opponentCards = [...visibleOpp, ...sampled];
    const oppValue = calculateEnvido(opponentCards);

    if (myValue > oppValue) {
      wins++;
    } else if (myValue < oppValue) {
      losses++;
    } else {
      ties++;
      if (isMano) {
        wins++;
      } else {
        losses++;
      }
    }
  }

  return {
    myValue,
    winProbability: wins / SAMPLES,
    tieProbability: ties / SAMPLES,
    lossProbability: losses / SAMPLES
  };
}
