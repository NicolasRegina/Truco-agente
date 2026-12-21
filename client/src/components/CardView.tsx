import React from 'react';
import { Card, CardValue } from '@truco/core';
import { ThemeId } from '../themes/types';
import { getTheme } from '../themes/themeRegistry';
import { SpanishCardRenderer } from './SpanishCardRenderer';
import { profileService } from '../services/profileService';

interface CardViewProps {
  card?: Card;
  isFlipped?: boolean;
  isPlayable?: boolean;
  onClick?: () => void;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  selected?: boolean;
  themeId?: ThemeId;
  cardBackId?: string;
}

// Registry of available illustrated card images by theme
const ALL_SPANISH_CARDS = [
  'basto_1', 'basto_2', 'basto_3', 'basto_4', 'basto_5', 'basto_6', 'basto_7', 'basto_10', 'basto_11', 'basto_12',
  'copa_1', 'copa_2', 'copa_3', 'copa_4', 'copa_5', 'copa_6', 'copa_7', 'copa_10', 'copa_11', 'copa_12',
  'espada_1', 'espada_2', 'espada_3', 'espada_4', 'espada_5', 'espada_6', 'espada_7', 'espada_10', 'espada_11', 'espada_12',
  'oro_1', 'oro_2', 'oro_3', 'oro_4', 'oro_5', 'oro_6', 'oro_7', 'oro_10', 'oro_11', 'oro_12'
];

const THEME_CARD_IMAGES: Record<string, string[]> = {
  gaucho: ALL_SPANISH_CARDS
};

// Preload function to pre-cache card images in browser memory
export const preloadCardImages = (themeId: string = 'gaucho', cardKeys?: string[]) => {
  if (typeof window === 'undefined') return;
  const keys = cardKeys || ALL_SPANISH_CARDS;
  keys.forEach(k => {
    const img = new Image();
    img.src = `/themes/${themeId}/cards/${k}.jpg`;
  });
};

