import React from 'react';
import { X, ShieldCheck } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
}

export const RiskRulesModal: React.FC<Props> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-[#081A24] border border-slate-700/90 shadow-2xl p-5 text-slate-200 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-teal-400" />
            <h2 className="font-display font-bold text-base text-white">
              Weather Risk, Load Escalation &amp; Recommendation Rules
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Weather Thresholds Table */}
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-teal-300 mb-2">
            1. Checkpoint Weather Classification Thresholds
          </h3>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-xs font-mono text-left">
              <thead className="bg-[#0C2432] text-slate-300">
                <tr>
                  <th className="px-3 py-2">Condition</th>
                  <th className="px-3 py-2 text-emerald-400">Low</th>
                  <th className="px-3 py-2 text-yellow-400">Moderate</th>
                  <th className="px-3 py-2 text-orange-400">High</th>
                  <th className="px-3 py-2 text-red-400">Severe</th>
                  <th className="px-3 py-2 text-pink-400">No Travel</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 bg-[#06131B]">
                <tr>
                  <td className="px-3 py-2 font-sans font-semibold text-white">Wind</td>
                  <td className="px-3 py-2">&lt;25 mph</td>
                  <td className="px-3 py-2">25-34</td>
                  <td className="px-3 py-2">35-44</td>
                  <td className="px-3 py-2">45-54</td>
                  <td className="px-3 py-2">&gt;=55 mph</td>
                </tr>
                <tr>
                  <td className="px-3 py-2 font-sans font-semibold text-white">Rain</td>
                  <td className="px-3 py-2">&lt;0.10 in/hr</td>
                  <td className="px-3 py-2">0.10-0.25</td>
                  <td className="px-3 py-2">0.25-0.50</td>
                  <td className="px-3 py-2">0.50-1.00</td>
                  <td className="px-3 py-2">&gt;1.00</td>
                </tr>
                <tr>
                  <td className="px-3 py-2 font-sans font-semibold text-white">Snow</td>
                  <td className="px-3 py-2">&lt;0.5 in/hr</td>
                  <td className="px-3 py-2">0.5-1.0</td>
                  <td className="px-3 py-2">1.0-2.0</td>
                  <td className="px-3 py-2">2.0-3.0</td>
                  <td className="px-3 py-2">&gt;3.0</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Load Rules & Route Recommendation */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-[#06131B] border border-slate-800 space-y-1.5">
            <h4 className="font-bold uppercase tracking-wider text-amber-300">
              2. Commercial Load Rules
            </h4>
            <ul className="space-y-1 text-slate-300 font-mono text-[11px]">
              <li>&bull; &gt;=55 mph -&gt; No Travel (any load)</li>
              <li>&bull; 45-54 mph + &gt;30,000 lb -&gt; No Travel</li>
              <li>&bull; 35-44 mph + &gt;40,000 lb -&gt; Severe</li>
            </ul>
          </div>

          <div className="p-3 rounded-xl bg-[#06131B] border border-slate-800 space-y-1.5">
            <h4 className="font-bold uppercase tracking-wider text-teal-300">
              3. Route Recommendation Priority
            </h4>
            <ol className="space-y-1 text-slate-300 font-mono text-[11px] list-decimal list-inside">
              <li>Zero / Fewest No Travel &amp; Severe miles</li>
              <li>Fewest High-risk miles</li>
              <li>Lowest distance-weighted average risk</li>
              <li>Shortest total travel time</li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
};
