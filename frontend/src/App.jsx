import { useState, useEffect, useRef, useCallback, useContext } from 'react';
import OBSWebSocket from 'obs-websocket-js';
import { LangContext, useT, translate } from './i18n';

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
  { label: 'green',   value: '#2dff8f' },
  { label: 'cyan',    value: '#00e5ff' },
  { label: 'magenta', value: '#ff2dd4' },
  { label: 'yellow',  value: '#ffcc00' },
  { label: 'orange',  value: '#ff6b1a' },
  { label: 'white',   value: '#e8e8ff' },
];

const DEFAULT_FLAGS_BY_LANG = {
  de: [
    { id: 'highlight', name: 'Highlight', color: '#2dff8f' },
    { id: 'cut',       name: 'Cut',       color: '#ff5933' },
    { id: 'scene',     name: 'Szene',     color: '#4d9eff' },
    { id: 'note',      name: 'Notiz',     color: '#c857ff' },
    { id: 'error',     name: 'Fehler',    color: '#ffcc00' },
  ],
  en: [
    { id: 'highlight', name: 'Highlight', color: '#2dff8f' },
    { id: 'cut',       name: 'Cut',       color: '#ff5933' },
    { id: 'scene',     name: 'Scene',     color: '#4d9eff' },
    { id: 'note',      name: 'Note',      color: '#c857ff' },
    { id: 'error',     name: 'Error',     color: '#ffcc00' },
  ],
  ja: [
    { id: 'highlight', name: 'ハイライト', color: '#2dff8f' },
    { id: 'cut',       name: 'カット',     color: '#ff5933' },
    { id: 'scene',     name: 'シーン',     color: '#4d9eff' },
    { id: 'note',      name: 'メモ',       color: '#c857ff' },
    { id: 'error',     name: 'エラー',     color: '#ffcc00' },
  ],
  es: [
    { id: 'highlight', name: 'Highlight', color: '#2dff8f' },
    { id: 'cut',       name: 'Corte',     color: '#ff5933' },
    { id: 'scene',     name: 'Escena',    color: '#4d9eff' },
    { id: 'note',      name: 'Nota',      color: '#c857ff' },
    { id: 'error',     name: 'Error',     color: '#ffcc00' },
  ],
  pt: [
    { id: 'highlight', name: 'Highlight', color: '#2dff8f' },
    { id: 'cut',       name: 'Corte',     color: '#ff5933' },
    { id: 'scene',     name: 'Cena',      color: '#4d9eff' },
    { id: 'note',      name: 'Nota',      color: '#c857ff' },
    { id: 'error',     name: 'Erro',      color: '#ffcc00' },
  ],
  fr: [
    { id: 'highlight', name: 'Highlight', color: '#2dff8f' },
    { id: 'cut',       name: 'Coupe',     color: '#ff5933' },
    { id: 'scene',     name: 'Scène',     color: '#4d9eff' },
    { id: 'note',      name: 'Note',      color: '#c857ff' },
    { id: 'error',     name: 'Erreur',    color: '#ffcc00' },
  ],
};

const DEFAULT_FLAG_IDS = new Set(['highlight', 'cut', 'scene', 'note', 'error']);

function getDefaultFlags(lang) {
  return DEFAULT_FLAGS_BY_LANG[lang] ?? DEFAULT_FLAGS_BY_LANG.de;
}