export const CardView: React.FC<CardViewProps> = ({
  card,
  isFlipped = false,
  isPlayable = false,
  onClick,
  size = 'md',
  className = '',
  selected = false,
  themeId = 'gaucho',
  cardBackId
}) => {
  const currentTheme = getTheme(themeId);
  const rawBack = cardBackId || profileService.getCached()?.equippedCardBack || 'clasico';
  const equippedBack = rawBack.replace('card_', '');
  const cardBackSrc = `/card_backs/card_${equippedBack}.jpg`;

  const sizeClasses = {
    sm: 'w-11 h-[68px] sm:w-14 sm:h-[86px] text-[8px] sm:text-xs rounded-md',
    md: 'w-[68px] h-[102px] sm:w-[96px] sm:h-[144px] text-xs sm:text-sm rounded-lg',
    lg: 'w-20 h-[120px] sm:w-28 sm:h-42 text-sm sm:text-base rounded-xl'
  }[size];

  // Render card back (flipped, hidden or covered/tapada)
  if (isFlipped || !card || card.id === 'hidden_card' || card.id.startsWith('hidden') || card.isCovered) {
    return (
      <div
        className={`${sizeClasses} rounded-lg sm:rounded-xl overflow-hidden border-2 border-amber-500/80 shadow-card flex items-center justify-center relative select-none transition-transform duration-200 bg-stone-900 ${className}`}
      >
        <img
          src={cardBackSrc}
          onError={(e) => {
            // Fallback to default classic card back
            (e.target as HTMLImageElement).src = '/card_backs/card_clasico.jpg';
          }}
          alt="Dorso de Carta"
          width={96}
          height={144}
          decoding="async"
          style={{ transform: 'scale(1.04)' }}
          className="w-full h-full object-cover card-img-crisp pointer-events-none select-none"
        />
        {card?.isCovered && (
          <div className="absolute inset-0 bg-black/75 flex items-center justify-center">
            <span className="text-[8px] font-black text-amber-300 bg-black/90 px-2 py-0.5 rounded border border-amber-500/80 uppercase tracking-wider">
              Tapada
            </span>
          </div>
        )}
      </div>
    );
  }

  // Trump highlights
  const isMacho = card.value === 1 && card.suit === 'espada';
  const isHembra = card.value === 1 && card.suit === 'basto';
  const isSieteEspada = card.value === 7 && card.suit === 'espada';
  const isSieteOro = card.value === 7 && card.suit === 'oro';
  const isTopTrump = isMacho || isHembra || isSieteEspada || isSieteOro;

  const cardLabel = `${card.value} de ${card.suit}${selected ? ' (carta tapada)' : ''}`;
  const playableFocusClasses =
    'cursor-pointer hover:-translate-y-3 hover:shadow-card-hover active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300';

  // Check if this card has an image in the theme folder: /themes/<themeId>/cards/<suit>_<val>.jpg
  const cardKey = `${card.suit}_${card.value}`;
  const hasThemedImage = THEME_CARD_IMAGES[themeId]?.includes(cardKey);

  if (hasThemedImage) {
    const imagePath = `/themes/${themeId}/cards/${cardKey}.jpg`;
    const sharedClass = `
          ${sizeClasses}
          p-0 rounded-lg sm:rounded-xl overflow-hidden border-2 transform-gpu
          ${isTopTrump ? 'border-amber-400 ring-2 ring-amber-400/80 shadow-2xl' : 'border-stone-800 shadow-card'}
          ${isPlayable ? playableFocusClasses : ''}
          ${selected ? '-translate-y-4 ring-4 ring-amber-400' : ''}
          relative select-none transition-transform duration-200 bg-[#f5ede0]
          ${className}
        `;
    const imgContent = (
      <img
        src={imagePath}
        alt={cardLabel}
        width={96}
        height={144}
        loading="eager"
        decoding="async"
        style={{ transform: 'scale(1.08)' }}
        className="w-full h-full object-cover card-img-crisp pointer-events-none select-none"
      />
    );

    if (isPlayable) {
      return (
        <button
          type="button"
          onClick={onClick}
          aria-label={`Jugar ${cardLabel}`}
          className={sharedClass}
        >
          {imgContent}
        </button>
      );
    }

    return <div className={sharedClass}>{imgContent}</div>;
  }

  // Fallback for Gaucho theme if specific card image is not yet generated (e.g. 3, 4, 5, 6)
  if (themeId === 'gaucho') {
    const sharedClass = `
          ${sizeClasses}
          p-0 border-0 bg-transparent text-left block
          ${isTopTrump ? (isMacho ? 'card-macho ring-2 ring-sky-400' : isHembra ? 'card-hembra ring-2 ring-emerald-400' : 'card-siete-oro ring-2 ring-amber-400') : ''}
          ${isPlayable ? playableFocusClasses : ''}
          ${selected ? '-translate-y-4 ring-4 ring-amber-400' : ''}
          transition-transform duration-200
          ${className}
        `;
    const content = <SpanishCardRenderer card={card} size={size} />;

    if (isPlayable) {
      return (
        <button
          type="button"
          onClick={onClick}
          aria-label={`Jugar ${cardLabel}`}
          className={sharedClass}
        >
          {content}
        </button>
      );
    }

    return <div className={sharedClass}>{content}</div>;
  }

  // For other themes (Scaloneta, Pixel, Noxus), render their custom vector theme engine
  const suitDef = currentTheme.suits[card.suit];
  const fallbackClass = `
        ${sizeClasses}
        bg-gradient-to-b ${currentTheme.colors.cardBg}
        ${currentTheme.colors.cardText}
        border-2 ${isTopTrump ? 'border-amber-400 ring-1 ring-amber-400' : currentTheme.colors.cardBorder}
        ${isTopTrump ? (isMacho ? 'card-macho' : isHembra ? 'card-hembra' : 'card-siete-oro') : 'shadow-card'}
        ${isPlayable ? playableFocusClasses : ''}
        ${selected ? '-translate-y-4 ring-4 ring-amber-400' : ''}
        flex flex-col justify-between p-1.5 sm:p-2 relative select-none transition-transform duration-200 text-left
        ${className}
      `;
  const fallbackContent = (
    <>
      {/* Corner indexing (Top Left) */}
      <div className="flex items-center justify-between leading-none z-10 w-full">
        <div className="flex flex-col items-center">
          <span className="text-sm sm:text-base font-black font-serif leading-none">{card.value}</span>
          <div className="mt-0.5">{suitDef.mini}</div>
        </div>
      </div>

      {/* Center thematic illustration */}
      <div className="flex-1 flex items-center justify-center my-0.5 z-10 w-full overflow-hidden">
        <ThemeCardComposition card={card} size={size} themeId={themeId} />
      </div>

      {/* Corner indexing (Bottom Right - Inverted) */}
      <div className="flex items-center justify-between rotate-180 leading-none z-10 w-full">
        <div className="flex flex-col items-center">
          <span className="text-sm sm:text-base font-black font-serif leading-none">{card.value}</span>
          <div className="mt-0.5">{suitDef.mini}</div>
        </div>
      </div>
    </>
  );

  if (isPlayable) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={`Jugar ${cardLabel}`}
        className={fallbackClass}
      >
        {fallbackContent}
      </button>
    );
  }

  return <div className={fallbackClass}>{fallbackContent}</div>;
};

