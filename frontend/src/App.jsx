import { useState, useEffect, useRef, useCallback } from 'react';
import OBSWebSocket from 'obs-websocket-js';

// ── Constants ─────────────────────────────────────────────────────────────────

const DEFAULT_SETTINGS = {
  accentColor:       '#2dff8f',
  pollInterval:      200,
  resetOnRec:        false,
  sortNewest:        false,
  autosaveInterval:  300,
  showRecoveryBanner: true,
  recordingFps:      60,
};

const ACCENT_PRESETS = [
  { label: 'Grün',    value: '#2dff8f' },
  { label: 'Cyan',    value: '#00e5ff' },
  { label: 'Magenta', value: '#ff2dd4' },
  { label: 'Gelb',    value: '#ffcc00' },
  { label: 'Orange',  value: '#ff6b1a' },
  { label: 'Weiß',    value: '#e8e8ff' },
];

const DEFAULT_FLAGS = [
  { id: 'highlight', name: 'Highlight', color: '#2dff8f' },
  { id: 'cut',       name: 'Cut',       color: '#ff5933' },
  { id: 'scene',     name: 'Szene',     color: '#4d9eff' },
  { id: 'note',      name: 'Notiz',     color: '#c857ff' },
  { id: 'error',     name: 'Fehler',    color: '#ffcc00' },
];

const PRESET_COLORS = [
  '#2dff8f', '#ff5933', '#4d9eff', '#c857ff',
  '#ffcc00', '#ff8c00', '#00d4ff', '#ff2d6b',
  '#ffffff', '#aaaaaa',
];

const NAV_TABS = [
  { id: 'marker',   label: 'MARKER',      icon: '◎' },
  { id: 'flags',    label: 'FLAGS',        icon: '🚩' },
  { id: 'hotkeys',  label: 'HOTKEYS',      icon: '⌨' },
  { id: 'obs',      label: 'OBS',          icon: '📡' },
  { id: 'settings', label: 'EINSTELLUNGEN', icon: '⚙' },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function tcToSec(tc) {
  if (!tc) return 0;
  const [hms, ms = '0'] = tc.split('.');
  const [h, m, s] = hms.split(':').map(Number);
  return h * 3600 + m * 60 + s + Number(ms) / 1000;
}

function secToTc(sec) {
  const h  = Math.floor(sec / 3600);
  const m  = Math.floor((sec % 3600) / 60);
  const s  = Math.floor(sec % 60);
  const ms = Math.round((sec % 1) * 1000);
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(ms).padStart(3,'0')}`;
}

function exportTXT(stamps, flags) {
  return stamps.map(s =>
    `[${s.timecode}]  ${flags.find(f => f.id === s.category)?.name || s.category}  ${s.label || ''}`
  ).join('\n');
}

function exportChapters(stamps, flags) {
  return stamps.map(s => {
    const [hms] = s.timecode.split('.');
    const name  = flags.find(f => f.id === s.category)?.name || s.category;
    return `${hms} ${s.label ? `${name}: ${s.label}` : name}`;
  }).join('\n');
}

function secToEdlTc(sec, fps) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const f = Math.min(Math.round((sec % 1) * fps), fps - 1);
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}:${String(f).padStart(2,'0')}`;
}

function exportEDL(stamps, flags, fps = 60) {
  const lines = ['TITLE: OBS Timestamps', 'FCM: NON-DROP FRAME', ''];
  stamps.forEach((s, i) => {
    const secIn  = tcToSec(s.timecode);
    const tcIn   = secToEdlTc(secIn, fps);
    const tcOut  = secToEdlTc(secIn + 1 / fps, fps);
    const num    = String(i + 1).padStart(3, '0');
    const name   = flags.find(f => f.id === s.category)?.name || s.category;
    lines.push(`${num}  001      V     C        ${tcIn} ${tcOut} ${tcIn} ${tcOut}`);
    lines.push(`* FROM CLIP NAME: ${s.label ? `${name}: ${s.label}` : name}`);
    lines.push('');
  });
  return lines.join('\n');
}

// ── Marker Tab ────────────────────────────────────────────────────────────────

