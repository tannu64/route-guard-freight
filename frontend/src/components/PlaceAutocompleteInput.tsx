import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Loader2, X } from 'lucide-react';
import { fetchPlaceSuggestions } from '../api/routingApi';
import type { PlaceSuggestion } from '../types/routing';

interface Props {
  label: string;
  placeholder: string;
  value: string;
  onChange: (val: string) => void;
  accentColor?: 'teal' | 'coral';
}

export const PlaceAutocompleteInput: React.FC<Props> = ({
  label,
  placeholder,
  value,
  onChange,
  accentColor = 'teal',
}) => {
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [focusedIdx, setFocusedIdx] = useState(-1);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const suppressFetchRef = useRef(false);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (suppressFetchRef.current) {
      suppressFetchRef.current = false;
      return;
    }
    const q = value.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setOpen(false);
      return;
    }

    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const list = await fetchPlaceSuggestions(q, ctrl.signal);
      if (!ctrl.signal.aborted) {
        setSuggestions(list);
        setOpen(list.length > 0);
        setFocusedIdx(-1);
        setLoading(false);
      }
    }, 220);

    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [value]);

  const handleSelect = (item: PlaceSuggestion) => {
    suppressFetchRef.current = true;
    onChange(item.description);
    setOpen(false);
  };

  const dotClass =
    accentColor === 'coral'
      ? 'bg-[#FA4659] shadow-[0_0_8px_rgba(250,70,89,0.7)]'
      : 'bg-teal-400 shadow-[0_0_8px_rgba(45,212,191,0.7)]';

  return (
    <div ref={wrapperRef} className="relative">
      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
        {label}
      </label>
      <div className="relative flex items-center">
        <span className={`absolute left-3 w-2.5 h-2.5 rounded-full ${dotClass}`} />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (!open || suggestions.length === 0) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setFocusedIdx((p) => (p + 1) % suggestions.length);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setFocusedIdx((p) => (p <= 0 ? suggestions.length - 1 : p - 1));
            } else if (e.key === 'Enter' && focusedIdx >= 0) {
              e.preventDefault();
              handleSelect(suggestions[focusedIdx]);
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          className="w-full pl-8 pr-8 py-2 text-sm rounded-lg bg-[#0C212E] border border-slate-700/80 text-white placeholder-slate-500 focus:outline-none focus:border-teal-400/80 focus:ring-1 focus:ring-teal-400/30 transition"
        />
        {loading ? (
          <Loader2 className="absolute right-2.5 w-3.5 h-3.5 text-teal-400 animate-spin" />
        ) : value ? (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setSuggestions([]);
              setOpen(false);
            }}
            aria-label={`Clear ${label}`}
            className="absolute right-2 p-0.5 text-slate-500 hover:text-slate-200 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {open && suggestions.length > 0 && (
        <ul className="absolute z-50 left-0 right-0 mt-1 max-h-52 overflow-y-auto rounded-lg bg-[#091B26] border border-slate-700/90 shadow-2xl divide-y divide-slate-800/70">
          {suggestions.map((s, idx) => (
            <li key={s.place_id + idx}>
              <button
                type="button"
                onClick={() => handleSelect(s)}
                className={`w-full text-left px-3 py-2 flex items-start gap-2 text-xs transition ${
                  idx === focusedIdx
                    ? 'bg-teal-500/20 text-white'
                    : 'text-slate-200 hover:bg-slate-800/70'
                }`}
              >
                <MapPin className="w-3.5 h-3.5 text-teal-400 shrink-0 mt-0.5" />
                <div className="truncate">
                  <span className="font-medium text-white">{s.main_text}</span>
                  {s.secondary_text && (
                    <span className="text-slate-400 ml-1.5">{s.secondary_text}</span>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
