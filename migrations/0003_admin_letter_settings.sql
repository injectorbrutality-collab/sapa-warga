PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS office_settings (
 id TEXT PRIMARY KEY CHECK(id='default'), office_name TEXT NOT NULL DEFAULT '', kelurahan TEXT NOT NULL DEFAULT '', kecamatan TEXT NOT NULL DEFAULT '', kota TEXT NOT NULL DEFAULT '', provinsi TEXT NOT NULL DEFAULT '', kode_pos TEXT, alamat TEXT, telepon TEXT, email TEXT, website TEXT, logo_data_url TEXT, kop_lines TEXT NOT NULL DEFAULT '', footer_text TEXT, number_pattern TEXT NOT NULL DEFAULT '{NOMOR}/{KODE}/{BULAN_ROMAWI}/{TAHUN}', letter_code TEXT NOT NULL DEFAULT '400', updated_by TEXT REFERENCES users(id), updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS office_signers (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, title TEXT NOT NULL, nip TEXT, signature_label TEXT, is_default INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS letter_templates (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, service_type_id TEXT REFERENCES service_types(id) ON DELETE SET NULL, subject TEXT NOT NULL, body_template TEXT NOT NULL, requirements TEXT NOT NULL DEFAULT '[]', signer_id TEXT REFERENCES office_signers(id) ON DELETE SET NULL, number_code TEXT, is_active INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS letter_counters (
 year INTEGER NOT NULL, month INTEGER NOT NULL, code TEXT NOT NULL, last_number INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(year,month,code)
);
CREATE TABLE IF NOT EXISTS office_audit_logs (
 id TEXT PRIMARY KEY, actor_id TEXT NOT NULL REFERENCES users(id), action TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT, detail TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_letter_templates_service ON letter_templates(service_type_id,is_active);