// Composition rendering for other themes
const ThemeCardComposition: React.FC<{ card: Card; size: 'sm' | 'md' | 'lg'; themeId: ThemeId }> = ({
  card,
  size,
  themeId
}) => {
  const theme = getTheme(themeId);
  const suitDef = theme.suits[card.suit];
  const val = card.value as CardValue;

  // 10, 11, 12 Court figures from theme
  if (val >= 10) {
    const fig = theme.figures[val as 10 | 11 | 12];
    return (
      <div className="flex flex-col items-center justify-center p-0.5 text-center">
        {fig.render(card.suit)}
        <span className="text-[8px] sm:text-[9px] font-black tracking-widest mt-0.5 uppercase opacity-90">
          {fig.name}
        </span>
      </div>
    );
  }

  // 1: Giant central masterpiece
  if (val === 1) {
    return (
      <div className="flex items-center justify-center relative">
        {suitDef.render('giant')}
      </div>
    );
  }

  // 2: 2 pips stacked
  if (val === 2) {
    return (
      <div className="flex flex-col items-center justify-between h-full py-1 gap-2">
        {suitDef.render(size === 'sm' ? 'sm' : 'md')}
        {suitDef.render(size === 'sm' ? 'sm' : 'md')}
      </div>
    );
  }

  // 3: 3 pips stacked
  if (val === 3) {
    return (
      <div className="flex flex-col items-center justify-between h-full py-1">
        {suitDef.render('sm')}
        {suitDef.render('sm')}
        {suitDef.render('sm')}
      </div>
    );
  }

  // 4: 2x2 grid
  if (val === 4) {
    return (
      <div className="grid grid-cols-2 gap-x-2 gap-y-2 items-center justify-center p-1">
        {suitDef.render('sm')}
        {suitDef.render('sm')}
        {suitDef.render('sm')}
        {suitDef.render('sm')}
      </div>
    );
  }

  // 5: 4 corners + 1 center
  if (val === 5) {
    return (
      <div className="relative w-full h-full flex items-center justify-center p-1">
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 w-full">
          {suitDef.render('sm')}
          {suitDef.render('sm')}
          {suitDef.render('sm')}
          {suitDef.render('sm')}
        </div>
        <div className="absolute inset-0 flex items-center justify-center">
          {suitDef.render('sm')}
        </div>
      </div>
    );
  }

  // 6: 2 columns of 3
  if (val === 6) {
    return (
      <div className="grid grid-cols-2 gap-x-2 gap-y-1 items-center justify-center">
        {suitDef.render('sm')}
        {suitDef.render('sm')}
        {suitDef.render('sm')}
        {suitDef.render('sm')}
        {suitDef.render('sm')}
        {suitDef.render('sm')}
      </div>
    );
  }

  // 7: 2 columns of 3 + 1 centered
  if (val === 7) {
    return (
      <div className="relative w-full h-full flex items-center justify-center">
        <div className="grid grid-cols-2 gap-x-3 gap-y-1">
          {suitDef.render('sm')}
          {suitDef.render('sm')}
          {suitDef.render('sm')}
          {suitDef.render('sm')}
          {suitDef.render('sm')}
          {suitDef.render('sm')}
        </div>
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          {suitDef.render('sm')}
        </div>
      </div>
    );
  }

  return <div>{suitDef.render('md')}</div>;
};
