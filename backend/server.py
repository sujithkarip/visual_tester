from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from network_utils import check_server_health
from web_crawler import WebAuditor
import uvicorn
import os
import shutil
from datetime import datetime

from database import init_db, create_session, get_sessions, update_session_name, add_audit_row, update_audit_row, get_session_rows, delete_session_db, get_session_screenshot_paths

# Initialize DB
init_db()

app = FastAPI(title="Web & Network Auditor")

# Enable CORS for frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # For dev only
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Ensure results directory exists
RESULTS_DIR = "results"
SCREENSHOTS_DIR = os.path.join(RESULTS_DIR, "screenshots")
os.makedirs(SCREENSHOTS_DIR, exist_ok=True)
# Allow the server to know the absolute path for safer deletion logic if needed
# But standard os.path.join with SCREENSHOTS_DIR should suffice provided paths stored are relative or just filenames.
# The stored paths are like "/screenshots/filename.png". We need to handle that.

# Mount screenshots directory to serve images
app.mount("/screenshots", StaticFiles(directory=SCREENSHOTS_DIR), name="screenshots")

class AuditRequest(BaseModel):
    url: str

class SessionCreate(BaseModel):
    name: str | None = None

class SessionUpdate(BaseModel):
    name: str

class RowUpdate(BaseModel):
    # Flexible grid matching frontend structure
    type: str
    url1: str
    url2: str | None = None
    status1: str
    status2: str | None = None
    data1: dict | None = None
    data2: dict | None = None

@app.get("/")
def read_root():
    return {"status": "Server running", "service": "Web Auditor"}

# --- Session Endpoints ---

@app.get("/sessions")
def list_sessions():
    return get_sessions()

@app.post("/sessions")
def new_session(s: SessionCreate):
    return create_session(s.name)

@app.put("/sessions/{session_id}")
def rename_session(session_id: int, s: SessionUpdate):
    return update_session_name(session_id, s.name)

@app.delete("/sessions/{session_id}")
def delete_session_endpoint(session_id: int):
    # 1. Clean up images
    paths = get_session_screenshot_paths(session_id)
    count = 0
    for p in paths:
        # stored path example: /screenshots/facebook_com_20250505.png
        # We need to strip '/screenshots/' and join with local dir
        if p.startswith("/screenshots/"):
            filename = p.replace("/screenshots/", "")
            full_path = os.path.join(SCREENSHOTS_DIR, filename)
            if os.path.exists(full_path):
                os.remove(full_path)
                count += 1
    
    # 2. Delete from DB
    delete_session_db(session_id)
    return {"status": "deleted", "images_removed": count}

class BatchDeleteRequest(BaseModel):
    ids: list[int]

@app.post("/sessions/batch-delete")
def batch_delete_sessions(req: BatchDeleteRequest):
    deleted_count = 0
    images_removed = 0
    
    for sid in req.ids:
        # Reuse logic (could refactor to shared function but this is fine for now)
        # 1. Clean up images
        paths = get_session_screenshot_paths(sid)
        for p in paths:
            if p.startswith("/screenshots/"):
                filename = p.replace("/screenshots/", "")
                full_path = os.path.join(SCREENSHOTS_DIR, filename)
                if os.path.exists(full_path):
                    os.remove(full_path)
                    images_removed += 1
        
        # 2. Delete from DB
        delete_session_db(sid)
        deleted_count += 1
        
    return {"status": "batch_deleted", "count": deleted_count, "images_removed": images_removed}

@app.get("/sessions/{session_id}/rows")
def get_session_data(session_id: int):
    return get_session_rows(session_id)

@app.post("/sessions/{session_id}/rows")
def save_row(session_id: int, row: RowUpdate):
    # This creates a new row entry in the DB
    row_dict = row.model_dump()
    row_id = add_audit_row(session_id, row_dict)
    return {"id": row_id}

@app.put("/sessions/{session_id}/rows/{row_id}")
def update_row_data(session_id: int, row_id: int, row: RowUpdate):
    row_dict = row.model_dump()
    update_audit_row(session_id, row_id, row_dict)
    return {"status": "updated"}

# --- Audit Endpoint (Existing) ---

@app.post("/audit")
async def run_audit(request: AuditRequest):
    url = request.url
    if not url.startswith("http"):
        url = f"https://{url}"
        
    print(f"Received audit request for: {url}")
    
    try:
        # 1. Network Check
        # We can make this async in the future, but for now it's fast enough or we accept the block
        net_stats = check_server_health(url)
        
        # 2. Web Audit (Screenshots + SEO)
        # We need to instantiate Auditor with the correct path relative to server.py
        auditor = WebAuditor(output_dir=RESULTS_DIR)
        web_stats = await auditor.audit_url(url)
        
        # Construct absolute URL for screenshot if it exists
        if web_stats.get("screenshot_path"):
            filename = os.path.basename(web_stats["screenshot_path"])
            web_stats["screenshot_url"] = f"/screenshots/{filename}"
        
        return {
            "url": url,
            "timestamp": datetime.now().isoformat(),
            "network_stats": net_stats,
            "web_stats": web_stats
        }
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
