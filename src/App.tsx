import { useEffect, useState } from 'react';
import { db } from './store/db';
import { useSettings } from './store/settings';
import { Tuner } from './ui/Tuner';
import { Drill } from './ui/Drill';
import { Jam } from './ui/Jam';
import { PlacementModal } from './ui/PlacementModal';
import { Settings } from './ui/Settings';
import { Progress } from './ui/Progress';
import './App.css';
import './theme-synth.css';
import './theme-light.css';

type ModalId = 'jam' | 'tuner' | 'progress' | 'settings' | null;

export default function App() {
  const [modal, setModal] = useState<ModalId>(null);
  const [placementOpen, setPlacementOpen] = useState<'welcome' | 'start' | null>(null);
  const rackOpen = useSettings((s) => s.rackOpen);
  const theme = useSettings((s) => s.theme);
  const activeUserId = useSettings((s) => s.activeUserId);
  const tuningId = useSettings((s) => s.tuningId);
  const placement = useSettings((s) => s.placement);
  const placementDismissed = useSettings((s) => s.placementDismissed);
  const progress = useSettings((s) => s.progress);

  useEffect(() => {
    const key = `${activeUserId}::${tuningId}`;
    if (placement || placementDismissed[key] || Object.keys(progress).length > 0) return;
    let alive = true;
    void db.attempts
      .where('tuningId')
      .equals(tuningId)
      .count()
      .then((n) => {
        if (alive && n === 0) {
          setPlacementOpen((cur) => cur ?? 'welcome');
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeUserId, tuningId, placement, placementDismissed, progress]);

  function launchFromPlan(group: 'lessons' | 'trials' | 'clinic', levelId: string) {
    setPlacementOpen(null);
    setModal(null);
    useSettings.getState().set({ lastGroup: group, selectedLevelId: levelId, rackOpen: false });
  }

  const toggleTheme = () => {
    useSettings.getState().set({ theme: theme === 'dark' ? 'light' : 'dark' });
  };

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#d4cfc5' : '#0d0f14');
  }, [theme]);

  const toggleRack = () => {
    if (modal !== null) {
      setModal(null);
      useSettings.getState().set({ rackOpen: true });
    } else {
      useSettings.getState().set({ rackOpen: !rackOpen });
    }
  };

  const openPlayer = () => {
    setModal(null);
    useSettings.getState().set({ rackOpen: false });
  };

  const toggleModal = (id: Exclude<ModalId, null>) => {
    setModal((cur) => (cur === id ? null : id));
  };

  const uiScale = useSettings((s) => s.uiScale);
  // Guarantee zero-clipping fit even in windowed / non-fullscreen browsers.
  useEffect(() => {
    let raf = 0;
    const apply = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const w = window.innerWidth;
        const h = window.innerHeight;
        if (w < 900) {
          document.documentElement.style.fontSize = `${(15 * uiScale).toFixed(2)}px`;
          return;
        }
        let fs = Math.max(9.5, Math.min(26, Math.min(h / 45, w / 80))) * uiScale;
        document.documentElement.style.fontSize = `${fs.toFixed(2)}px`;
        const app = document.querySelector('.app') as HTMLElement | null;
        if (app) {
          const prevH = app.style.height;
          app.style.height = 'auto';
          const naturalH = app.getBoundingClientRect().height;
          const naturalW = app.getBoundingClientRect().width;
          app.style.height = prevH;
          const targetH = h - 4;
          const targetW = w - 32;
          const ratio = Math.min(1, targetH / Math.max(1, naturalH), targetW / Math.max(1, naturalW));
          if (ratio < 0.998) {
            fs = Math.max(8, fs * ratio * 0.99);
            document.documentElement.style.fontSize = `${fs.toFixed(2)}px`;
          }
        }
      });
    };
    apply();
    const ro = new ResizeObserver(apply);
    const appEl = document.querySelector('.app');
    if (appEl) ro.observe(appEl);
    const mo = new MutationObserver(apply);
    if (appEl) mo.observe(appEl, { childList: true, subtree: true });
    window.addEventListener('resize', apply);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', apply);
    };
  }, [uiScale, modal, rackOpen]);

  // Selecting a level or group in the topbar returns straight to the Drill console
  const lastGroup = useSettings((s) => s.lastGroup);
  const selectedLevelId = useSettings((s) => s.selectedLevelId);
  useEffect(() => {
    setModal(null);
  }, [lastGroup, selectedLevelId]);

  return (
    <main className="app">
      <header className="topbar">
        <div
          className="logo"
          style={{ cursor: modal ? 'pointer' : 'default' }}
          onClick={() => setModal(null)}
          title={modal ? 'Back to Drill console' : undefined}
        >
          <span className="logo-dot" /><span>FRET<b>OMIZE</b></span>
        </div>
        <div className="transport">
          <button
            data-tab="controls"
            className={`hw-tab icon-tab ${modal === null && rackOpen ? 'active' : ''}`}
            aria-label="Controls"
            aria-expanded={modal === null && rackOpen}
            onClick={toggleRack}
            title="Slide SESSION & METRONOME controls in or out"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" className="sliders-icon">
              <line x1="5" y1="4" x2="5" y2="20" />
              <line x1="12" y1="4" x2="12" y2="20" />
              <line x1="19" y1="4" x2="19" y2="20" />
              <circle cx="5" cy="9" r="2.3" />
              <circle cx="12" cy="15" r="2.3" />
              <circle cx="19" cy="8" r="2.3" />
            </svg>
          </button>
          <button
            data-tab="player"
            className={`hw-tab ${modal === null && !rackOpen ? 'active' : ''}`}
            onClick={openPlayer}
            title="Show clean playing console without the control tray"
          >
            PLAYER
          </button>
          <button data-tab="jam" className={`hw-tab ${modal === 'jam' ? 'active' : ''}`} onClick={() => toggleModal('jam')}>
            JAM
          </button>
          <button data-tab="tuner" className={`hw-tab ${modal === 'tuner' ? 'active' : ''}`} onClick={() => toggleModal('tuner')}>
            TUNER
          </button>
          <button data-tab="map" className={`hw-tab ${modal === 'progress' ? 'active' : ''}`} onClick={() => toggleModal('progress')}>
            MAP
          </button>
          <button data-tab="setup" className={`hw-tab ${modal === 'settings' ? 'active' : ''}`} onClick={() => toggleModal('settings')}>
            SETUP
          </button>
          <button
            data-tab="theme"
            className="hw-tab icon-tab theme-toggle-btn"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to Light Studio Theme' : 'Switch to Dark Studio Theme'}
            onClick={toggleTheme}
          >
            {theme === 'dark' ? (
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" className="theme-icon">
                <circle cx="12" cy="12" r="4.2" fill="none" />
                <line x1="12" y1="2.5" x2="12" y2="5" />
                <line x1="12" y1="19" x2="12" y2="21.5" />
                <line x1="2.5" y1="12" x2="5" y2="12" />
                <line x1="19" y1="12" x2="21.5" y2="12" />
                <line x1="5.3" y1="5.3" x2="7.1" y2="7.1" />
                <line x1="16.9" y1="16.9" x2="18.7" y2="18.7" />
                <line x1="18.7" y1="5.3" x2="16.9" y2="7.1" />
                <line x1="7.1" y1="16.9" x2="5.3" y2="18.7" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" className="theme-icon">
                <path d="M20.2 14.4A8.2 8.2 0 0 1 9.6 3.8a8.5 8.5 0 1 0 10.6 10.6Z" fill="none" />
              </svg>
            )}
          </button>
        </div>
      </header>

      {modal === null ? (
        <Drill onOpenPlacement={() => setPlacementOpen('start')} />
      ) : modal === 'jam' ? (
        <Jam key="j" />
      ) : modal === 'tuner' ? (
        <Tuner key="t" />
      ) : modal === 'progress' ? (
        <Progress
          key="p"
          onOpenPlayer={openPlayer}
          onOpenPlacement={() => setPlacementOpen('start')}
        />
      ) : (
        <Settings key="s" onOpenPlacement={() => setPlacementOpen('start')} />
      )}

      {placementOpen !== null && (
        <PlacementModal
          mode={placementOpen}
          onClose={() => setPlacementOpen(null)}
          onLaunchPlan={launchFromPlan}
          onOpenMap={() => {
            setPlacementOpen(null);
            setModal('progress');
          }}
        />
      )}
    </main>
  );
}
