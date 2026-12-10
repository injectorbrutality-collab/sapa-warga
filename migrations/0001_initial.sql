PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, phone TEXT,
 password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'warga' CHECK(role IN ('warga','rt','rw','petugas','admin','lurah')),
 nik TEXT UNIQUE, no_kk TEXT, address TEXT, rt TEXT, rw TEXT, kelurahan TEXT, kecamatan TEXT,
 is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS service_types (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, requirements TEXT NOT NULL DEFAULT '[]',
 is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS applications (
 id TEXT PRIMARY KEY, tracking_code TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id),
 service_type_id TEXT NOT NULL REFERENCES service_types(id), purpose TEXT NOT NULL, notes TEXT,
 status TEXT NOT NULL DEFAULT 'diajukan' CHECK(status IN ('diajukan','ditinjau_rt','ditinjau_rw','diproses_kelurahan','perlu_perbaikan','disetujui','ditolak','selesai')),
 rt_note TEXT, rw_note TEXT, officer_note TEXT, document_number TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS complaints (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL, description TEXT NOT NULL,
 category TEXT NOT NULL DEFAULT 'Umum', location TEXT, status TEXT NOT NULL DEFAULT 'baru' CHECK(status IN ('baru','ditindaklanjuti','selesai','ditolak')),
 response TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS announcements (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Informasi',
 is_published INTEGER NOT NULL DEFAULT 1, published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, created_by TEXT REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS activity_logs (
 id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), action TEXT NOT NULL, entity_type TEXT, entity_id TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_apps_user ON applications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_apps_status ON applications(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_user ON complaints(user_id, created_at DESC);
INSERT OR IGNORE INTO service_types(id,name,description,requirements) VALUES
 ('domisili','Surat Keterangan Domisili','Keterangan tempat tinggal warga.','["KTP","Kartu Keluarga","Surat pengantar RT/RW"]'),
 ('pengantar','Surat Pengantar Kelurahan','Surat pengantar untuk keperluan administrasi.','["KTP","Kartu Keluarga","Surat pengantar RT/RW"]'),
 ('usaha','Surat Keterangan Usaha','Keterangan menjalankan usaha.','["KTP","Kartu Keluarga","Foto tempat usaha","Surat pengantar RT/RW"]'),
 ('tidak-mampu','Surat Keterangan Tidak Mampu','Pengajuan surat keterangan tidak mampu.','["KTP","Kartu Keluarga","Surat pengantar RT/RW"]'),
 ('kelahiran','Surat Pengantar Kelahiran','Pengantar administrasi kelahiran.','["KTP orang tua","Kartu Keluarga","Surat keterangan lahir"]'),
 ('kematian','Surat Pengantar Kematian','Pengantar administrasi kematian.','["KTP almarhum","Kartu Keluarga","Surat keterangan kematian"]');
