import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import type { Card } from '@truco/core';
import { ConfirmModal } from '../src/components/ConfirmModal';
import { StatsModal } from '../src/components/StatsModal';
import { RulesModal } from '../src/components/RulesModal';
import { MatchmakingModal } from '../src/components/MatchmakingModal';
import { ProfileBazarModal } from '../src/components/ProfileBazarModal';
import { CardView } from '../src/components/CardView';
import { App } from '../src/App';
import { DEFAULT_CATALOG, type PlayerProfile } from '../src/services/profileService';
import type { PlayerStats } from '../src/services/statsService';

const sampleStats: PlayerStats = {
  gamesPlayed: 12,
  gamesWon: 8,
  gamesLost: 4,
  faltaEnvidoWon: 2,
  currentStreak: 3,
  maxStreak: 5
};

const sampleProfile: PlayerProfile = {
  deviceToken: 'tok-dialog-test',
  playerName: 'Nico',
  coins: 40,
  coinsEarnedToday: 0,
  dailyCapRemaining: 20,
  equippedTitle: 'Novato de Pulpería',
  equippedBorder: 'default',
  equippedMate: 'calabaza',
  equippedCardBack: 'clasico',
  unlockedItems: ['mate_calabaza', 'title_novato', 'border_default', 'card_clasico'],
  syncCode: 'TRUCO-XYZ789',
  missions: [],
  allMissionsClaimedToday: false,
  catalog: DEFAULT_CATALOG
};

const macho: Card = { id: 'espada_1', suit: 'espada', value: 1, rank: 14, envidoValue: 1 };
const cuatroCopa: Card = { id: 'copa_4', suit: 'copa', value: 4, rank: 1, envidoValue: 4 };

