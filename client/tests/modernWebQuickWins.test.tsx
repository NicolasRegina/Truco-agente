import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import type { Card } from '@truco/core';
import { ProfileBazarModal } from '../src/components/ProfileBazarModal';
import { CardView } from '../src/components/CardView';
import { CardBackPreview } from '../src/components/BazarVisualPreviews';
import { profileService, DEFAULT_CATALOG, type PlayerProfile } from '../src/services/profileService';

const baseProfile: PlayerProfile = {
  deviceToken: 'tok-test-123',
  playerName: 'Nico',
  coins: 50,
  coinsEarnedToday: 0,
  dailyCapRemaining: 20,
  equippedTitle: 'Novato de Pulpería',
  equippedBorder: 'default',
  equippedMate: 'calabaza',
  equippedCardBack: 'clasico',
  unlockedItems: ['mate_calabaza', 'title_novato', 'border_default', 'card_clasico'],
  syncCode: 'TRUCO-ABC123',
  missions: [],
  allMissionsClaimedToday: false,
  catalog: DEFAULT_CATALOG
};

const sampleMacho: Card = {
  id: 'espada_1',
  suit: 'espada',
  value: 1,
  rank: 14,
  envidoValue: 1
};

describe('Ticket #14: Modern Web Guidance quick wins', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ignores Enter during IME composition when editing player nickname', async () => {
    const updateSpy = vi
      .spyOn(profileService, 'updatePlayerName')
      .mockResolvedValue({ success: true });

    render(<ProfileBazarModal profile={baseProfile} initialTab="profile" onClose={() => {}} />);

    fireEvent.click(screen.getByTitle('Editar apodo'));
    const input = screen.getByPlaceholderText('Ingresá tu apodo');
    fireEvent.change(input, { target: { value: 'GauchoNuevo' } });

    // Native isComposing = true
    const composingEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true
    });
    Object.defineProperty(composingEvent, 'isComposing', { value: true });
    input.dispatchEvent(composingEvent);
    expect(updateSpy).not.toHaveBeenCalled();

    // Safari fallback keyCode === 229
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(updateSpy).not.toHaveBeenCalled();

    // Committed Enter triggers save
    fireEvent.keyDown(input, { key: 'Enter', isComposing: false, keyCode: 13 });
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(updateSpy).toHaveBeenCalledWith('GauchoNuevo');
    });
  });

  it('declares explicit intrinsic width and height on card images', () => {
    const { container } = render(
      <div>
        <CardView card={sampleMacho} isFlipped themeId="gaucho" />
        <CardView card={{ ...sampleMacho, isCovered: true }} themeId="gaucho" />
        <CardView card={sampleMacho} themeId="gaucho" />
        <CardBackPreview cardId="card_clasico" />
      </div>
    );

    const imgs = container.querySelectorAll('img');
    expect(imgs.length).toBeGreaterThanOrEqual(4);
    for (const img of imgs) {
      expect(Number(img.getAttribute('width'))).toBeGreaterThan(0);
      expect(Number(img.getAttribute('height'))).toBeGreaterThan(0);
    }
  });

  it('allows mobile pinch-to-zoom in index.html viewport meta', () => {
    const htmlPath = path.resolve(__dirname, '../index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    const match = html.match(/<meta\s+name="viewport"\s+content="([^"]+)"/i);
    expect(match).not.toBeNull();
    const content = match![1];
    expect(content).not.toMatch(/user-scalable\s*=\s*no/i);
    expect(content).not.toMatch(/maximum-scale\s*=\s*1(\.0)?/i);
    expect(content).toContain('width=device-width');
  });

  it('gates animations on prefers-reduced-motion and keeps keyframes compositor-friendly', () => {
    const cssPath = path.resolve(__dirname, '../src/index.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    expect(css).toContain('@media (prefers-reduced-motion: no-preference)');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).not.toContain('will-change: transform');
    expect(css).not.toMatch(/transition\s*:\s*all\b/);

    const fanHandPath = path.resolve(__dirname, '../src/components/FanHand.tsx');
    const fanHand = fs.readFileSync(fanHandPath, 'utf8');
    expect(fanHand).not.toContain('will-change-transform');
    expect(fanHand).not.toContain('transition-all');

    const keyframeBlocks = css.match(/@keyframes\s+[\w-]+\s*\{[\s\S]*?\n\}/g) || [];
    expect(keyframeBlocks.length).toBeGreaterThanOrEqual(4);
    for (const block of keyframeBlocks) {
      expect(block).not.toMatch(/\bbox-shadow\s*:/);
      expect(block).not.toMatch(/\bfilter\s*:/);
    }
  });
});