const DEFAULT_FLAGS = getDefaultFlags('de');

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
  const t = useT();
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
          {t('marker.add')}
        </button>
        <button
          className="ctrl-btn ctrl-reset"
          onClick={() => { if (stamps.length && confirm(t('marker.confirmClear'))) setStamps([]); }}
        >
          {t('marker.reset')}
        </button>
      </div>

      <input
        ref={labelRef}
        value={labelInput}
        onChange={e => setLabelInput(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') onAdd(); }}
        placeholder={t('marker.labelPlaceholder')}
        className="inp"
        style={{ marginBottom: 24 }}
      />

      {/* ── Marker list ── */}
      <div className="section-label">{t('marker.listTitle', { count: stamps.length })}</div>
      <div className="marker-list">
        {sorted.length === 0 ? (
          <div className="empty-state" style={{ padding: '20px 14px' }}>{t('marker.empty')}</div>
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
                {s.label || t('marker.noLabel')}
              </span>
              <button className="icon-btn danger" onClick={() => setStamps(prev => prev.filter(x => x.id !== s.id))}>×</button>
            </div>
          );
        })}
      </div>

      {/* ── Export ── */}
      {stamps.length > 0 && (
        <>
          <div className="section-label" style={{ marginTop: 24 }}>{t('marker.exportTitle')}</div>
          <div className="export-row">
            {[
              { id: 'txt',      ext: 'TXT',      descKey: 'marker.exportTxt'      },
              { id: 'chapters', ext: 'CHAPTERS',  descKey: 'marker.exportChapters' },
              { id: 'edl',      ext: 'EDL',       descKey: 'marker.exportEdl'      },
            ].map(f => (
              <button key={f.id} className="export-btn" onClick={() => onExport(f.id)}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--green)', fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: '0.06em' }}>.{f.ext}</span>
                <span style={{ fontSize: 10, color: 'var(--muted)' }}>{t(f.descKey)}</span>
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
  const t = useT();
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
      <div className="section-label">{t('flags.activeTitle', { count: flags.length })}</div>

      {flags.length === 0 ? (
        <div className="empty-state">{t('flags.empty')}</div>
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
                <button className="icon-btn" onClick={() => moveFlag(i, -1)} disabled={i === 0} title={t('flags.moveUp')}>↑</button>
                <button className="icon-btn" onClick={() => moveFlag(i,  1)} disabled={i === flags.length - 1} title={t('flags.moveDown')}>↓</button>
                <button className="icon-btn danger" onClick={() => removeFlag(flag.id)} title={t('flags.delete')}>✕</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="section-label" style={{ marginTop: 24 }}>{t('flags.addTitle')}</div>
      <div className="obs-form">
        <div className="form-group">
          <label className="form-label">{t('flags.nameLabel')}</label>
          <input
            className="inp"
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') addFlag(); }}
            placeholder={t('flags.namePlaceholder')}
          />
        </div>
        <div className="form-group">
          <label className="form-label">{t('flags.colorLabel')}</label>
          <div className="flag-color-row">
            {PRESET_COLORS.map(c => (
              <button
                key={c}
                className={`flag-swatch${color === c ? ' active' : ''}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
              />
            ))}
            <input type="color" value={color} onChange={e => setColor(e.target.value)} className="flag-color-pick" title={t('flags.customColor')} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <span className="flag-dot" style={{ background: color, width: 12, height: 12 }} />
            <span style={{ fontSize: 11, color: 'var(--text-dim)', fontFamily: 'var(--font-mono)' }}>{color}</span>
          </div>
        </div>
        <button className="primary-btn" onClick={addFlag} disabled={!name.trim()}>
          {t('flags.addBtn')}
        </button>
      </div>
    </div>
  );
}

// ── OBS Tab ───────────────────────────────────────────────────────────────────

function OBSTab({ host, setHost, port, setPort, password, setPassword, connected, connecting, connError, connect, disconnect, recording, paused, autoConnect, setAutoConnect }) {
  const t = useT();
  return (
    <div className="panel">
      <div className="section-label">{t('obs.sectionTitle')}</div>

      <div className={`obs-status ${connected ? 'connected' : 'disconnected'}`}>
        <span className="status-dot-lg" />
        <span>
          {connected
            ? `${t('obs.statusConnected')}${paused ? `  ·  ${t('obs.statusRecPaused')}` : recording ? `  ·  ${t('obs.statusRecRunning')}` : ''}`
            : t('obs.statusDisconnected')}
        </span>
        {connected && (
          <button className="ghost-btn small" style={{ marginLeft: 'auto' }} onClick={disconnect}>
            {t('obs.disconnect')}
          </button>
        )}
      </div>

      {connError && <div className="error-box">⚠ {connError}</div>}

      {!connected && !connError && (
        <div className="obs-warning-box">{t('obs.warning')}</div>
      )}

      {!connected && (
        <div className="obs-form">
          <div className="form-row">
            <div className="form-group" style={{ flex: 1 }}>
              <label className="form-label">{t('obs.hostLabel')}</label>
              <input className="inp mono" value={host} onChange={e => setHost(e.target.value)} placeholder={t('obs.hostPlaceholder')} />
            </div>
            <div className="form-group" style={{ width: 110 }}>
              <label className="form-label">{t('obs.portLabel')}</label>
              <input className="inp mono" value={port} onChange={e => setPort(e.target.value)} placeholder={t('obs.portPlaceholder')} />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">{t('obs.passwordLabel')}</label>
            <input className="inp" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder={t('obs.passwordPlaceholder')} />
          </div>
          <div className="check-row">
            <label className="check-label">
              <input type="checkbox" checked={autoConnect} onChange={e => setAutoConnect(e.target.checked)} />
              <span>{t('obs.autoConnect')}</span>
            </label>
          </div>
          <button className="primary-btn" onClick={connect} disabled={connecting} style={{ marginTop: 12 }}>
            {connecting ? t('obs.connecting') : t('obs.connect')}
          </button>
        </div>
      )}
    </div>
  );
}

// ── Hotkeys Tab ───────────────────────────────────────────────────────────────

function HotkeysTab({ flags, hotkeys, onHotkeysChange }) {
  const t = useT();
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
      <div className="section-label">{t('hotkeys.sectionTitle')}</div>

      {conflict && (
        <div className="hotkey-conflict-banner">
          <span dangerouslySetInnerHTML={{ __html: t('hotkeys.conflict', { hotkey: `<strong>${conflict.hotkey}</strong>`, name: `<strong>${conflict.conflictsWith}</strong>` }) }} />
          <button className="icon-btn" onClick={() => setConflict(null)}>✕</button>
        </div>
      )}

      {flags.length === 0 ? (
        <div className="empty-state">{t('hotkeys.noFlags')}</div>
      ) : (
        <div className="hotkey-group">
          <div className="hotkey-group-label green">{t('hotkeys.flagsGroup')}</div>
          <div className="hotkey-list">
            {flags.map(flag => (
              <div key={flag.id} className={`hotkey-item${listening === flag.id ? ' capturing' : ''}`}>
                <div className="hk-action">
                  <span className="hk-icon" style={{ color: flag.color }}>◎</span>
                  <div>
                    <div className="hk-label">{flag.name.toUpperCase()}</div>
                    <div className="hk-desc">{t('hotkeys.setMarker', { name: flag.name })}</div>
                  </div>
                </div>
                <div className="hk-controls">
                  {hotkeys[flag.id]
                    ? <><kbd className="hk-key">{hotkeys[flag.id]}</kbd>
                        <button className="icon-btn danger" onClick={() => clearHotkey(flag.id)} title={t('hotkeys.remove')}>✕</button></>
                    : <span className="hk-empty">—</span>}
                  <button
                    className={`capture-btn${listening === flag.id ? ' active' : ''}`}
                    onClick={() => listening === flag.id ? stopCapture() : startCapture(flag.id)}
                  >
                    {listening === flag.id ? '…' : t('hotkeys.assign')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="hotkey-note">
        {t('hotkeys.notePre')}<strong>{t('hotkeys.assign')}</strong>{t('hotkeys.noteMid')}<kbd>Escape</kbd>{t('hotkeys.noteSuf')}
      </div>
    </div>
  );
}

// ── Settings Tab ─────────────────────────────────────────────────────────────

// ── Recovery Banner ───────────────────────────────────────────────────────────

function RecoveryBanner({ recovery, onRestore, onDismiss }) {
  const t    = useT();
  const lang = useContext(LangContext);
  if (!recovery) return null;
  const LOCALES = { de: 'de-DE', en: 'en-US', ja: 'ja-JP', es: 'es-ES', pt: 'pt-BR', fr: 'fr-FR' };
  const savedAt = new Date(recovery.savedAt).toLocaleTimeString(LOCALES[lang] ?? 'en-US', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="recovery-banner">
      <div className="rb-icon">⚡</div>
      <div className="rb-text">
        <strong>{t('recovery.text', { count: recovery.count })}</strong>
        <span className="rb-at"> ({t('recovery.savedAt', { time: savedAt })})</span>
      </div>
      <div className="rb-actions">
        <button className="rb-btn resume"  onClick={onRestore}>{t('recovery.restore')}</button>
        <button className="rb-btn dismiss" onClick={onDismiss}>{t('recovery.dismiss')}</button>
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

function SettingsTab({ settings, onSave, flags, setFlags, stamps, obsDetectedFps, lang, setLang }) {
  const t = useT();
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
        <div className="settings-group-title">{t('settings.groupAppearance')}</div>
        <SettingRow name={t('settings.accentColor')} desc={t('settings.accentColorDesc')}>
          <div className="accent-presets">
            {ACCENT_PRESETS.map(p => (
              <button
                key={p.value}
                className={`accent-preset${(draft.accentColor ?? '#2dff8f') === p.value ? ' active' : ''}`}
                style={{ background: p.value, boxShadow: (draft.accentColor ?? '#2dff8f') === p.value ? `0 0 12px ${p.value}88` : 'none' }}
                onClick={() => upd('accentColor', p.value)}
                title={t('accent.' + p.label)}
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
        <div className="settings-group-title">{t('settings.groupBehavior')}</div>
        <SettingRow name={t('settings.polling')} desc={t('settings.pollingDesc')}>
          <input type="range" min={50} max={500} step={50} className="slider"
            style={{ width: 130 }} value={pollMs}
            onChange={e => upd('pollInterval', Number(e.target.value))} />
          <span className="setting-value">{pollMs}</span>
          <span className="setting-hint-end">{t('settings.pollingUnit')}</span>
        </SettingRow>
        <SettingRow name={t('settings.resetOnRec')} desc={t('settings.resetOnRecDesc')}>
          <ToggleSwitch checked={draft.resetOnRec ?? false} onChange={e => upd('resetOnRec', e.target.checked)} />
        </SettingRow>
        <SettingRow name={t('settings.sortNewest')} desc={t('settings.sortNewestDesc')}>
          <ToggleSwitch checked={draft.sortNewest ?? false} onChange={e => upd('sortNewest', e.target.checked)} />
        </SettingRow>
        <SettingRow name={t('settings.autosave')} desc={t('settings.autosaveDesc')}>
          <span className="setting-value">{draft.autosaveInterval ?? 300}s</span>
          <input type="range" min={30} max={600} step={30} className="slider"
            style={{ width: 130 }}
            value={draft.autosaveInterval ?? 300}
            onChange={e => upd('autosaveInterval', Number(e.target.value))} />
          <span className="setting-hint-end">{Math.round((draft.autosaveInterval ?? 300) / 60)} {t('settings.autosaveUnitMin')}</span>
        </SettingRow>
      </div>

      {/* ── App ── */}
      <div className="settings-group">
        <div className="settings-group-title">{t('settings.groupApp')}</div>
        <SettingRow name={t('settings.recoveryBanner')} desc={t('settings.recoveryBannerDesc')}>
          <ToggleSwitch checked={draft.showRecoveryBanner ?? true} onChange={e => upd('showRecoveryBanner', e.target.checked)} />
        </SettingRow>
      </div>

      {/* ── Sprache ── */}
      <div className="settings-group">
        <div className="settings-group-title">{t('settings.groupLanguage')}</div>
        <SettingRow name={t('settings.language')} desc={t('settings.languageDesc')}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {[
              { code: 'de', label: 'DE' },
              { code: 'en', label: 'EN' },
              { code: 'ja', label: 'JA' },
              { code: 'es', label: 'ES' },
              { code: 'pt', label: 'PT' },
              { code: 'fr', label: 'FR' },
            ].map(l => (
              <button
                key={l.code}
                className={`ghost-btn small${lang === l.code ? ' active' : ''}`}
                onClick={() => setLang(l.code)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </SettingRow>
      </div>

      {/* ── Export ── */}
      <div className="settings-group">
        <div className="settings-group-title">{t('settings.groupExport')}</div>
        <SettingRow name={t('settings.fps')} desc={t('settings.fpsDesc')}>
          {obsDetectedFps ? (
            <span className="setting-value" style={{ color: 'var(--green)' }}>
              {obsDetectedFps} {t('settings.fpsUnit')} <span style={{ opacity: 0.5, fontSize: '0.85em' }}>{t('settings.fpsFromObs')}</span>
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
              <span className="setting-hint-end">{t('settings.fpsUnit')}</span>
            </>
          )}
        </SettingRow>
      </div>

      {/* ── Daten ── */}
      <div className="settings-group">
        <div className="settings-group-title">{t('settings.groupData')}</div>
        <SettingRow name={t('settings.resetFlags')} desc={t('settings.resetFlagsDesc')}>
          <button className="ghost-btn small" onClick={() => { if (confirm(t('settings.confirmResetFlags'))) setFlags(getDefaultFlags(lang)); }}>
            {t('settings.resetFlagsBtn')}
          </button>
        </SettingRow>
        <SettingRow name={t('settings.activeMarkers')} desc={t('settings.activeMarkersDesc')}>
          <span className="setting-value">{stamps.length}</span>
        </SettingRow>
        <SettingRow name={t('settings.dataLocation')} desc={t('settings.dataLocationDesc')}>
          <code className="setting-path">%APPDATA%\obs-timestamps\</code>
        </SettingRow>
      </div>

      {/* ── Info ── */}
      <div className="settings-group">
        <div className="settings-group-title">{t('settings.groupInfo')}</div>
        <SettingRow name={t('settings.version')}>
          <span className="setting-path">{version ? `v${version}` : '—'}</span>
        </SettingRow>
        <SettingRow name={t('settings.obsWebSocket')}>
          <span className="setting-path">v5</span>
        </SettingRow>
      </div>

      <div className="save-bar">
        <button className={`primary-btn${saved ? ' saved' : ''}`} onClick={save}>
          {saved ? t('settings.saved') : t('settings.save')}
        </button>
      </div>
    </div>
  );
}

// ── Onboarding ────────────────────────────────────────────────────────────────

const OB_STEPS = ['welcome', 'websocket', 'connect', 'marker', 'export'];

const OB_LANGS = [
  { code: 'de', label: 'Deutsch'    },
  { code: 'en', label: 'English'    },
  { code: 'ja', label: '日本語'     },
  { code: 'es', label: 'Español'    },
  { code: 'pt', label: 'Português'  },
  { code: 'fr', label: 'Français'   },
];

function Onboarding({ onDone, host, setHost, port, setPort, password, setPassword, connect, connecting, connError, connected, lang, setLang }) {
  const t = useT();
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (connected && step === 2) {
      const timer = setTimeout(() => setStep(3), 1300);
      return () => clearTimeout(timer);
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
            <div className="ob-title">{t('ob.welcome.line1')}<br />{t('ob.welcome.line2')}</div>

            <div className="ob-lang-picker">
              {OB_LANGS.map(l => (
                <button
                  key={l.code}
                  className={`ob-lang-btn${lang === l.code ? ' active' : ''}`}
                  onClick={() => setLang(l.code)}
                >
                  {l.label}
                </button>
              ))}
            </div>

            <p className="ob-desc">{t('ob.welcome.desc')}</p>
            <div className="ob-actions">
              <button className="primary-btn" style={{ padding: '11px 36px', fontSize: 14 }} onClick={next}>
                {t('ob.welcome.start')}
              </button>
              <button className="ob-skip-btn" onClick={onDone}>{t('ob.welcome.skip')}</button>
            </div>
          </>)}

          {/* ── 2. WebSocket ── */}
          {step === 1 && (<>
            <div className="ob-icon" style={{ fontSize: 42 }}>📡</div>
            <div className="ob-title">{t('ob.ws.line1')}<br />{t('ob.ws.line2')}</div>
            <p className="ob-desc" style={{ marginBottom: 16 }}>{t('ob.ws.desc')}</p>
            <div className="ob-steps">
              <div className="ob-step-item">
                <div className="ob-step-num">1</div>
                <div className="ob-step-text">{t('ob.ws.step1')}</div>
              </div>
              <div className="ob-step-item">
                <div className="ob-step-num">2</div>
                <div className="ob-step-text">
                  {t('ob.ws.step2pre')}<code>{t('ob.ws.step2menu')}</code>{t('ob.ws.step2sep')}<code>{t('ob.ws.step2item')}</code>
                </div>
              </div>
              <div className="ob-step-item">
                <div className="ob-step-num">3</div>
                <div className="ob-step-text">
                  <code>{t('ob.ws.step3code')}</code>{t('ob.ws.step3suf')}
                </div>
              </div>
              <div className="ob-step-item">
                <div className="ob-step-num">4</div>
                <div className="ob-step-text">
                  {t('ob.ws.step4pre')}<code>4455</code>{t('ob.ws.step4suf')}<strong>{t('ob.ws.step4confirm')}</strong>
                </div>
              </div>
            </div>
            <div className="ob-actions">
              <button className="primary-btn" style={{ padding: '11px 36px', fontSize: 14 }} onClick={next}>
                {t('ob.ws.next')}
              </button>
            </div>
          </>)}

          {/* ── 3. Connect ── */}
          {step === 2 && (<>
            <div className="ob-icon" style={{ fontSize: 40 }}>⚡</div>
            <div className="ob-title">{t('ob.connect.title')}</div>

            {connected ? (
              <div className="ob-connect-success">
                <div className="ob-success-icon">✓</div>
                <div className="ob-success-label">{t('ob.connect.success')}</div>
                <p style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>{t('ob.connect.next')}</p>
              </div>
            ) : (<>
              <p className="ob-desc" style={{ marginBottom: 14 }}>{t('ob.connect.desc')}</p>
              {connError && (
                <div className="error-box" style={{ width: '100%', marginBottom: 12 }}>⚠ {connError}</div>
              )}
              <div className="ob-form">
                <div className="ob-form-row" style={{ marginBottom: 12 }}>
                  <div className="form-group" style={{ flex: 1 }}>
                    <label className="form-label">{t('obs.hostLabel')}</label>
                    <input className="inp mono" value={host} onChange={e => setHost(e.target.value)} placeholder={t('obs.hostPlaceholder')} />
                  </div>
                  <div className="form-group" style={{ width: 100 }}>
                    <label className="form-label">{t('obs.portLabel')}</label>
                    <input className="inp mono" value={port} onChange={e => setPort(e.target.value)} placeholder={t('obs.portPlaceholder')} />
                  </div>
                </div>
                <div className="form-group" style={{ marginBottom: 16 }}>
                  <label className="form-label">{t('obs.passwordLabel')}</label>
                  <input className="inp" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder={t('obs.passwordPlaceholder')} />
                </div>
              </div>
              <div className="ob-actions">
                <button className="primary-btn" style={{ width: '100%', padding: '11px 0', fontSize: 14 }} onClick={connect} disabled={connecting}>
                  {connecting ? t('obs.connecting') : t('obs.connect')}
                </button>
                <button className="ob-skip-btn" onClick={next}>{t('ob.connect.skip')}</button>
              </div>
            </>)}
          </>)}

          {/* ── 4. Marker ── */}
          {step === 3 && (<>
            <div className="ob-icon" style={{ fontSize: 44 }}>◉</div>
            <div className="ob-title">{t('ob.marker.title')}</div>
            <p className="ob-desc" style={{ marginBottom: 20 }}>{t('ob.marker.desc')}</p>
            <div className="ob-hotkeys">
              <div className="ob-hotkey-card">
                <div className="ob-hotkey-dot" style={{ background: '#2dff8f' }} />
                <div className="ob-hotkey-kbd">F9</div>
                <div className="ob-hotkey-name">{t('ob.marker.f9')}</div>
              </div>
              <div className="ob-hotkey-card">
                <div className="ob-hotkey-dot" style={{ background: '#ff5933' }} />
                <div className="ob-hotkey-kbd">F10</div>
                <div className="ob-hotkey-name">{t('ob.marker.f10')}</div>
              </div>
              <div className="ob-hotkey-card">
                <div className="ob-hotkey-dot" style={{ background: '#4d9eff' }} />
                <div className="ob-hotkey-kbd">ENTER</div>
                <div className="ob-hotkey-name">{t('ob.marker.enter')}</div>
              </div>
            </div>
            <p style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 24, lineHeight: 1.6 }}>
              {t('ob.marker.hint')}
            </p>
            <div className="ob-actions">
              <button className="primary-btn" style={{ padding: '11px 36px', fontSize: 14 }} onClick={next}>
                {t('ob.marker.next')}
              </button>
            </div>
          </>)}

          {/* ── 5. Export ── */}
          {step === 4 && (<>
            <div className="ob-icon" style={{ fontSize: 38 }}>⬇</div>
            <div className="ob-title">{t('ob.export.title')}</div>
            <p className="ob-desc" style={{ marginBottom: 16 }}>{t('ob.export.desc')}</p>
            <div className="ob-exports">
              <div className="ob-export-item featured">
                <div className="ob-export-badge">EDL</div>
                <div>
                  <div className="ob-export-info-name">{t('ob.export.edlName')}</div>
                  <div className="ob-export-info-desc">{t('ob.export.edlDesc')}</div>
                </div>
                <div className="ob-export-tag">{t('ob.export.recommended')}</div>
              </div>
              <div className="ob-export-item">
                <div className="ob-export-badge">TXT</div>
                <div>
                  <div className="ob-export-info-name">{t('ob.export.txtName')}</div>
                  <div className="ob-export-info-desc">{t('ob.export.txtDesc')}</div>
                </div>
              </div>
              <div className="ob-export-item">
                <div className="ob-export-badge">CHAPTERS</div>
                <div>
                  <div className="ob-export-info-name">{t('ob.export.chapName')}</div>
                  <div className="ob-export-info-desc">{t('ob.export.chapDesc')}</div>
                </div>
              </div>
            </div>
            <div className="ob-actions">
              <button className="primary-btn" style={{ padding: '11px 36px', fontSize: 14 }} onClick={onDone}>
                {t('ob.export.start')}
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

  // ── Language — t reads lang state directly to avoid LangContext chicken-and-egg
  const [lang, setLang] = useState(() => localStorage.getItem('obs-lang') || 'de');
  const t = (key, vars) => translate(lang, key, vars);

  function handleLangChange(l) {
    setLang(l);
    localStorage.setItem('obs-lang', l);
    // Update default flag names to match the new language
    setFlags(prev => {
      const isAllDefault = prev.length === DEFAULT_FLAG_IDS.size &&
        prev.every(f => DEFAULT_FLAG_IDS.has(f.id));
      if (!isAllDefault) return prev;
      const newDefaults = getDefaultFlags(l);
      return prev.map(f => ({ ...f, name: (newDefaults.find(d => d.id === f.id)?.name ?? f.name) }));
    });
  }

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
    const initLang = localStorage.getItem('obs-lang') || 'de';
    try { const s = localStorage.getItem('obs-flags'); return s ? JSON.parse(s) : getDefaultFlags(initLang); }
    catch { return getDefaultFlags(initLang); }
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
    <LangContext.Provider value={lang}>
    <div className="admin-root">

      {!onboardingDone && (
        <Onboarding
          onDone={finishOnboarding}
          host={host} setHost={setHost}
          port={port} setPort={setPort}
          password={password} setPassword={setPassword}
          connect={connect} connecting={connecting}
          connError={connError} connected={connected}
          lang={lang} setLang={handleLangChange}
        />
      )}

      {showCloseModal && (
        <div className="modal-overlay">
          <div className="modal">
            <div className="modal-title">{t('modal.closeTitle')}</div>
            <div className="modal-body">{t('modal.closeBody')}</div>
            <div className="modal-actions">
              <button className="primary-btn" onClick={() => { setShowCloseModal(false); window.electron.sendCloseResponse('background'); }}>
                {t('modal.background')}
              </button>
              <button className="ghost-btn" onClick={() => { setShowCloseModal(false); window.electron.sendCloseResponse('quit'); }}>
                {t('modal.quit')}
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
            <div className="logo-title">{t('sidebar.title')}</div>
            <div className="logo-sub">{t('sidebar.subtitle')}</div>
          </div>
        </div>

        <div className={`conn-badge ${connected ? 'ok' : 'err'}`}>
          <span className="conn-dot" />
          {connected ? t('sidebar.connected') : t('sidebar.disconnected')}
        </div>

        <nav className="nav">
          {NAV_TABS.map(tab => (
            <button key={tab.id} className={`nav-btn${activeTab === tab.id ? ' active' : ''}`} onClick={() => setActiveTab(tab.id)}>
              <span className="nav-icon">{tab.icon}</span>
              <span className="nav-label">{t('nav.' + tab.id)}</span>
              {tab.id === 'obs' && <span className={`obs-dot ${connected ? 'on' : 'off'}`} />}
              {tab.id === 'flags' && flags.length > 0 && <span className="badge-count">{flags.length}</span>}
              {tab.id === 'marker' && stamps.length > 0 && <span className="badge-count">{stamps.length}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-timer">
          <div className="st-profile">{t('sidebar.lastMarker')}</div>
          <div className={`st-time ${recording && !paused ? 'running' : paused ? 'paused-rec' : 'stopped'}`}>
            {timecode.slice(0, 8)}
          </div>
          <div className={`st-status${recording && !paused ? ' running' : paused ? ' paused-rec' : ''}`}>
            {recording && !paused ? t('sidebar.recRunning') : paused ? t('sidebar.recPaused') : t('sidebar.recStopped')}
          </div>
        </div>
      </aside>

      {/* ── Main ── */}
      <main className="main-content">
        <div className="content-header">
          <div className="content-title">{t('nav.' + activeTab)}</div>
          {activeTab === 'marker' && recording && !paused && (
            <div className="conn-badge ok" style={{ margin: 0, padding: '4px 10px', animation: 'pulse-err 1.5s infinite' }}>
              <span className="conn-dot" style={{ background: 'var(--red)' }} />{t('header.rec')}
            </div>
          )}
          {activeTab === 'marker' && paused && (
            <div className="conn-badge" style={{ margin: 0, padding: '4px 10px', background: '#1a1400', borderColor: '#4a3800', color: 'var(--yellow)' }}>
              <span className="conn-dot" style={{ background: 'var(--yellow)' }} />{t('header.paused')}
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
            <SettingsTab settings={settings} onSave={saveSettings} flags={flags} setFlags={setFlags}
              stamps={stamps} obsDetectedFps={obsDetectedFps} lang={lang} setLang={handleLangChange} />
          )}
        </div>

        {activeTab === 'marker' && (
          <div className="hotkey-bar">
            <span className="hi-label">{t('hotkeyBar.label')}</span>
            <span className="hi-keys">
              {flags.filter(f => hotkeys[f.id]).map(f => (
                <span key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <kbd>{hotkeys[f.id]}</kbd>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: f.color, flexShrink: 0 }} />
                  {f.name}
                </span>
              ))}
              {!flags.some(f => hotkeys[f.id]) && (
                <span style={{ color: 'var(--muted)', fontStyle: 'italic' }}>{t('hotkeyBar.noKeys')}</span>
              )}
            </span>
            <span className="hi-divider" />
            <span className="hi-keys">
              <span><kbd>Enter</kbd> {t('hotkeyBar.withLabel')}</span>
            </span>
          </div>
        )}
      </main>
    </div>
    </LangContext.Provider>
  );
}
