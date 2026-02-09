import sqlite3
import json
from datetime import datetime

DB_NAME = "audit_app.db"

def get_db():
    conn = sqlite3.connect(DB_NAME)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    conn = get_db()
    c = conn.cursor()
    # Sessions Table
    c.execute('''
        CREATE TABLE IF NOT EXISTS sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    
    # Audit Rows Table
    # Stores the structure of each row in the dashboard
    c.execute('''
        CREATE TABLE IF NOT EXISTS audit_rows (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER,
            row_type TEXT, -- 'single' or 'compare'
            url1 TEXT,
            url2 TEXT,
            status1 TEXT,
            status2 TEXT,
            data1 TEXT, -- JSON
            data2 TEXT, -- JSON
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(session_id) REFERENCES sessions(id)
        )
    ''')
    conn.commit()
    conn.close()

# Session Operations
def create_session(name=None):
    if not name:
        name = f"Session {datetime.now().strftime('%Y-%m-%d %H:%M')}"
    conn = get_db()
    c = conn.cursor()
    c.execute("INSERT INTO sessions (name) VALUES (?)", (name,))
    session_id = c.lastrowid
    conn.commit()
    conn.close()
    return {"id": session_id, "name": name}

def get_sessions():
    conn = get_db()
    c = conn.cursor()
    c.execute("SELECT * FROM sessions ORDER BY updated_at DESC")
    rows = c.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def update_session_name(session_id, name):
    conn = get_db()
    c = conn.cursor()
    c.execute("UPDATE sessions SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (name, session_id))
    conn.commit()
    conn.close()
    return {"id": session_id, "name": name}

# Row Operations
def add_audit_row(session_id, row):
    conn = get_db()
    c = conn.cursor()
    
    # row follows the frontend structure
    c.execute('''
        INSERT INTO audit_rows (session_id, row_type, url1, url2, status1, status2, data1, data2)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ''', (
        session_id,
        row.get('type'),
        row.get('url1'),
        row.get('url2'),
        row.get('status1'),
        row.get('status2'),
        json.dumps(row.get('data1')),
        json.dumps(row.get('data2'))
    ))
    row_id = c.lastrowid
    
    # Update session timestamp
    c.execute("UPDATE sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (session_id,))
    
    conn.commit()
    conn.close()
    return row_id

def update_audit_row(session_id, row_id, row_data):
    conn = get_db()
    c = conn.cursor()
    c.execute('''
        UPDATE audit_rows 
        SET status1 = ?, status2 = ?, data1 = ?, data2 = ?
        WHERE id = ? AND session_id = ?
    ''', (
        row_data.get('status1'),
        row_data.get('status2'),
        json.dumps(row_data.get('data1')),
        json.dumps(row_data.get('data2')),
        row_id,
        session_id
    ))
    conn.commit()
    conn.close()

def get_session_rows(session_id):
    conn = get_db()
    c = conn.cursor()
    c.execute("SELECT * FROM audit_rows WHERE session_id = ?", (session_id,))
    rows = c.fetchall()
    conn.close()
    
    result = []
    for r in rows:
        d = dict(r)
        # Parse JSON fields back to dicts
        if d['data1']: d['data1'] = json.loads(d['data1'])
        if d['data2']: d['data2'] = json.loads(d['data2'])
        
        # Ensure 'type' key matches frontend expectation ('type' vs 'row_type')
        d['type'] = d['row_type']
        del d['row_type']
        
        # Ensure we have the DB id
        d['db_id'] = d['id']
        result.append(d)
    return result

def delete_session_db(session_id):
    conn = get_db()
    c = conn.cursor()
    # Delete rows first (foreign key would handle this if ON DELETE CASCADE was set, but being explicit is safe)
    c.execute("DELETE FROM audit_rows WHERE session_id = ?", (session_id,))
    c.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
    conn.commit()
    conn.close()

def get_session_screenshot_paths(session_id):
    rows = get_session_rows(session_id)
    paths = []
    for r in rows:
        # Check data1
        if r.get('data1') and isinstance(r['data1'], dict):
            p = r['data1'].get('web_stats', {}).get('screenshot_url')
            if p: paths.append(p)
        # Check data2
        if r.get('data2') and isinstance(r['data2'], dict):
            p = r['data2'].get('web_stats', {}).get('screenshot_url')
            if p: paths.append(p)
    return paths
