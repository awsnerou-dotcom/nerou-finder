import React from "react";
import { isStaleBundleError, reloadForNewVersion } from "../lib/chunkRecovery.js";

interface Props { children: React.ReactNode }
interface State { failed: boolean; stale: boolean }

// Without this, any screen that fails to open (an old script file after an update, a bug in one screen) turned the whole page white
// or into the browser's error window. Now the visitor sees a calm message with a button, and an out-of-date page reloads by itself.
export class AppErrorBoundary extends React.Component<Props, State> {
  state: State = { failed: false, stale: false };

  static getDerivedStateFromError(error: unknown): State {
    return { failed: true, stale: isStaleBundleError(error) };
  }

  componentDidCatch(error: unknown) {
    if (isStaleBundleError(error)) reloadForNewVersion();
    else console.error("Screen failed to open:", error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" style={{ minHeight: "60vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center", fontFamily: "inherit" }}>
        <div style={{ maxWidth: 420 }}>
          <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>
            {this.state.stale ? "تم تحديث الموقع — Nerou Finder updated" : "تعذّر فتح هذه الصفحة — This page could not open"}
          </h1>
          <p style={{ opacity: 0.75, marginBottom: 16, lineHeight: 1.6 }}>
            حدّث الصفحة وستعمل مباشرة.<br />Reload the page and it will work.
          </p>
          <button
            type="button"
            onClick={() => { try { window.location.reload(); } catch { /* nothing else to do */ } }}
            style={{ padding: "10px 22px", borderRadius: 999, border: 0, fontWeight: 700, cursor: "pointer", background: "#111", color: "#fff" }}
          >
            تحديث · Reload
          </button>
        </div>
      </div>
    );
  }
}

export default AppErrorBoundary;
