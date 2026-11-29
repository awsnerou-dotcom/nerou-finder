// "Put this on your website": a preview of a badge picture and the code that shows it, with one button to copy it.
import React, { useState } from "react";
import { Check, Copy } from "lucide-react";

export default function EmbedCode({ isRtl, preview, code, width, height }: { isRtl: boolean; preview: string; code: string; width: number; height: number }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setDone(true); setTimeout(() => setDone(false), 2000); } catch { /* clipboard blocked: the code can be selected by hand */ }
  };
  return (
    <div className="space-y-3">
      <img src={preview} alt="Nerou Finder" width={width} height={height} loading="lazy" className="max-w-full h-auto" />
      <textarea readOnly dir="ltr" rows={3} value={code} onFocus={e => e.currentTarget.select()} aria-label={t("Code to copy", "الكود للنسخ")}
        className="w-full px-3 py-2 rounded-xl bg-surface-2 border border-border text-[11px] font-mono text-ink-muted resize-none" />
      <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-chrome hover:bg-chrome-hover text-white text-[13px] font-semibold cursor-pointer transition-colors">
        {done ? <Check size={15} /> : <Copy size={15} />}{done ? t("Copied", "تم النسخ") : t("Copy the code", "انسخ الكود")}
      </button>
    </div>
  );
}
