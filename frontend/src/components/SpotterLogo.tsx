 import React from 'react';

export const SpotterLogo: React.FC<{ className?: string }> = ({ className = '' }) => {
  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      {/* Spotter signature 4-dot L-constellation SVG */}
      <svg
        viewBox="0 0 945 624"
        className="w-7 h-5 shrink-0"
        aria-hidden="true"
      >
        <circle cx="150" cy="151" r="145" fill="#FA4659" />
        <circle cx="150" cy="473" r="145" fill="#009E8E" />
        <circle cx="472" cy="473" r="145" fill="#B6DCDD" />
        <circle cx="795" cy="473" r="145" fill="#B6DCDD" />
      </svg>
      <div className="flex flex-col leading-none">
        <div className="flex items-baseline gap-1.5">
          <span className="font-display font-bold text-lg tracking-tight text-white">
            spotter
          </span>
          <span className="text-[10px] font-mono uppercase tracking-widest px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300 border border-teal-400/25">
            WeatherSeek
          </span>
        </div>
        <span className="text-[11px] text-slate-400 tracking-wide mt-0.5">
          Freight Risk &amp; Corridor Routing
        </span>
      </div>
    </div>
  );
};
