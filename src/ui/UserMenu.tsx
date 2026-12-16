import { useEffect, useRef, useState, type FormEvent } from 'react';
import { exportUserProgress, importUserProgress } from '../store/backup';
import { purgeDeletedUser, resetActiveUserStats } from '../store/db';
import { useSettings } from '../store/settings';

export function UserMenu() {
  const settings = useSettings();
  const [open, setOpen] = useState(false);
  const [addingUser, setAddingUser] = useState(false);
  const [newName, setNewName] = useState('');
  const [confirmMode, setConfirmMode] = useState<'reset' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'good' | 'bad' } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeUser = settings.users.find((u) => u.id === settings.activeUserId) ?? settings.users[0];

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setAddingUser(false);
        setConfirmMode(null);
        setNotice(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setAddingUser(false);
        setConfirmMode(null);
        setNotice(null);
      }
    };
    window.addEventListener('pointerdown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function handleSelectUser(id: string) {
    settings.switchUser(id);
    setAddingUser(false);
    setNewName('');
    setConfirmMode(null);
    setOpen(false);
  }

  function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    const created = settings.createUser(newName);
    if (created) {
      setNewName('');
      setAddingUser(false);
      setConfirmMode(null);
      settings.bumpStatsVersion();
      setOpen(false);
    }
  }

  async function handleConfirmReset() {
    if (busy) return;
    setBusy(true);
    try {
      await resetActiveUserStats();
      settings.bumpStatsVersion();
      setConfirmMode(null);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (busy || settings.users.length <= 1) return;
    setBusy(true);
    try {
      const targetId = settings.activeUserId;
      settings.deleteUser(targetId);
      await purgeDeletedUser(targetId);
      settings.bumpStatsVersion();
      setConfirmMode(null);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleExport() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await exportUserProgress();
      setNotice({
        text: `Exported @${res.userName} · ${res.passedLevels} passed`,
        tone: 'good',
      });
    } catch (e) {
      setNotice({ text: (e as Error).message || 'Export failed', tone: 'bad' });
    } finally {
      setBusy(false);
    }
  }

  async function handleImportFile(file: File) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await importUserProgress(file);
      setNotice({
        text: `${res.createdUser ? 'Added' : 'Updated'} @${res.userName} · ${res.passedLevels} passed, ${res.attempts} notes`,
        tone: 'good',
      });
    } catch (e) {
      setNotice({ text: (e as Error).message || 'Import failed', tone: 'bad' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="topbar-user-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`hw-tab topbar-user-btn ${open ? 'active' : ''}`}
        data-user-menu-btn
        aria-haspopup="menu"
        aria-expanded={open}
        title="Switch or manage user profile"
        onClick={() => {
          setOpen((v) => !v);
          setConfirmMode(null);
          setNotice(null);
        }}
      >
        <span className="topbar-user-name">@{activeUser?.name ?? 'Player 1'}</span>
        <svg
          className={`topbar-user-chev ${open ? 'open' : ''}`}
          viewBox="0 0 24 24"
          width="12"
          height="12"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" fill="none" />
        </svg>
      </button>

      {open && (
        <div className="user-menu-pop" role="menu" data-testid="user-menu-pop">
          <div className="um-head">
            <span>USER PROFILES</span>
            <span className="dim">{settings.users.length}</span>
          </div>

          <div className="um-list">
            {settings.users.map((u) => {
              const isActive = u.id === activeUser?.id;
              return (
                <button
                  key={u.id}
                  type="button"
                  role="menuitem"
                  className={`um-user-item ${isActive ? 'active' : ''}`}
                  onClick={() => handleSelectUser(u.id)}
                >
                  <span className="um-user-label">@{u.name}</span>
                  {isActive && <span className="um-check" aria-hidden="true">✓</span>}
                </button>
              );
            })}
          </div>

          <div className="um-divider" />

          {addingUser ? (
            <form className="um-add-form" onSubmit={handleCreateUser}>
              <input
                type="text"
                className="user-input"
                placeholder="Username…"
                maxLength={24}
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <button type="submit" className="um-btn um-amber" disabled={!newName.trim()}>
                ADD
              </button>
              <button
                type="button"
                className="um-btn"
                aria-label="Cancel adding user"
                onClick={() => {
                  setAddingUser(false);
                  setNewName('');
                }}
              >
                ✕
              </button>
            </form>
          ) : confirmMode === 'reset' ? (
            <div className="um-confirm">
              <span className="um-confirm-lbl">WIPE @{activeUser?.name.toUpperCase()}?</span>
              <div className="um-confirm-btns">
                <button
                  type="button"
                  className="um-btn um-danger"
                  disabled={busy}
                  onClick={() => void handleConfirmReset()}
                >
                  YES, RESET
                </button>
                <button type="button" className="um-btn" disabled={busy} onClick={() => setConfirmMode(null)}>
                  CANCEL
                </button>
              </div>
            </div>
          ) : confirmMode === 'delete' ? (
            <div className="um-confirm">
              <span className="um-confirm-lbl">DELETE @{activeUser?.name.toUpperCase()}?</span>
              <div className="um-confirm-btns">
                <button
                  type="button"
                  className="um-btn um-danger"
                  disabled={busy}
                  onClick={() => void handleConfirmDelete()}
                >
                  DELETE
                </button>
                <button type="button" className="um-btn" disabled={busy} onClick={() => setConfirmMode(null)}>
                  CANCEL
                </button>
              </div>
            </div>
          ) : (
            <div className="um-actions">
              <button
                type="button"
                className="um-action-btn"
                data-user-add-btn
                onClick={() => {
                  setConfirmMode(null);
                  setNotice(null);
                  setAddingUser(true);
                }}
              >
                + ADD NEW USER
              </button>
              <div className="um-io-row">
                <button
                  type="button"
                  className="um-action-btn"
                  data-user-export-btn
                  disabled={busy}
                  title="Download this user's level progress, map history, and SRS cards as JSON"
                  onClick={() => void handleExport()}
                >
                  EXPORT ↓
                </button>
                <button
                  type="button"
                  className="um-action-btn"
                  data-user-import-btn
                  disabled={busy}
                  title="Import user progress from a JSON backup file"
                  onClick={() => fileInputRef.current?.click()}
                >
                  IMPORT ↑
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleImportFile(file);
                }}
              />
              {notice && (
                <div className={`um-notice ${notice.tone}`} role="status">
                  {notice.text}
                </div>
              )}
              <div className="um-divider" />
              <button
                type="button"
                className="um-action-btn um-danger-link"
                data-user-reset-btn
                onClick={() => {
                  setAddingUser(false);
                  setNotice(null);
                  setConfirmMode('reset');
                }}
              >
                RESET CURRENT USER
              </button>
              {settings.users.length > 1 && (
                <button
                  type="button"
                  className="um-action-btn um-danger-link"
                  data-user-remove-btn
                  onClick={() => {
                    setAddingUser(false);
                    setNotice(null);
                    setConfirmMode('delete');
                  }}
                >
                  REMOVE CURRENT USER
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