describe('Ticket #18: native <dialog>, keyboard-accessible cards, focus and labels', () => {
  it('ConfirmModal uses native <dialog> without redundant ARIA, focuses safe action, and ignores outside clicks', () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    const { container } = render(
      <ConfirmModal
        title="¿Abandonar la partida?"
        message="Perderás el encuentro."
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );

    const dialog = container.querySelector('dialog');
    expect(dialog).not.toBeNull();
    expect(dialog).toHaveAttribute('open');
    expect(dialog).not.toHaveAttribute('role');
    expect(dialog).not.toHaveAttribute('aria-modal');
    expect(dialog).toHaveAttribute('closedby', 'closerequest');

    // Initial focus lands on the safe action via native HTML autofocus attribute
    const safeButton = screen.getByRole('button', { name: 'Continuar Jugando' });
    expect(safeButton).toHaveAttribute('autofocus');
    expect(safeButton).toHaveFocus();

    // Outside click does NOT dismiss confirmation modal
    dialog!.getBoundingClientRect = () =>
      ({ left: 100, top: 100, right: 400, bottom: 300, width: 300, height: 200 } as DOMRect);
    dialog!.dispatchEvent(new MouseEvent('pointerdown', { clientX: 10, clientY: 10, bubbles: true }));
    dialog!.dispatchEvent(new MouseEvent('pointerup', { clientX: 10, clientY: 10, bubbles: true }));
    expect(onCancel).not.toHaveBeenCalled();

    // Native close (Esc) dismisses
    dialog!.close();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('informational modals (StatsModal, RulesModal) support light-dismiss outside click and Esc', () => {
    const onCloseStats = vi.fn();
    const { container: statsContainer, unmount } = render(
      <StatsModal stats={sampleStats} onClose={onCloseStats} />
    );

    const statsDialog = statsContainer.querySelector('dialog')!;
    expect(statsDialog).toHaveAttribute('open');
    expect(statsDialog).toHaveAttribute('closedby', 'any');
    statsDialog.getBoundingClientRect = () =>
      ({ left: 100, top: 100, right: 400, bottom: 300, width: 300, height: 200 } as DOMRect);

    // Inside click must NOT close
    statsDialog.dispatchEvent(new MouseEvent('pointerdown', { clientX: 200, clientY: 200, bubbles: true }));
    statsDialog.dispatchEvent(new MouseEvent('pointerup', { clientX: 200, clientY: 200, bubbles: true }));
    expect(onCloseStats).not.toHaveBeenCalled();

    // Overflowing child click outside dialog bounds (e.target !== dialog) must NOT close
    const innerButton = screen.getByRole('button', { name: 'Entendido' });
    innerButton.dispatchEvent(new MouseEvent('pointerdown', { clientX: 20, clientY: 20, bubbles: true }));
    innerButton.dispatchEvent(new MouseEvent('pointerup', { clientX: 20, clientY: 20, bubbles: true }));
    expect(onCloseStats).not.toHaveBeenCalled();

    // Outside press + release directly on dialog backdrop closes via fallback
    statsDialog.dispatchEvent(new MouseEvent('pointerdown', { clientX: 20, clientY: 20, bubbles: true }));
    statsDialog.dispatchEvent(new MouseEvent('pointerup', { clientX: 20, clientY: 20, bubbles: true }));
    expect(onCloseStats).toHaveBeenCalledTimes(1);
    unmount();

    const onCloseRules = vi.fn();
    const { container: rulesContainer } = render(<RulesModal onClose={onCloseRules} />);
    const rulesDialog = rulesContainer.querySelector('dialog')!;
    expect(rulesDialog).toHaveAttribute('closedby', 'any');
    rulesDialog.close();
    expect(onCloseRules).toHaveBeenCalledTimes(1);
  });

  it('ProfileBazarModal renders native <dialog> with labeled nickname and sync code inputs', () => {
    const { container } = render(
      <ProfileBazarModal profile={sampleProfile} initialTab="profile" onClose={() => {}} />
    );

    expect(container.querySelector('dialog')).toHaveAttribute('open');
    expect(screen.getByLabelText(/código generado/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Editar apodo'));
    expect(screen.getByLabelText(/apodo de jugador/i)).toBeInTheDocument();
  });

  it('MatchmakingModal uses non-light-dismiss native <dialog> and ThemeStoreModal is deleted', () => {
    const onCancel = vi.fn();
    const { container } = render(
      <MatchmakingModal
        playerName="Nico"
        config={{ maxScore: 30, withFlor: false }}
        onCancel={onCancel}
      />
    );
    const dialog = container.querySelector('dialog')!;
    expect(dialog).toHaveAttribute('closedby', 'closerequest');
    fireEvent.click(screen.getByRole('button', { name: /cancelar búsqueda/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    const orphanPath = path.resolve(__dirname, '../src/components/ThemeStoreModal.tsx');
    expect(fs.existsSync(orphanPath)).toBe(false);
  });

  it('CardView renders playable cards as keyboard-operable native buttons and non-playable cards as non-buttons', () => {
    const onPlayMacho = vi.fn();
    const onPlayCuatro = vi.fn();

    render(
      <div>
        <CardView card={macho} isPlayable onClick={onPlayMacho} themeId="gaucho" />
        <CardView card={cuatroCopa} isPlayable onClick={onPlayCuatro} themeId="gaucho" />
        <CardView card={cuatroCopa} isPlayable={false} themeId="gaucho" />
      </div>
    );

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(2);
    const machoBtn = screen.getByRole('button', { name: 'Jugar 1 de espada' });
    const cuatroBtn = screen.getByRole('button', { name: 'Jugar 4 de copa' });
    expect(machoBtn).toHaveAttribute('type', 'button');
    expect(cuatroBtn).toHaveAttribute('type', 'button');
    machoBtn.focus();
    expect(machoBtn).toHaveFocus();
    fireEvent.click(machoBtn);
    fireEvent.click(cuatroBtn);
    expect(onPlayMacho).toHaveBeenCalledTimes(1);
    expect(onPlayCuatro).toHaveBeenCalledTimes(1);
  });

  it('App invite modal renders native <dialog> with closerequest and labeled nickname input', () => {
    window.history.replaceState({}, '', '/?room=ABC123');
    try {
      const { container } = render(<App />);
      const dialog = container.querySelector('dialog');
      expect(dialog).not.toBeNull();
      expect(dialog).toHaveAttribute('open');
      expect(dialog).toHaveAttribute('closedby', 'closerequest');
      expect(screen.getByLabelText(/tu apodo para la mesa/i)).toBeInTheDocument();
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('removes all bare focus:outline-none usages from client/src', () => {
    const srcDir = path.resolve(__dirname, '../src');
    const walk = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(full));
        else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
      }
      return files;
    };

    for (const file of walk(srcDir)) {
      expect(fs.readFileSync(file, 'utf8'), `focus:outline-none in ${file}`).not.toContain('focus:outline-none');
    }
  });
});