function MarkerTab({ flags, stamps, setStamps, timecode, recording, paused, connected, activeCategory, setActiveCategory, labelInput, setLabelInput, labelRef, flashId, onAdd, onExport, sortNewest }) {
  const sorted = [...stamps].sort((a, b) => sortNewest
    ? tcToSec(b.timecode) - tcToSec(a.timecode)
    : tcToSec(a.timecode) - tcToSec(b.timecode));
  const isActive = recording || !connected;

  return (
    <div className="panel">

      {/* ── Timecode ── */}
      <div className="big-timer-block">
        <div className={`big-time${recording && !paused ? ' recording' : paused ? ' paused' : ''}`}>
          {timecode.slice(0, 8)}
          <span style={{ fontSize: '0.55em', opacity: 0.65 }}>.{timecode.slice(9, 11) || '00'}</span>
        </div>

        <div className="cat-pills">
          {flags.map(flag => (
            <button
              key={flag.id}
              className="cat-pill"
              style={{
                color:       activeCategory === flag.id ? flag.color : 'var(--muted)',
                borderColor: activeCategory === flag.id ? flag.color + '88' : 'var(--border)',
                background:  activeCategory === flag.id ? flag.color + '18' : 'transparent',
              }}
              onClick={() => setActiveCategory(flag.id)}
            >
              {flag.name.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {/* ── Controls ── */}
      <div className="ctrl-row">
        <button
          className={`ctrl-btn ctrl-add${isActive ? '' : ' inactive'}`}
          onClick={() => onAdd()}
        >
          ◎  MARKER SETZEN
        </button>
        <button
          className="ctrl-btn ctrl-reset"
          onClick={() => { if (stamps.length && confirm('Alle Marker löschen?')) setStamps([]); }}
        >
          ↺ RESET
        </button>
      </div>

      <input
        ref={labelRef}
        value={labelInput}
        onChange={e => setLabelInput(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') onAdd(); }}
        placeholder="Label / Notiz (optional)"
        className="inp"
        style={{ marginBottom: 24 }}
      />

      {/* ── Marker list ── */}
      <div className="section-label">Marker ({stamps.length})</div>
      <div className="marker-list">
        {sorted.length === 0 ? (
          <div className="empty-state" style={{ padding: '20px 14px' }}>Noch keine Marker gesetzt</div>
        ) : sorted.map(s => {
          const flag = flags.find(f => f.id === s.category);
          return (
            <div
              key={s.id}
              className="marker-row"
              style={{ animation: s.id === flashId ? 'flashGreen 0.5s ease' : undefined }}
            >
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: flag?.color ?? '#666', flexShrink: 0 }} />
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--green)', minWidth: 82 }}>
                {s.timecode.slice(0, 8)}
              </span>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', color: flag?.color, minWidth: 68, fontFamily: "'Barlow Condensed', sans-serif" }}>
                {flag?.name?.toUpperCase() ?? s.category.toUpperCase()}
              </span>
              <span style={{ flex: 1, fontSize: 12, color: s.label ? 'var(--text)' : 'var(--muted)', fontStyle: s.label ? 'normal' : 'italic' }}>
                {s.label || 'kein Label'}
              </span>
              <button className="icon-btn danger" onClick={() => setStamps(prev => prev.filter(x => x.id !== s.id))}>×</button>
            </div>
          );
        })}
      </div>

      {/* ── Export ── */}
      {stamps.length > 0 && (
        <>
          <div className="section-label" style={{ marginTop: 24 }}>Export</div>
          <div className="export-row">
            {[
              { id: 'txt',      ext: 'TXT',      desc: 'Zeitstempelliste' },
              { id: 'chapters', ext: 'CHAPTERS',  desc: 'YouTube / MKV'   },
              { id: 'edl',      ext: 'EDL',       desc: 'DaVinci / Pr'    },
            ].map(f => (
              <button key={f.id} className="export-btn" onClick={() => onExport(f.id)}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--green)', fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: '0.06em' }}>.{f.ext}</span>
                <span style={{ fontSize: 10, color: 'var(--muted)' }}>{f.desc}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ── Flags Tab ─────────────────────────────────────────────────────────────────

function FlagsTab({ flags, setFlags, hotkeys, onHotkeysChange }) {
  const [name,  setName]  = useState('');
  const [color, setColor] = useState(PRESET_COLORS[0]);

  function addFlag() {
    const trimmed = name.trim();
    if (!trimmed) return;
    const id = `flag_${Date.now()}`;
    setFlags(prev => [...prev, { id, name: trimmed, color }]);
    setName('');
  }

  function removeFlag(id) {
    setFlags(prev => prev.filter(f => f.id !== id));
    const updated = { ...hotkeys };
    delete updated[id];
    onHotkeysChange(updated);
  }

  function moveFlag(index, dir) {
    setFlags(prev => {
      const next  = [...prev];
      const swap  = index + dir;
      if (swap < 0 || swap >= next.length) return prev;
      [next[index], next[swap]] = [next[swap], next[index]];
      return next;
    });
  }

  return (
    <div className="panel">
      <div className="section-label">Aktive Flags ({flags.length})</div>

      {flags.length === 0 ? (
        <div className="empty-state">Noch keine Flags definiert.</div>
      ) : (
        <div className="flag-list">
          {flags.map((flag, i) => (
            <div key={flag.id} className="flag-item">
              <div className="flag-item-left">
                <span className="flag-dot" style={{ background: flag.color }} />
                <span className="flag-name">{flag.name}</span>
                {hotkeys[flag.id] && (
                  <kbd style={{ fontSize: 10, padding: '1px 6px' }}>{hotkeys[flag.id]}</kbd>
                )}
              </div>
              <div className="flag-item-actions">
                <button className="icon-btn" onClick={() => moveFlag(i, -1)} disabled={i === 0} title="Nach oben">↑</button>
                <button className="icon-btn" onClick={() => moveFlag(i,  1)} disabled={i === flags.length - 1} title="Nach unten">↓</button>
                <button className="icon-btn danger" onClick={() => removeFlag(flag.id)} title="Löschen">✕</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="section-label" style={{ marginTop: 24 }}>FLAG HINZUFÜGEN</div>
      <div className="obs-form">
        <div className="form-group">
          <label className="form-label">Name</label>
          <input
            className="inp"
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') addFlag(); }}
            placeholder="z.B. Funny Moment"
          />
        </div>
        <div className="form-group">
          <label className="form-label">Farbe</label>
          <div className="flag-color-row">
            {PRESET_COLORS.map(c => (
              <button
                key={c}
                className={`flag-swatch${color === c ? ' active' : ''}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
              />
            ))}
            <input type="color" value={color} onChange={e => setColor(e.target.value)} className="flag-color-pick" title="Eigene Farbe" />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <span className="flag-dot" style={{ background: color, width: 12, height: 12 }} />
            <span style={{ fontSize: 11, color: 'var(--text-dim)', fontFamily: 'var(--font-mono)' }}>{color}</span>
          </div>
        </div>
        <button className="primary-btn" onClick={addFlag} disabled={!name.trim()}>
          + FLAG HINZUFÜGEN
        </button>
      </div>
    </div>
  );
}

// ── OBS Tab ───────────────────────────────────────────────────────────────────

function OBSTab({ host, setHost, port, setPort, password, setPassword, connected, connecting, connError, connect, disconnect, recording, paused, autoConnect, setAutoConnect }) {
  return (
    <div className="panel">
      <div className="section-label">OBS WEBSOCKET V5</div>

      <div className={`obs-status ${connected ? 'connected' : 'disconnected'}`}>
        <span className="status-dot-lg" />
        <span>
          {connected
            ? `Verbunden${paused ? '  ·  Aufnahme pausiert' : recording ? '  ·  Aufnahme läuft' : ''}`
            : 'Nicht verbunden'}
        </span>
        {connected && (
          <button className="ghost-btn small" style={{ marginLeft: 'auto' }} onClick={disconnect}>
            TRENNEN
          </button>
        )}
      </div>

      {connError && <div className="error-box">⚠ {connError}</div>}

      {!connected && !connError && (
        <div className="obs-warning-box">
          <strong>OBS nicht verbunden</strong> — Timecodes werden nicht erfasst.
          Verbinde dich, um Marker mit echten Timecodes zu setzen.
        </div>
      )}

      {!connected && (
        <div className="obs-form">
          <div className="form-row">
            <div className="form-group" style={{ flex: 1 }}>
              <label className="form-label">Host</label>
              <input className="inp mono" value={host} onChange={e => setHost(e.target.value)} placeholder="localhost" />
            </div>
            <div className="form-group" style={{ width: 110 }}>
              <label className="form-label">Port</label>
              <input className="inp mono" value={port} onChange={e => setPort(e.target.value)} placeholder="4455" />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">Passwort (optional)</label>
            <input className="inp" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Leer lassen falls kein Passwort" />
          </div>
          <div className="check-row">
            <label className="check-label">
              <input type="checkbox" checked={autoConnect} onChange={e => setAutoConnect(e.target.checked)} />
              <span>Beim Programmstart automatisch verbinden</span>
            </label>
          </div>
          <button className="primary-btn" onClick={connect} disabled={connecting} style={{ marginTop: 12 }}>
            {connecting ? '⏳ VERBINDE…' : '⚡ VERBINDEN'}
          </button>
        </div>
      )}
    </div>
  );
}

// ── Hotkeys Tab ───────────────────────────────────────────────────────────────

function HotkeysTab({ flags, hotkeys, onHotkeysChange }) {
  const [listening, setListening] = useState(null);
  const [conflict,  setConflict]  = useState(null);
  const containerRef = useRef(null);

  function startCapture(flagId) { setListening(flagId); setConflict(null); containerRef.current?.focus(); }
  function stopCapture()        { setListening(null); }

  function handleKeyDown(e) {
    if (!listening) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape') { stopCapture(); return; }
    const parts = [];
    if (e.ctrlKey)  parts.push('Ctrl');
    if (e.altKey)   parts.push('Alt');
    if (e.shiftKey && !['Control','Alt','Shift'].includes(e.key)) parts.push('Shift');
    const key = e.key === ' ' ? 'Space' : e.key;
    if (['Control','Alt','Shift','Meta'].includes(key)) return;
    parts.push(key);
    const hotkey = parts.join('+');
    const dup = Object.entries(hotkeys).find(([k, v]) => v === hotkey && k !== listening);
    if (dup) {
      const dupFlag = flags.find(f => f.id === dup[0]);
      setConflict({ hotkey, conflictsWith: dupFlag?.name ?? dup[0] });
      stopCapture();
      return;
    }
    onHotkeysChange({ ...hotkeys, [listening]: hotkey });
    stopCapture();
  }

  function clearHotkey(flagId) {
    const updated = { ...hotkeys };
    delete updated[flagId];
    onHotkeysChange(updated);
  }

  return (
    <div className="panel" ref={containerRef} tabIndex={-1} onKeyDown={handleKeyDown} style={{ outline: 'none' }}>
      <div className="section-label">TASTATURKÜRZEL</div>

      {conflict && (
        <div className="hotkey-conflict-banner">
          <span>⚠ <strong>{conflict.hotkey}</strong> ist bereits für <strong>{conflict.conflictsWith}</strong> belegt.</span>
          <button className="icon-btn" onClick={() => setConflict(null)}>✕</button>
        </div>
      )}

      {flags.length === 0 ? (
        <div className="empty-state">Keine Flags definiert – füge zuerst Flags im Tab <strong>FLAGS</strong> hinzu.</div>
      ) : (
        <div className="hotkey-group">
          <div className="hotkey-group-label green">🚩 FLAGS</div>
          <div className="hotkey-list">
            {flags.map(flag => (
              <div key={flag.id} className={`hotkey-item${listening === flag.id ? ' capturing' : ''}`}>
                <div className="hk-action">
                  <span className="hk-icon" style={{ color: flag.color }}>◎</span>
                  <div>
                    <div className="hk-label">{flag.name.toUpperCase()}</div>
                    <div className="hk-desc">{flag.name}-Marker setzen (global)</div>
                  </div>
                </div>
                <div className="hk-controls">
                  {hotkeys[flag.id]
                    ? <><kbd className="hk-key">{hotkeys[flag.id]}</kbd>
                        <button className="icon-btn danger" onClick={() => clearHotkey(flag.id)} title="Entfernen">✕</button></>
                    : <span className="hk-empty">—</span>}
                  <button
                    className={`capture-btn${listening === flag.id ? ' active' : ''}`}
                    onClick={() => listening === flag.id ? stopCapture() : startCapture(flag.id)}
                  >
                    {listening === flag.id ? '…' : 'BELEGEN'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="hotkey-note">
        Globale Hotkeys bleiben aktiv, auch wenn OBS oder andere Fenster im Vordergrund sind.
        Klicke <strong>BELEGEN</strong> und drücke die gewünschte Taste — <kbd>Escape</kbd> bricht ab.
      </div>
    </div>
  );
}

// ── Settings Tab ─────────────────────────────────────────────────────────────

// ── Recovery Banner ───────────────────────────────────────────────────────────

function RecoveryBanner({ recovery, onRestore, onDismiss }) {
  if (!recovery) return null;
  const savedAt = new Date(recovery.savedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="recovery-banner">
      <div className="rb-icon">⚡</div>
      <div className="rb-text">
        <strong>{recovery.count} Marker</strong> aus vorheriger Sitzung gesichert
        <span className="rb-at"> (zuletzt gespeichert {savedAt})</span>
      </div>
      <div className="rb-actions">
        <button className="rb-btn resume"  onClick={onRestore}>▶ WIEDERHERSTELLEN</button>
        <button className="rb-btn dismiss" onClick={onDismiss}>VERWERFEN</button>
      </div>
    </div>
  );
}

function SettingRow({ name, desc, children }) {
  return (
    <div className="setting-row">
      <div className="setting-info">
        <div className="setting-name">{name}</div>
        {desc && <div className="setting-desc">{desc}</div>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

function ToggleSwitch({ checked, onChange }) {
  return (
    <label className="toggle-switch">
      <input type="checkbox" checked={checked} onChange={onChange} />
      <span className="toggle-track"><span className="toggle-thumb" /></span>
    </label>
  );
}

function SettingsTab({ settings, onSave, flags, setFlags, stamps, obsDetectedFps }) {
  const [draft,   setDraft]   = useState({ ...settings });
  const [saved,   setSaved]   = useState(false);
  const [version, setVersion] = useState('');

  useEffect(() => { window.electron?.getVersion().then(v => setVersion(v)).catch(() => {}); }, []);
  useEffect(() => { setDraft({ ...settings }); }, [settings]);

  function upd(key, val) { setDraft(d => ({ ...d, [key]: val })); setSaved(false); }

  function save() {
    onSave(draft);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }

  const pollMs = draft.pollInterval ?? 200;

  return (
    <div className="panel settings-panel">

      {/* ── Oberfläche ── */}
      <div className="settings-group">
        <div className="settings-group-title">OBERFLÄCHE</div>
        <SettingRow name="Akzentfarbe" desc="Buttons, aktive Elemente und Leuchteffekte">
          <div className="accent-presets">
            {ACCENT_PRESETS.map(p => (
              <button
                key={p.value}
                className={`accent-preset${(draft.accentColor ?? '#2dff8f') === p.value ? ' active' : ''}`}
                style={{ background: p.value, boxShadow: (draft.accentColor ?? '#2dff8f') === p.value ? `0 0 12px ${p.value}88` : 'none' }}
                onClick={() => upd('accentColor', p.value)}
                title={p.label}
              />
            ))}
            <input type="color" className="color-pick"
              value={draft.accentColor ?? '#2dff8f'}
              onChange={e => upd('accentColor', e.target.value)} />
          </div>
        </SettingRow>
      </div>

      {/* ── Marker-Verhalten ── */}
      <div className="settings-group">
        <div className="settings-group-title">MARKER-VERHALTEN</div>
        <SettingRow
          name="Timecode-Polling"
          desc="Wie oft der OBS-Timecode abgefragt wird. Niedriger = präziser, höher = ressourcenschonender."
        >
          <input type="range" min={50} max={500} step={50} className="slider"
            style={{ width: 130 }} value={pollMs}
            onChange={e => upd('pollInterval', Number(e.target.value))} />
          <span className="setting-value">{pollMs}</span>
          <span className="setting-hint-end">ms</span>
        </SettingRow>
        <SettingRow
          name="Marker bei neuer Aufnahme zurücksetzen"
          desc="Löscht alle Marker automatisch, wenn OBS eine neue Aufnahme startet."
        >
          <ToggleSwitch checked={draft.resetOnRec ?? false} onChange={e => upd('resetOnRec', e.target.checked)} />
        </SettingRow>
        <SettingRow
          name="Neueste Marker zuerst"
          desc="Kehrt die Sortierung in der Marker-Liste um (Standard: chronologisch)."
        >
          <ToggleSwitch checked={draft.sortNewest ?? false} onChange={e => upd('sortNewest', e.target.checked)} />
        </SettingRow>
        <SettingRow
          name="Autosave-Intervall"
          desc="Wie oft die aktuellen Marker automatisch gesichert werden (Wiederherstellung nach Absturz)."
        >
          <span className="setting-value">{draft.autosaveInterval ?? 300}s</span>
          <input type="range" min={30} max={600} step={30} className="slider"
            style={{ width: 130 }}
            value={draft.autosaveInterval ?? 300}
            onChange={e => upd('autosaveInterval', Number(e.target.value))} />
          <span className="setting-hint-end">{Math.round((draft.autosaveInterval ?? 300) / 60)} Min</span>
        </SettingRow>
      </div>

      {/* ── App ── */}
      <div className="settings-group">
        <div className="settings-group-title">APP</div>
        <SettingRow
          name="Wiederherstellungs-Banner"
          desc="Anzeigen wenn gespeicherte Marker aus einer vorherigen Sitzung gefunden werden."
        >
          <ToggleSwitch checked={draft.showRecoveryBanner ?? true} onChange={e => upd('showRecoveryBanner', e.target.checked)} />
        </SettingRow>
      </div>

      {/* ── Export ── */}
      <div className="settings-group">
        <div className="settings-group-title">EXPORT</div>
        <SettingRow
          name="Aufnahme-Framerate"
          desc="Wird für frame-genaue EDL-Timecodes benötigt. Wird automatisch aus OBS gelesen wenn verbunden."
        >
          {obsDetectedFps ? (
            <span className="setting-value" style={{ color: 'var(--green)' }}>
              {obsDetectedFps} fps <span style={{ opacity: 0.5, fontSize: '0.85em' }}>(von OBS)</span>
            </span>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 6 }}>
                {[24, 25, 30, 50, 60].map(fps => (
                  <button
                    key={fps}
                    className={`ghost-btn small${(draft.recordingFps ?? 60) === fps ? ' active' : ''}`}
                    onClick={() => upd('recordingFps', fps)}
                  >
                    {fps}
                  </button>
                ))}
              </div>
              <span className="setting-hint-end">fps</span>
            </>
          )}
        </SettingRow>
      </div>

      {/* ── Daten ── */}
      <div className="settings-group">
        <div className="settings-group-title">DATEN</div>
        <SettingRow
          name="Flags zurücksetzen"
          desc="Setzt alle Flags auf die Standard-Kategorien zurück (Highlight, Cut, Szene, Notiz, Fehler)."
        >
          <button className="ghost-btn small" onClick={() => { if (confirm('Flags zurücksetzen?')) setFlags(DEFAULT_FLAGS); }}>
            ZURÜCKSETZEN
          </button>
        </SettingRow>
        <SettingRow name="Aktive Marker" desc="Anzahl der Marker in der aktuellen Sitzung.">
          <span className="setting-value">{stamps.length}</span>
        </SettingRow>
        <SettingRow name="Datenspeicherort" desc="Hotkeys und App-Einstellungen">
          <code className="setting-path">%APPDATA%\obs-timestamps\</code>
        </SettingRow>
      </div>

      {/* ── Info ── */}
      <div className="settings-group">
        <div className="settings-group-title">INFO</div>
        <SettingRow name="Version">
          <span className="setting-path">{version ? `v${version}` : '—'}</span>
        </SettingRow>
        <SettingRow name="OBS WebSocket">
          <span className="setting-path">v5</span>
        </SettingRow>
      </div>

      <div className="save-bar">
        <button className={`primary-btn${saved ? ' saved' : ''}`} onClick={save}>
          {saved ? '✓ GESPEICHERT' : 'SPEICHERN'}
        </button>
      </div>
    </div>
  );
}

// ── Onboarding ────────────────────────────────────────────────────────────────

const OB_STEPS = ['welcome', 'websocket', 'connect', 'marker', 'export'];

function Onboarding({ onDone, host, setHost, port, setPort, password, setPassword, connect, connecting, connError, connected }) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (connected && step === 2) {
      const t = setTimeout(() => setStep(3), 1300);
      return () => clearTimeout(t);
    }
  }, [connected, step]);

  const next = () => setStep(s => Math.min(s + 1, OB_STEPS.length - 1));

  return (
    <div className="ob-overlay">
      <div className="ob-card">

        {/* Progress */}
        <div className="ob-progress">
          {OB_STEPS.map((id, i) => (
            <div key={id} className="ob-prog-step">
              <div className={`ob-prog-dot${i === step ? ' active' : i < step ? ' done' : ''}`}>
                {i < step ? '✓' : i + 1}
              </div>
              {i < OB_STEPS.length - 1 && (
                <div className={`ob-prog-line${i < step ? ' done' : ''}`} />
              )}
            </div>
          ))}
        </div>

        {/* Step content — key triggers re-animation on step change */}
        <div className="ob-step-body" key={step}>

          {/* ── 1. Welcome ── */}
          {step === 0 && (<>
            <div className="ob-icon">◎</div>
            <div className="ob-title">WILLKOMMEN BEI<br />OBS MARKER</div>
            <p className="ob-desc">
              Setze Highlight-, Cut- und Szenen-Marker direkt während der OBS-Aufnahme —
              und exportiere sie als EDL, Chapters oder TXT für deinen Videoschnitt.
            </p>
            <div className="ob-actions">
              <button className="primary-btn" style={{ padding: '11px 36px', fontSize: 14 }} onClick={next}>
                SETUP STARTEN →
              </button>
              <button className="ob-skip-btn" onClick={onDone}>Überspringen</button>
            </div>
          </>)}

          {/* ── 2. WebSocket ── */}
          {step === 1 && (<>
            <div className="ob-icon" style={{ fontSize: 42 }}>📡</div>
            <div className="ob-title">OBS WEBSOCKET<br />AKTIVIEREN</div>
            <p className="ob-desc" style={{ marginBottom: 16 }}>
              OBS Marker kommuniziert über das eingebaute WebSocket-Protokoll mit OBS Studio 28+.
            </p>
            <div className="ob-steps">
              <div className="ob-step-item">
                <div className="ob-step-num">1</div>
                <div className="ob-step-text">OBS Studio öffnen</div>
              </div>
              <div className="ob-step-item">
                <div className="ob-step-num">2</div>
                <div className="ob-step-text">
                  Menü <code>Extras</code> → <code>WebSocket-Servereinstellungen</code>
                </div>
              </div>
              <div className="ob-step-item">
                <div className="ob-step-num">3</div>
                <div className="ob-step-text">
                  <code>WebSocket-Server aktivieren</code> einschalten
                </div>
              </div>
              <div className="ob-step-item">
                <div className="ob-step-num">4</div>
                <div className="ob-step-text">
                  Port <code>4455</code> beibehalten · optional Passwort setzen · <strong>Übernehmen</strong>
                </div>
              </div>
            </div>
            <div className="ob-actions">
              <button className="primary-btn" style={{ padding: '11px 36px', fontSize: 14 }} onClick={next}>
                BEREIT — WEITER →
              </button>
            </div>
          </>)}

          {/* ── 3. Connect ── */}
          {step === 2 && (<>
            <div className="ob-icon" style={{ fontSize: 40, animationDuration: connected ? '0s' : '3s', color: connected ? 'var(--green)' : 'var(--green)' }}>⚡</div>
            <div className="ob-title">MIT OBS VERBINDEN</div>

            {connected ? (
              <div className="ob-connect-success">
                <div className="ob-success-icon">✓</div>
                <div className="ob-success-label">VERBUNDEN</div>
                <p style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>Weiter zum nächsten Schritt…</p>
              </div>
            ) : (<>
              <p className="ob-desc" style={{ marginBottom: 14 }}>
                Stelle sicher dass OBS läuft und der WebSocket-Server aktiviert ist.
              </p>
              {connError && (
                <div className="error-box" style={{ width: '100%', marginBottom: 12 }}>⚠ {connError}</div>
              )}
              <div className="ob-form">
                <div className="ob-form-row" style={{ marginBottom: 12 }}>
                  <div className="form-group" style={{ flex: 1 }}>
                    <label className="form-label">Host</label>
                    <input className="inp mono" value={host} onChange={e => setHost(e.target.value)} placeholder="localhost" />
                  </div>
                  <div className="form-group" style={{ width: 100 }}>
                    <label className="form-label">Port</label>
                    <input className="inp mono" value={port} onChange={e => setPort(e.target.value)} placeholder="4455" />
                  </div>
                </div>
                <div className="form-group" style={{ marginBottom: 16 }}>
                  <label className="form-label">Passwort (optional)</label>
                  <input className="inp" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Leer lassen falls kein Passwort" />
                </div>
              </div>
              <div className="ob-actions">
                <button className="primary-btn" style={{ width: '100%', padding: '11px 0', fontSize: 14 }} onClick={connect} disabled={connecting}>
                  {connecting ? '⏳ VERBINDE…' : '⚡ VERBINDEN'}
                </button>
                <button className="ob-skip-btn" onClick={next}>OBS nicht verfügbar — überspringen</button>
              </div>
            </>)}
          </>)}

          {/* ── 4. Marker ── */}
          {step === 3 && (<>
            <div className="ob-icon" style={{ fontSize: 44 }}>◉</div>
            <div className="ob-title">MARKER SETZEN</div>
            <p className="ob-desc" style={{ marginBottom: 20 }}>
              Während eine OBS-Aufnahme läuft setzt du Marker per Hotkey —
              global, auch wenn OBS im Vordergrund ist.
            </p>
            <div className="ob-hotkeys">
              <div className="ob-hotkey-card">
                <div className="ob-hotkey-dot" style={{ background: '#2dff8f' }} />
                <div className="ob-hotkey-kbd">F9</div>
                <div className="ob-hotkey-name">HIGHLIGHT</div>
              </div>
              <div className="ob-hotkey-card">
                <div className="ob-hotkey-dot" style={{ background: '#ff5933' }} />
                <div className="ob-hotkey-kbd">F10</div>
                <div className="ob-hotkey-name">CUT</div>
              </div>
              <div className="ob-hotkey-card">
                <div className="ob-hotkey-dot" style={{ background: '#4d9eff' }} />
                <div className="ob-hotkey-kbd">ENTER</div>
                <div className="ob-hotkey-name">MIT LABEL</div>
              </div>
            </div>
            <p style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 24, lineHeight: 1.6 }}>
              Alle Hotkeys sind im Tab <strong style={{ color: 'var(--text-dim)', fontFamily: 'Barlow Condensed' }}>HOTKEYS</strong> frei belegbar.
            </p>
            <div className="ob-actions">
              <button className="primary-btn" style={{ padding: '11px 36px', fontSize: 14 }} onClick={next}>
                VERSTANDEN →
              </button>
            </div>
          </>)}

          {/* ── 5. Export ── */}
          {step === 4 && (<>
            <div className="ob-icon" style={{ fontSize: 38 }}>⬇</div>
            <div className="ob-title">MARKER EXPORTIEREN</div>
            <p className="ob-desc" style={{ marginBottom: 16 }}>
              Nach der Aufnahme exportierst du deine Marker im passenden Format für deinen Workflow.
            </p>
            <div className="ob-exports">
              <div className="ob-export-item featured">
                <div className="ob-export-badge">EDL</div>
                <div>
                  <div className="ob-export-info-name">DaVinci Resolve · Adobe Premiere</div>
                  <div className="ob-export-info-desc">Frame-genaue CMX 3600 EDL — empfohlen für Videoschnitt</div>
                </div>
                <div className="ob-export-tag">EMPFOHLEN</div>
              </div>
              <div className="ob-export-item">
                <div className="ob-export-badge">TXT</div>
                <div>
                  <div className="ob-export-info-name">Timestamps</div>
                  <div className="ob-export-info-desc">Einfache Textliste für Notizen und Übersichten</div>
                </div>
              </div>
              <div className="ob-export-item">
                <div className="ob-export-badge">CHAPTERS</div>
                <div>
                  <div className="ob-export-info-name">YouTube · MKV-Kapitel</div>
                  <div className="ob-export-info-desc">HH:MM:SS-Format direkt in Videobeschreibungen einfügen</div>
                </div>
              </div>
            </div>
            <div className="ob-actions">
              <button className="primary-btn" style={{ padding: '11px 36px', fontSize: 14 }} onClick={onDone}>
                APP STARTEN →
              </button>
            </div>
          </>)}

        </div>
      </div>
    </div>
  );
}

// ── App ───────────────────────────────────────────────────────────────────────

export default function App() {
  const obs = useRef(new OBSWebSocket());

  // ── OBS connection
  const [host,        setHost]        = useState(() => localStorage.getItem('obs-host')     || 'localhost');
  const [port,        setPort]        = useState(() => localStorage.getItem('obs-port')     || '4455');
  const [password,    setPassword]    = useState(() => localStorage.getItem('obs-password') || '');
  const [connected,   setConnected]   = useState(false);
  const [connError,   setConnError]   = useState('');
  const [connecting,  setConnecting]  = useState(false);
  const [autoConnect, setAutoConnect] = useState(() => localStorage.getItem('obs-auto') === '1');

  // ── Recording
  const [recording, setRecording] = useState(false);
  const [paused,    setPaused]    = useState(false);
  const [timecode,  setTimecode]  = useState('00:00:00.000');
  const tcRef = useRef('00:00:00.000');

  // ── Settings
  const [settings, setSettings] = useState(() => {
    try { const s = localStorage.getItem('obs-settings'); return s ? { ...DEFAULT_SETTINGS, ...JSON.parse(s) } : DEFAULT_SETTINGS; }
    catch { return DEFAULT_SETTINGS; }
  });

  function saveSettings(s) {
    setSettings(s);
    localStorage.setItem('obs-settings', JSON.stringify(s));
    document.documentElement.style.setProperty('--green',      s.accentColor);
    document.documentElement.style.setProperty('--green-glow', s.accentColor + '44');
    document.documentElement.style.setProperty('--green-dim',  'rgba(' + parseInt(s.accentColor.slice(1,3),16) + ',' + parseInt(s.accentColor.slice(3,5),16) + ',' + parseInt(s.accentColor.slice(5,7),16) + ',0.12)');
  }

  // ── Onboarding
  const [onboardingDone, setOnboardingDone] = useState(
    () => localStorage.getItem('obs-onboarding-done') === '1'
  );
  function finishOnboarding() {
    localStorage.setItem('obs-onboarding-done', '1');
    setOnboardingDone(true);
  }

  // ── Close modal
  const [showCloseModal, setShowCloseModal] = useState(false);
  useEffect(() => {
    if (!window.electron) return;
    window.electron.onCloseRequest(() => setShowCloseModal(true));
    return () => window.electron.offCloseRequest();
  }, []);

  // Apply accent color on mount
  useEffect(() => {
    document.documentElement.style.setProperty('--green',      settings.accentColor);
    document.documentElement.style.setProperty('--green-glow', settings.accentColor + '44');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Flags
  const [flags, setFlags] = useState(() => {
    try { const s = localStorage.getItem('obs-flags'); return s ? JSON.parse(s) : DEFAULT_FLAGS; }
    catch { return DEFAULT_FLAGS; }
  });

  // ── Hotkeys (shared between HotkeysTab and FlagsTab)
  const [hotkeys, setHotkeys] = useState({});
  useEffect(() => {
    window.electron?.getHotkeys().then(hk => { if (hk) setHotkeys(hk); })
      .catch(() => setHotkeys({ highlight: 'F9', cut: 'F10' }));
  }, []);

  function handleHotkeysChange(hk) {
    setHotkeys(hk);
    window.electron?.setHotkeys(hk);
  }

  // ── Recovery
  const [recovery, setRecovery] = useState(() => {
    try { const r = localStorage.getItem('obs-recovery'); return r ? JSON.parse(r) : null; }
    catch { return null; }
  });

  function restoreFromRecovery() {
    if (!recovery) return;
    setStamps(recovery.stamps ?? []);
    if (recovery.activeCategory) setActiveCategory(recovery.activeCategory);
    localStorage.removeItem('obs-recovery');
    setRecovery(null);
  }

  function dismissRecovery() {
    localStorage.removeItem('obs-recovery');
    setRecovery(null);
  }

  // ── Markers
  const [stamps,         setStamps]         = useState([]);
  const [flashId,        setFlashId]        = useState(null);
  const [activeCategory, setActiveCategory] = useState(() => {
    try { const s = localStorage.getItem('obs-flags'); const f = s ? JSON.parse(s) : DEFAULT_FLAGS; return f[0]?.id || 'highlight'; }
    catch { return 'highlight'; }
  });
  const [labelInput, setLabelInput] = useState('');
  const [activeTab,  setActiveTab]  = useState('marker');
  const labelRef    = useRef(null);
  const addStampRef = useRef(null);

  // ── Persist flags; clean up orphaned hotkeys
  useEffect(() => {
    localStorage.setItem('obs-flags', JSON.stringify(flags));
    const validIds = new Set(flags.map(f => f.id));
    const cleaned  = Object.fromEntries(Object.entries(hotkeys).filter(([k]) => validIds.has(k)));
    if (Object.keys(cleaned).length !== Object.keys(hotkeys).length) handleHotkeysChange(cleaned);
    if (!validIds.has(activeCategory)) setActiveCategory(flags[0]?.id ?? '');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flags]);

  // ── OBS timecode polling
  useEffect(() => {
    if (!connected || !recording || paused) return;
    const id = setInterval(async () => {
      try {
        const { outputTimecode } = await obs.current.call('GetRecordStatus');
        const tc = outputTimecode || '00:00:00.000';
        setTimecode(tc); tcRef.current = tc;
      } catch {}
    }, settings.pollInterval);
    return () => clearInterval(id);
  }, [connected, recording, paused, settings.pollInterval]);

  // ── OBS events
  useEffect(() => {
    const o = obs.current;
    const handler = ({ outputActive, outputState }) => {
      const isPaused  = outputState === 'OBS_WEBSOCKET_OUTPUT_PAUSED';
      const isStopped = outputState === 'OBS_WEBSOCKET_OUTPUT_STOPPED';
      const isStarted = outputState === 'OBS_WEBSOCKET_OUTPUT_STARTED';

      setPaused(isPaused);

      if (isPaused) {
        // Keep recording=true, timecode frozen at current value
      } else if (isStopped) {
        setRecording(false);
        setTimecode('00:00:00.000'); tcRef.current = '00:00:00.000';
      } else {
        setRecording(outputActive);
        if (isStarted && settings.resetOnRec) setStamps([]);
      }
    };
    o.on('RecordStateChanged', handler);
    return () => o.off('RecordStateChanged', handler);
  }, []);

  // ── Electron hotkey → addStamp (via ref to avoid stale closure)
  useEffect(() => {
    if (!window.electron) return;
    return window.electron.onHotkeyTimestamp(({ category }) => addStampRef.current?.(category));
  }, []);

  // ── Marker count → Tray
  useEffect(() => { window.electron?.updateMarkerCount(stamps.length); }, [stamps.length]);

  // ── Autosave
  useEffect(() => {
    const sec = settings.autosaveInterval;
    if (!sec || stamps.length === 0) return;
    const id = setInterval(() => {
      localStorage.setItem('obs-recovery', JSON.stringify({
        stamps, count: stamps.length,
        savedAt: new Date().toISOString(),
        activeCategory,
      }));
    }, sec * 1000);
    return () => clearInterval(id);
  }, [stamps, activeCategory, settings.autosaveInterval]);

  // ── Auto-connect
  useEffect(() => { if (autoConnect) connect(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [obsDetectedFps, setObsDetectedFps] = useState(null);

  const connect = async () => {
    localStorage.setItem('obs-host',     host);
    localStorage.setItem('obs-port',     port);
    localStorage.setItem('obs-password', password);
    localStorage.setItem('obs-auto',     autoConnect ? '1' : '0');
    setConnecting(true); setConnError('');
    try {
      await obs.current.connect(`ws://${host}:${port}`, password || undefined);
      setConnected(true);
      const { outputActive, outputPaused } = await obs.current.call('GetRecordStatus');
      setRecording(outputActive || (outputPaused ?? false));
      setPaused(outputPaused ?? false);
      try {
        const { fpsNumerator, fpsDenominator } = await obs.current.call('GetVideoSettings');
        setObsDetectedFps(Math.round(fpsNumerator / fpsDenominator));
      } catch {}
    } catch (e) {
      setConnError(e.message || 'Verbindung fehlgeschlagen');
    } finally { setConnecting(false); }
  };

  const disconnect = async () => {
    await obs.current.disconnect();
    setConnected(false); setRecording(false); setPaused(false); setObsDetectedFps(null);
  };

  const addStamp = useCallback(function addStamp(catOverride) {
    const tc  = tcRef.current;
    const id  = Date.now();
    const cat = catOverride || activeCategory || flags[0]?.id;
    setStamps(prev => [{ id, timecode: tc, category: cat, label: labelInput.trim(), createdAt: new Date().toISOString() }, ...prev]);
    setFlashId(id);
    setLabelInput('');
    setTimeout(() => setFlashId(null), 500);
    labelRef.current?.focus();
  }, [activeCategory, labelInput, flags]);
  addStampRef.current = addStamp;

  const doExport = async (format) => {
    const sorted = [...stamps].sort((a, b) => tcToSec(a.timecode) - tcToSec(b.timecode));
    const map = {
      txt:      { content: exportTXT(sorted, flags),      name: 'timestamps.txt', filters: [{ name: 'Text', extensions: ['txt'] }] },
      chapters: { content: exportChapters(sorted, flags), name: 'chapters.txt',   filters: [{ name: 'Text', extensions: ['txt'] }] },
      edl:      { content: exportEDL(sorted, flags, obsDetectedFps ?? settings.recordingFps ?? 60), name: 'markers.edl', filters: [{ name: 'EDL', extensions: ['edl'] }] },
    };
    const { content, name, filters } = map[format];
    if (window.electron) { await window.electron.saveFile({ content, defaultName: name, filters }); }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' })); a.download = name; a.click(); }
  };

  const lastFlag = flags.find(f => f.id === (stamps[0]?.category || activeCategory));

  return (
    <div className="admin-root">

      {!onboardingDone && (
        <Onboarding
          onDone={finishOnboarding}
          host={host} setHost={setHost}
          port={port} setPort={setPort}
          password={password} setPassword={setPassword}
          connect={connect} connecting={connecting}
          connError={connError} connected={connected}
        />
      )}

      {showCloseModal && (
        <div className="modal-overlay">
          <div className="modal">
            <div className="modal-title">Im Hintergrund weiterlaufen?</div>
            <div className="modal-body">
              Hotkeys bleiben aktiv. Über das Tray-Icon kannst du die App jederzeit wieder öffnen oder beenden.
            </div>
            <div className="modal-actions">
              <button className="primary-btn" onClick={() => { setShowCloseModal(false); window.electron.sendCloseResponse('background'); }}>
                Im Hintergrund weiterlaufen
              </button>
              <button className="ghost-btn" onClick={() => { setShowCloseModal(false); window.electron.sendCloseResponse('quit'); }}>
                Beenden
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Sidebar ── */}
      <aside className="sidebar">
        <div className="logo">
          <span className="logo-mark">◎</span>
          <div>
            <div className="logo-title">OBS MARKER</div>
            <div className="logo-sub">Timestamp Tool</div>
          </div>
        </div>

        <div className={`conn-badge ${connected ? 'ok' : 'err'}`}>
          <span className="conn-dot" />
          {connected ? 'OBS VERBUNDEN' : 'NICHT VERBUNDEN'}
        </div>

        <nav className="nav">
          {NAV_TABS.map(t => (
            <button key={t.id} className={`nav-btn${activeTab === t.id ? ' active' : ''}`} onClick={() => setActiveTab(t.id)}>
              <span className="nav-icon">{t.icon}</span>
              <span className="nav-label">{t.label}</span>
              {t.id === 'obs' && <span className={`obs-dot ${connected ? 'on' : 'off'}`} />}
              {t.id === 'flags' && flags.length > 0 && <span className="badge-count">{flags.length}</span>}
              {t.id === 'marker' && stamps.length > 0 && <span className="badge-count">{stamps.length}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-timer">
          <div className="st-profile">LETZTER MARKER</div>
          <div className={`st-time ${recording && !paused ? 'running' : paused ? 'paused-rec' : 'stopped'}`}>
            {timecode.slice(0, 8)}
          </div>
          <div className={`st-status${recording && !paused ? ' running' : paused ? ' paused-rec' : ''}`}>
            {recording && !paused ? '▶ REC LÄUFT' : paused ? '⏸ PAUSIERT' : '■ GESTOPPT'}
          </div>
        </div>
      </aside>

      {/* ── Main ── */}
      <main className="main-content">
        <div className="content-header">
          <div className="content-title">{NAV_TABS.find(t => t.id === activeTab)?.label}</div>
          {activeTab === 'marker' && recording && !paused && (
            <div className="conn-badge ok" style={{ margin: 0, padding: '4px 10px', animation: 'pulse-err 1.5s infinite' }}>
              <span className="conn-dot" style={{ background: 'var(--red)' }} />REC
            </div>
          )}
          {activeTab === 'marker' && paused && (
            <div className="conn-badge" style={{ margin: 0, padding: '4px 10px', background: '#1a1400', borderColor: '#4a3800', color: 'var(--yellow)' }}>
              <span className="conn-dot" style={{ background: 'var(--yellow)' }} />PAUSIERT
            </div>
          )}
        </div>

        {settings.showRecoveryBanner && recovery && (
          <RecoveryBanner recovery={recovery} onRestore={restoreFromRecovery} onDismiss={dismissRecovery} />
        )}

        <div className="content-scroll">
          {activeTab === 'marker' && (
            <MarkerTab
              flags={flags} stamps={stamps} setStamps={setStamps} sortNewest={settings.sortNewest}
              timecode={timecode} recording={recording} paused={paused} connected={connected}
              activeCategory={activeCategory} setActiveCategory={setActiveCategory}
              labelInput={labelInput} setLabelInput={setLabelInput}
              labelRef={labelRef} flashId={flashId}
              onAdd={addStamp} onExport={doExport}
            />
          )}
          {activeTab === 'flags' && (
            <FlagsTab flags={flags} setFlags={setFlags} hotkeys={hotkeys} onHotkeysChange={handleHotkeysChange} />
          )}
          {activeTab === 'obs' && (
            <OBSTab
              host={host} setHost={setHost} port={port} setPort={setPort}
              password={password} setPassword={setPassword}
              connected={connected} connecting={connecting} connError={connError}
              connect={connect} disconnect={disconnect} recording={recording} paused={paused}
              autoConnect={autoConnect} setAutoConnect={setAutoConnect}
            />
          )}
          {activeTab === 'hotkeys' && (
            <HotkeysTab flags={flags} hotkeys={hotkeys} onHotkeysChange={handleHotkeysChange} />
          )}
          {activeTab === 'settings' && (
            <SettingsTab settings={settings} onSave={saveSettings} flags={flags} setFlags={setFlags} stamps={stamps} obsDetectedFps={obsDetectedFps} />
          )}
        </div>

        {activeTab === 'marker' && (
          <div className="hotkey-bar">
            <span className="hi-label">HOTKEYS</span>
            <span className="hi-keys">
              {flags.filter(f => hotkeys[f.id]).map(f => (
                <span key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <kbd>{hotkeys[f.id]}</kbd>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: f.color, flexShrink: 0 }} />
                  {f.name}
                </span>
              ))}
              {!flags.some(f => hotkeys[f.id]) && (
                <span style={{ color: 'var(--muted)', fontStyle: 'italic' }}>Keine Hotkeys belegt</span>
              )}
            </span>
            <span className="hi-divider" />
            <span className="hi-keys">
              <span><kbd>Enter</kbd> Mit Label</span>
            </span>
          </div>
        )}
      </main>
    </div>
  );
}
