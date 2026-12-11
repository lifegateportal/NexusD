import { useEffect, useState } from "react";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { Share } from "@capacitor/share";
import { BookOpen, ExternalLink, RotateCw, Share2, WifiOff } from "lucide-react";

const LIBRARY_URL = import.meta.env.VITE_PJDL_URL || "https://nexusdirector.epicglobal.app/library";
const CONNECTION_TIMEOUT_MS = 15000;

export default function App() {
  const [frameKey, setFrameKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [timedOut, setTimedOut] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const updateConnection = () => setOnline(navigator.onLine);
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    return () => {
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
    };
  }, []);

  useEffect(() => {
    if (!loading) return;
    const timeout = window.setTimeout(() => setTimedOut(true), CONNECTION_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [frameKey, loading]);

  async function shareLibrary() {
    await Share.share({
      title: "PJDL Public Library",
      text: "Browse the PJDL Public Library.",
      url: LIBRARY_URL,
      dialogTitle: "Share PJDL Library",
    });
  }

  async function openInBrowser() {
    if (Capacitor.isNativePlatform()) {
      await Browser.open({ url: LIBRARY_URL });
      return;
    }
    window.open(LIBRARY_URL, "_blank", "noopener,noreferrer");
  }

  function retry() {
    setTimedOut(false);
    setLoading(true);
    setFrameKey((key) => key + 1);
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand-mark" aria-hidden="true"><BookOpen size={20} strokeWidth={2.2} /></div>
        <div className="brand-copy">
          <strong>PJDL</strong>
          <span>Public Library</span>
        </div>
        <span className={`connection-indicator${online ? "" : " is-offline"}`} aria-label={online ? "Online" : "Offline"}>
          {online ? <span className="connection-dot" /> : <WifiOff size={16} />}
        </span>
      </header>

      <section className="library-frame" aria-label="PJDL Public Library">
        <iframe
          key={frameKey}
          title="PJDL Public Library"
          src={LIBRARY_URL}
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          onLoad={() => {
            setLoading(false);
            setTimedOut(false);
          }}
        />
        {(loading || timedOut || !online) && (
          <div className="connection-overlay" role="status">
            {!online ? (
              <>
                <WifiOff size={24} />
                <p>No internet connection</p>
                <button type="button" className="retry-button" onClick={retry}>Try again</button>
              </>
            ) : timedOut ? (
              <>
                <WifiOff size={24} />
                <p>The library is taking longer than usual to load.</p>
                <button type="button" className="retry-button" onClick={retry}>Try again</button>
              </>
            ) : (
              <>
                <span className="loading-mark"><BookOpen size={22} /></span>
                <p>Connecting to PJDL Library</p>
              </>
            )}
          </div>
        )}
      </section>

      <nav className="app-toolbar" aria-label="App actions">
        <button type="button" onClick={retry} aria-label="Reload library" title="Reload library">
          <RotateCw size={21} />
          <span>Reload</span>
        </button>
        <button type="button" onClick={() => void shareLibrary()} aria-label="Share library" title="Share library">
          <Share2 size={21} />
          <span>Share</span>
        </button>
        <button type="button" onClick={() => void openInBrowser()} aria-label="Open library in browser" title="Open library in browser">
          <ExternalLink size={21} />
          <span>Open site</span>
        </button>
      </nav>
    </main>
  );
}