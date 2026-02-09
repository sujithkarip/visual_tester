import { useState, useRef, useEffect } from 'react';
import './Dashboard.css';

// Row schema:
// {
//    type: 'single' | 'compare',
//    url1: string,
//    url2?: string,
//    status1: ...,
//    status2: ...,
//    data1: ...,
//    data2: ...,
//    id: ...,
//    db_id: ... // ID in database if saved
// }

function App() {
  const [theme, setTheme] = useState('light');

  // Session State
  const [sessions, setSessions] = useState([]);
  const [currentSessionId, setCurrentSessionId] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [editingSessionId, setEditingSessionId] = useState(null);
  const [renameText, setRenameText] = useState('');

  // Delete Modal State
  const [sessionToDelete, setSessionToDelete] = useState(null);
  const [isBatchDelete, setIsBatchDelete] = useState(false);
  const [selectedSessionIds, setSelectedSessionIds] = useState(new Set());

  // Data State
  const [rows, setRows] = useState([]); // Displayed rows for current session
  const [inputUrl, setInputUrl] = useState('');
  const [selectedRow, setSelectedRow] = useState(null);
  const fileInputRef = useRef(null);

  // Apply theme
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Initial Load: Fetch Sessions
  useEffect(() => {
    fetch('http://localhost:8000/sessions')
      .then(r => r.json())
      .then(data => {
        setSessions(data);
        if (data.length > 0) {
          loadSession(data[0].id);
        } else {
          createNewSession("New Session");
        }
      })
      .catch(console.error);
  }, []);

  const toggleTheme = () => setTheme(prev => prev === 'light' ? 'dark' : 'light');

  // --- Session Management ---

  const createNewSession = async (name = "New Audit") => {
    const res = await fetch('http://localhost:8000/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    const newSess = await res.json();
    setSessions(prev => [newSess, ...prev]);
    setCurrentSessionId(newSess.id);
    setRows([]); // Empty rows for new session
  };

  const loadSession = async (id) => {
    setCurrentSessionId(id);
    const res = await fetch(`http://localhost:8000/sessions/${id}/rows`);
    const data = await res.json();
    // DB rows map directly to frontend rows structure mostly, 
    // but ensure 'id' is unique for React key (DB id is good)
    const mapped = data.map(r => ({ ...r, id: r.db_id }));
    setRows(mapped);
  };

  const startRename = (s) => {
    setEditingSessionId(s.id);
    setRenameText(s.name);
  };

  const saveRename = async () => {
    if (!renameText.trim()) return;
    await fetch(`http://localhost:8000/sessions/${editingSessionId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: renameText })
    });
    // Update local list
    setSessions(prev => prev.map(s => s.id === editingSessionId ? { ...s, name: renameText } : s));
    setEditingSessionId(null);
  };

  // Selection Logic
  const toggleSelection = (id) => {
    const newSet = new Set(selectedSessionIds);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setSelectedSessionIds(newSet);
  };

  const toggleSelectAll = () => {
    if (selectedSessionIds.size === sessions.length) {
      setSelectedSessionIds(new Set());
    } else {
      setSelectedSessionIds(new Set(sessions.map(s => s.id)));
    }
  };

  // Delete Logic
  const requestDelete = (s) => {
    setIsBatchDelete(false);
    setSessionToDelete(s);
  };

  const requestBatchDelete = () => {
    if (selectedSessionIds.size === 0) return;
    setIsBatchDelete(true);
    setSessionToDelete(null); // Just opens modal with batch flag
  };

  const confirmDelete = async () => {
    if (isBatchDelete) {
      // Batch Delete
      const ids = Array.from(selectedSessionIds);
      await fetch('http://localhost:8000/sessions/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids })
      });

      const newSessions = sessions.filter(s => !selectedSessionIds.has(s.id));
      setSessions(newSessions);

      // If current session was deleted, switch
      if (selectedSessionIds.has(currentSessionId)) {
        if (newSessions.length > 0) loadSession(newSessions[0].id);
        else {
          setCurrentSessionId(null);
          setRows([]);
          createNewSession();
        }
      }
      setSelectedSessionIds(new Set());
      setIsBatchDelete(false);

    } else {
      // Single Delete
      if (!sessionToDelete) return;
      await fetch(`http://localhost:8000/sessions/${sessionToDelete.id}`, { method: 'DELETE' });

      const newSessions = sessions.filter(sess => sess.id !== sessionToDelete.id);
      setSessions(newSessions);

      if (currentSessionId === sessionToDelete.id) {
        if (newSessions.length > 0) {
          loadSession(newSessions[0].id);
        } else {
          setCurrentSessionId(null);
          setRows([]);
          createNewSession();
        }
      }
      setSessionToDelete(null);
    }
  };

  // --- Row Logic (Add / Parse) ---

  const parseLine = (line) => {
    const parts = line.split(',').map(s => s.trim()).filter(s => s);
    if (parts.length === 0) return null;

    const base = {
      status1: 'pending',
      data1: null,
      created_at: new Date().toISOString()
    };

    if (parts.length >= 2) {
      return {
        type: 'compare',
        url1: formatUrl(parts[0]),
        url2: formatUrl(parts[1]),
        status2: 'pending',
        data2: null,
        ...base
      };
    } else {
      return {
        type: 'single',
        url1: formatUrl(parts[0]),
        ...base
      };
    }
  };

  const addFromInput = () => {
    if (!inputUrl.trim()) return;
    const newRow = parseLine(inputUrl);
    if (newRow) {
      saveAndProcess(newRow);
      setInputUrl('');
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target.result;
      const lines = text.split('\n');
      const newRows = lines.map(l => parseLine(l)).filter(r => r !== null);

      // We process them sequentially in state after saving
      // For UX, we add them all as pending first
      // But we need DB IDs. So we'll iterate save.

      // Optimization: Just add to state with temp ID, then save in background
      // For robustness: Loop and save each, then update state.

      // Let's optimize: save all first then update state
      // Actually, simple batch loop is fine.

      newRows.forEach(r => saveAndProcess(r));
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Save row to DB then start processing
  const saveAndProcess = async (row) => {
    // 1. Save to DB Pending
    const res = await fetch(`http://localhost:8000/sessions/${currentSessionId}/rows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(row)
    });
    const saved = await res.json();

    // 2. Add to Local State with DB ID
    const rowWithId = { ...row, id: saved.id, db_id: saved.id };
    setRows(prev => [rowWithId, ...prev]);

    // 3. Trigger Processing
    processRow(rowWithId);
  };

  const processRow = async (row) => {
    // Update local state to loading
    setRows(prev => prev.map(r => r.id === row.id ? { ...r, status1: 'loading', status2: row.type === 'compare' ? 'loading' : undefined } : r));

    // Processing logic similar to before, but updating DB on result
    const fetchAudit = async (url) => {
      try {
        const res = await fetch('http://localhost:8000/audit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url })
        });
        if (res.ok) return { success: true, data: await res.json() };
        return { success: false, error: 'Failed' };
      } catch (e) {
        return { success: false, error: e.message };
      }
    };

    let res1 = null, res2 = null;
    res1 = await fetchAudit(row.url1);
    if (row.type === 'compare') res2 = await fetchAudit(row.url2);

    // Prepare Update Data
    const updateData = {
      ...row, // base fields
      status1: res1.success ? 'done' : 'error',
      data1: res1.success ? res1.data : null,
      status2: row.type === 'compare' ? (res2.success ? 'done' : 'error') : null,
      data2: row.type === 'compare' ? (res2.success ? res2.data : null) : null,
    };

    // Remove Non-DB fields if any (id is fine, db_id is fine, but body expects specific model)
    // Actually we send the whole object matching RowUpdate model in backend

    await fetch(`http://localhost:8000/sessions/${currentSessionId}/rows/${row.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updateData)
    });

    // Update Local State Final
    setRows(prev => prev.map(r => r.id === row.id ? updateData : r));
  };

  const formatUrl = (u) => (u.startsWith('http') ? u : `https://${u}`);
  const getScreenshot = (data) => {
    const p = data?.web_stats?.screenshot_url;
    if (!p) return null;
    if (p.startsWith('http')) return p;
    return `http://localhost:8000${p}`;
  };

  return (
    <div className="dashboard">

      {/* Sidebar */}
      <div className={`sidebar ${sidebarOpen ? '' : 'closed'}`}>
        <div className="sidebar-header">
          {selectedSessionIds.size > 0 ? (
            <div className="bulk-actions">
              <input
                type="checkbox"
                className="checkbox"
                checked={selectedSessionIds.size === sessions.length}
                onChange={toggleSelectAll}
              />
              <span>{selectedSessionIds.size} selected</span>
              <button className="delete-batch-btn" onClick={requestBatchDelete}>
                Delete
              </button>
            </div>
          ) : (
            <>
              <span>History</span>
              {/* Hidden Select All checkbox for discoverability? Maybe just have it on items for now */}
              <button onClick={() => createNewSession()} style={{ background: 'transparent', border: 'none', cursor: 'pointer', fontSize: '16px' }}>
                +
              </button>
            </>
          )}
        </div>
        <div className="session-list">
          {sessions.map(s => (
            <div
              key={s.id}
              className={`session-item ${s.id === currentSessionId ? 'active' : ''}`}
              onClick={() => loadSession(s.id)}
            >
              {/* Checkbox always visible on hover or if selected */}
              <input
                type="checkbox"
                className="checkbox"
                checked={selectedSessionIds.has(s.id)}
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggleSelection(s.id)}
                style={{ display: (selectedSessionIds.has(s.id)) ? 'block' : undefined }}
              />

              {editingSessionId === s.id ? (
                <input
                  className="rename-input"
                  value={renameText}
                  onChange={e => setRenameText(e.target.value)}
                  onBlur={saveRename}
                  onKeyDown={e => e.key === 'Enter' && saveRename()}
                  autoFocus
                  onClick={e => e.stopPropagation()}
                />
              ) : (
                <>
                  <span className="session-name">{s.name}</span>
                  <button className="edit-btn" onClick={(e) => { e.stopPropagation(); startRename(s); }} title="Rename">
                    ✎
                  </button>
                  <button className="delete-btn" onClick={(e) => { e.stopPropagation(); requestDelete(s); }} title="Delete">
                    🗑
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
        <div className="new-session-btn" onClick={() => createNewSession()}>
          + New Session
        </div>
      </div>

      {/* Toolbar & Main Content Wrapper */}
      <div className={`dashboard-body ${sidebarOpen ? '' : 'full-width'}`}>
        <div className="toolbar">
          <div className="logo-section">
            <button className="hamburger-btn" onClick={() => setSidebarOpen(!sidebarOpen)}>
              ☰
            </button>
            <h1>🚀 Audit Dashboard</h1>
          </div>

          <div className="controls">
            {/* Controls same as before */}
            <button className="theme-toggle" onClick={toggleTheme}> {theme === 'light' ? '🌙' : '☀️'} </button>
            <div className="input-wrapper">
              <input
                className="url-input"
                placeholder="url1 or url1,url2"
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && addFromInput()}
              />
            </div>
            <button className="primary-btn" onClick={addFromInput}>+ Add</button>
            <button className="secondary-btn" onClick={() => fileInputRef.current.click()}>Import .txt</button>
            <input type="file" ref={fileInputRef} className="hidden-file-input" accept=".txt" onChange={handleFileUpload} />
          </div>
        </div>

        <div className="main-content">
          {/* Same Table Logic */}
          {rows.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">📂</div>
              <h3>{sessions.length === 0 ? 'Create a Session' : 'Empty Session'}</h3>
              <p>Add URLs to start auditing.</p>
            </div>
          ) : (
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th className="col-type">Type</th>
                    <th className="col-status">Status</th>
                    <th className="col-url">URL</th>
                    <th className="col-title">Page Title</th>
                    <th className="col-metric">Load Time</th>
                    <th className="col-metric">Latency</th>
                    <th className="col-metric">H1</th>
                    <th className="col-screenshot">Img</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={row.id}>
                      {/* Row content same as before ... */}
                      <td className="col-type">{row.type === 'compare' ? 'VS' : '•'}</td>
                      <td>
                        <div className="split-cell">
                          <Badge status={row.status1} data={row.data1} />
                          {row.type === 'compare' && <Badge status={row.status2} data={row.data2} />}
                        </div>
                      </td>
                      <td>
                        <div className="split-cell">
                          <a href={row.url1} target="_blank" rel="noreferrer" className="url-cell">{row.url1}</a>
                          {row.type === 'compare' && (
                            <a href={row.url2} target="_blank" rel="noreferrer" className="url-cell">{row.url2}</a>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="split-cell">
                          <div className="sub-row" title={row.data1?.web_stats?.title}>{row.data1?.web_stats?.title || '-'}</div>
                          {row.type === 'compare' && <div className="sub-row secondary" title={row.data2?.web_stats?.title}>{row.data2?.web_stats?.title || '-'}</div>}
                        </div>
                      </td>
                      <td className="col-metric">
                        <div className="split-cell">
                          <span className="metric-value">{fmtNum(row.data1?.web_stats?.load_time_ms, 'ms')}</span>
                          {row.type === 'compare' && <span className="metric-value">{fmtNum(row.data2?.web_stats?.load_time_ms, 'ms')}</span>}
                        </div>
                      </td>
                      <td className="col-metric">
                        <div className="split-cell">
                          <span className="metric-value">{fmtNum(row.data1?.network_stats?.latency_ms, 'ms')}</span>
                          {row.type === 'compare' && <span className="metric-value">{fmtNum(row.data2?.network_stats?.latency_ms, 'ms')}</span>}
                        </div>
                      </td>
                      <td className="col-metric">
                        <div className="split-cell">
                          <span className="metric-value">{row.data1?.web_stats?.h1_count ?? '-'}</span>
                          {row.type === 'compare' && <span className="metric-value">{row.data2?.web_stats?.h1_count ?? '-'}</span>}
                        </div>
                      </td>
                      <td className="col-screenshot">
                        <div className="thumb-group">
                          <Thumb src={getScreenshot(row.data1)} onClick={() => setSelectedRow(row)} loading={row.status1 === 'loading'} />
                          {row.type === 'compare' && <Thumb src={getScreenshot(row.data2)} onClick={() => setSelectedRow(row)} loading={row.status2 === 'loading'} />}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Screen Modal */}
      {selectedRow && (
        <div className="modal-overlay" onClick={() => setSelectedRow(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{selectedRow.type === 'compare' ? 'Comparison View' : 'Audit Details'}</h3>
              <button className="close-btn" onClick={() => setSelectedRow(null)}>×</button>
            </div>
            <div className="compare-container">
              <div className="compare-pane">
                <div className="pane-header">{selectedRow.url1}</div>
                {getScreenshot(selectedRow.data1) ? <img src={getScreenshot(selectedRow.data1)} className="full-img" alt="Left" /> : <p style={{ padding: '20px', textAlign: 'center' }}>No Screenshot</p>}
              </div>
              {selectedRow.type === 'compare' && (
                <div className="compare-pane">
                  <div className="pane-header">{selectedRow.url2}</div>
                  {getScreenshot(selectedRow.data2) ? <img src={getScreenshot(selectedRow.data2)} className="full-img" alt="Right" /> : <p style={{ padding: '20px', textAlign: 'center' }}>No Screenshot</p>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {(sessionToDelete || isBatchDelete) && (
        <div className="modal-overlay" onClick={() => { setSessionToDelete(null); setIsBatchDelete(false); }}>
          <div className="modal-content" style={{ width: '400px', height: 'auto', padding: '20px' }} onClick={e => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{isBatchDelete ? 'Delete Multiple Sessions' : 'Delete Session'}</h3>

            {isBatchDelete ? (
              <p>Are you sure you want to delete <strong>{selectedSessionIds.size} sessions</strong>?</p>
            ) : (
              <p>Are you sure you want to delete <strong>{sessionToDelete.name}</strong>?</p>
            )}

            <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>This action cannot be undone. All audit data and screenshots will be permanently removed.</p>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
              <button className="secondary-btn" onClick={() => { setSessionToDelete(null); setIsBatchDelete(false); }}>Cancel</button>
              <button className="primary-btn" style={{ background: 'var(--status-error-text)' }} onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

// Helpers (Same as before)
function Badge({ status, data }) {
  if (status === 'loading') return <span className="badge pending">Running</span>;
  if (status === 'pending') return <span className="badge" style={{ background: 'var(--bg-app)', color: 'var(--text-muted)' }}>Queue</span>;
  if (status === 'error') return <span className="badge dead">Error</span>;
  const isAlive = data?.network_stats?.status?.includes('Alive');
  return <span className={`badge ${isAlive ? 'alive' : 'dead'}`}>{isAlive ? '200 OK' : 'Down'}</span>;
}
function Thumb({ src, onClick, loading }) {
  if (loading) return <div className="thumb-wrapper"><span className="thumb-placeholder">•••</span></div>;
  if (!src) return <div className="thumb-wrapper"><span className="thumb-placeholder">-</span></div>;
  return (<div className="thumb-wrapper" onClick={onClick}> <img src={src} className="thumb-img" alt="thumb" /> </div>);
}
function fmtNum(val, suffix) { return (val === undefined || val === null) ? '-' : Math.round(val) + suffix; }

export default App;
