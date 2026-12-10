PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS application_files (
 id TEXT PRIMARY KEY, application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 uploaded_by TEXT NOT NULL REFERENCES users(id), requirement_name TEXT NOT NULL,
 original_name TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL,
 sha256 TEXT NOT NULL, file_data BLOB NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_application_files_app ON application_files(application_id, created_at);
CREATE TABLE IF NOT EXISTS application_events (
 id TEXT PRIMARY KEY, application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 actor_id TEXT NOT NULL REFERENCES users(id), from_status TEXT, to_status TEXT NOT NULL,
 note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_application_events_app ON application_events(application_id, created_at);
CREATE TABLE IF NOT EXISTS application_signatures (
 id TEXT PRIMARY KEY, application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 signer_id TEXT NOT NULL REFERENCES users(id), signer_name TEXT NOT NULL, signer_role TEXT NOT NULL,
 signature_method TEXT NOT NULL DEFAULT 'authenticated-approval', statement TEXT NOT NULL,
 signed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, document_sha256 TEXT
);
CREATE TABLE IF NOT EXISTS signed_documents (
 id TEXT PRIMARY KEY, application_id TEXT NOT NULL UNIQUE REFERENCES applications(id) ON DELETE CASCADE,
 file_name TEXT NOT NULL, mime_type TEXT NOT NULL DEFAULT 'application/pdf', size_bytes INTEGER NOT NULL,
 sha256 TEXT NOT NULL, file_data BLOB NOT NULL, generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_users_region ON users(kelurahan, rw, rt, role);

CREATE UNIQUE INDEX IF NOT EXISTS idx_application_signature_once ON application_signatures(application_id);
