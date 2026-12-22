import React from 'react';

interface WelcomeProps {
  onStart: () => void;
  qualityLabel: string;
}

const WelcomeScreen: React.FC<WelcomeProps> = ({ onStart, qualityLabel }) => {
  return (
    <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-gradient-to-b from-black via-black/95 to-[#0a0503] transition-opacity duration-1000">
      <div className="text-center px-6 max-w-3xl animate-fade-in-up">
        <p className="mb-5 text-[11px] md:text-xs tracking-[0.42em] text-gold/70 font-mono uppercase">
          A Gesture-Controlled WebGL Experience
        </p>
        <h1 className="text-5xl md:text-8xl font-bold font-christmas text-gold tracking-[0.12em] mb-5">
          MERRY CHRISTMAS
        </h1>
        <p className="text-white/55 text-sm md:text-base font-light tracking-[0.26em] uppercase font-mono">
          Move your hand. Shape the light.
        </p>

        <div className="mt-10">
          <button
            type="button"
            onClick={onStart}
            className="group relative px-14 py-4 bg-transparent overflow-hidden rounded-full border border-gold/40 hover:border-gold/90 transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-gold/60"
          >
            <span className="absolute inset-0 w-0 bg-gold/20 transition-all duration-300 ease-out group-hover:w-full" />
            <span className="relative text-white font-bold tracking-[0.28em] text-lg md:text-xl uppercase font-mono">
              Start Magic
            </span>
          </button>
        </div>

        <div className="mt-12 grid grid-cols-2 gap-4 md:gap-8 text-white/60 text-xs md:text-sm max-w-xl mx-auto">
          <div className="glass-panel rounded-2xl px-4 py-5 flex flex-col items-center gap-2">
            <span className="text-3xl" aria-hidden="true">🖐</span>
            <span className="text-gold/90 font-semibold tracking-wide">OPEN HAND</span>
            <span className="text-white/45">Explode into a rotating nebula</span>
          </div>
          <div className="glass-panel rounded-2xl px-4 py-5 flex flex-col items-center gap-2">
            <span className="text-3xl" aria-hidden="true">✊</span>
            <span className="text-gold/90 font-semibold tracking-wide">FIST</span>
            <span className="text-white/45">Rebuild the tree and light the star</span>
          </div>
        </div>

        <div className="mt-10 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[11px] text-white/35 font-mono tracking-wider">
          <span><kbd className="text-gold/70">F</kbd> Fullscreen</span>
          <span><kbd className="text-gold/70">H</kbd> Hide HUD</span>
          <span><kbd className="text-gold/70">1–4</kbd> Quality</span>
          <span>Profile: <span className="text-gold/70">{qualityLabel}</span></span>
        </div>

        <p className="mt-8 text-white/35 text-[11px] md:text-xs font-mono tracking-[0.2em] uppercase">
          Powered by reComputer RK3576
        </p>
        <p className="mt-2 text-white/20 text-[10px] font-mono tracking-[0.14em] uppercase">
          Original concept by Allen Bei · Localized &amp; optimized for RK3576
        </p>
      </div>
    </div>
  );
};

export default WelcomeScreen;
