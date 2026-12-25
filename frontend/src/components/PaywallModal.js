import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import * as api from '../api';

// "Paywall" = star both repos (array of 2 GitHub URLs from backend config).
// We can't verify stars, so a redirect/open of each link counts as done.
const PaywallModal = React.memo(({ paywall, repos, onClose, onUnlocked }) => {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (paywall) { setStep(0); setError(''); setBusy(false); }
  }, [paywall]);

  if (!paywall) return null;

  const unlocked = paywall.unlocked === true;
  const list = (Array.isArray(repos) ? repos : []).filter(Boolean);
  // pretty label: https://github.com/owner/repo -> owner/repo
  const pretty = (u) => {
    const m = String(u || '').match(/github\.com\/([^/?#]+\/[^/?#]+)/i);
    return m ? m[1].replace(/\.git$/i, '') : String(u || '');
  };
  const total = list.length;
  const url = list[step] || '';
  const kindLabel = paywall.kind === 'edit' ? 'Edits' : 'Regenerations';
  // caps count variants; users see prompts incl. the original -> display +1
  const shownLimit = Number(paywall.limit) + 1;
  const done = total > 0 && step >= total;

  const openRepo = () => {
    if (!url) return;
    window.open(url, '_blank', 'noopener,noreferrer');
    const next = step + 1;
    setStep(next);
    if (next >= total) finish();
  };

  const finish = async () => {
    setBusy(true);
    setError('');
    try {
      await api.starUnlock();
      onUnlocked && onUnlocked();
      onClose && onClose();
    } catch (e) {
      setError(e.message || 'Unlock failed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-[60] flex items-center justify-center p-4"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      >
        <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
        <motion.div
          initial={{ scale: 0.95, y: 12 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 12 }}
          className="relative w-full max-w-sm rounded-2xl shadow-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[rgb(50,50,50)] p-5"
        >
          <div className="flex items-start justify-between gap-3 mb-2">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{unlocked ? `${kindLabel} max reached` : `${kindLabel} limit reached`}</h2>
            <button type="button" onClick={onClose} className="text-gray-400 hover:text-red-500 transition-all active:scale-90" title="Close">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="size-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-300 mb-4">
            {unlocked
              ? <>You&apos;ve hit the maximum of <b>{shownLimit}</b> {kindLabel.toLowerCase()} for this turn. This is the unlocked cap — no more can be added here.</>
              : <>You&apos;ve hit the free limit of <b>{shownLimit}</b> {kindLabel.toLowerCase()} for this turn. Star the project repos to lift it to <b>10 edits / 30 regenerations</b> per turn.</>}
          </p>

          {unlocked ? null : total === 0 ? (
            <p className="text-sm text-amber-600 dark:text-amber-400 mb-4">
              No repo links configured yet. Add them in backend config (GITHUB_REPOS).
            </p>
          ) : done ? (
            <p className="text-sm text-green-600 dark:text-green-400 mb-4">Both repos opened. Finishing unlock…</p>
          ) : (
            <div className="mb-4">
              <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">Step {Math.min(step + 1, total)} of {total}</div>
              <div className="w-full h-1.5 rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden mb-3">
                <div className="h-full bg-blue-500 transition-all" style={{ width: `${total ? (step / total) * 100 : 0}%` }} />
              </div>
              <p className="text-sm font-medium text-gray-700 dark:text-gray-200 break-all">{pretty(url)}</p>
            </div>
          )}

          {error && <p className="text-sm text-red-500 mb-3">{error}</p>}

          <div className="flex gap-2 justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-sm font-medium bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-white/20 transition-all active:scale-95"
            >{unlocked ? 'Got it' : 'Not now'}</button>
            {!unlocked && !done && total > 0 && (
              <button
                type="button"
                onClick={openRepo}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 shadow-lg shadow-blue-500/30 transition-all active:scale-95"
              >
                ⭐ Open &amp; star repo {step + 1}
              </button>
            )}
            {!unlocked && done && (
              <button
                type="button"
                disabled={busy}
                onClick={finish}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 transition-all active:scale-95"
              >{busy ? 'Unlocking…' : 'Finish unlock'}</button>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
});

export default PaywallModal;
