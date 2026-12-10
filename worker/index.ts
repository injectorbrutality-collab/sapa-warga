import { Hono } from 'hono';
import type { Context } from 'hono';
import { auth, allow, hashPassword, verifyPassword, makeToken } from './auth';
import type { Env, SessionUser } from './types';

type AppContext = Context<{ Bindings: Env; Variables: { user: SessionUser } }>;
const app = new Hono<{ Bindings: Env; Variables: { user: SessionUser } }>();
const MAX_UPLOAD = 1024 * 1024;
const staffRoles = ['rt', 'rw', 'petugas', 'admin', 'lurah'] as const;
const uuid = () => crypto.randomUUID();
const json = (c: AppContext, message: string, status: 200 | 201 = 200) => c.json({ message }, status);
const sha256 = async (data: ArrayBuffer | Uint8Array) => {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const input = new Uint8Array(bytes.byteLength);
  input.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', input.buffer);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
};
const safeName = (s: string) => s.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || 'dokumen';
const validFileSignature = (type: string, b: Uint8Array) => {
  if (type === 'application/pdf') return b.length >= 5 && String.fromCharCode(...b.slice(0, 5)) === '%PDF-';
  if (type === 'image/jpeg') return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (type === 'image/png') return b.length >= 8 && [137,80,78,71,13,10,26,10].every((v,i) => b[i] === v);
  return false;
};

function buildPdf(lines: string[]) {
  const enc = new TextEncoder();
  const clean = (v: string) => v.normalize('NFKD').replace(/[^\x20-\x7E]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const commands = ['BT', '/F1 11 Tf', '70 790 Td'];
  lines.forEach((line, i) => { if (i) commands.push('0 -25 Td'); commands.push(`(${clean(line)}) Tj`); });
  commands.push('ET');
  const stream = commands.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${enc.encode(stream).length} >>\nstream\n${stream}\nendstream`
  ];
  let pdf = '%PDF-1.4\n', offsets = [0];
  objects.forEach((obj, i) => { offsets.push(enc.encode(pdf).length); pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`; });
  const xref = enc.encode(pdf).length; pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return enc.encode(pdf);
}
const sameRegion = (u: SessionUser, row: any) => {
  if (u.role === 'admin' || u.role === 'lurah') return true;
  if (u.role === 'petugas') return !!u.kelurahan && String(u.kelurahan).toLowerCase() === String(row.kelurahan || '').toLowerCase();
  if (u.role === 'rt') return !!u.rt && !!u.rw && !!u.kelurahan && String(u.rt) === String(row.rt || '') && String(u.rw) === String(row.rw || '') && String(u.kelurahan).toLowerCase() === String(row.kelurahan || '').toLowerCase();
  if (u.role === 'rw') return !!u.rw && !!u.kelurahan && String(u.rw) === String(row.rw || '') && String(u.kelurahan).toLowerCase() === String(row.kelurahan || '').toLowerCase();
  return u.id === row.user_id;
};
async function applicationFor(c: AppContext, id: string): Promise<any> {
  return c.env.DB.prepare(`SELECT a.*, u.name applicant_name, u.email applicant_email, u.nik, u.address, u.rt, u.rw, u.kelurahan, u.kecamatan, s.name service_name
    FROM applications a JOIN users u ON u.id=a.user_id JOIN service_types s ON s.id=a.service_type_id WHERE a.id=?`).bind(id).first();
}
async function logEvent(db: D1Database, applicationId: string, actorId: string, from: string | null, to: string, note: string | null) {
  await db.prepare('INSERT INTO application_events(id,application_id,actor_id,from_status,to_status,note) VALUES(?,?,?,?,?,?)')
    .bind(uuid(), applicationId, actorId, from, to, note).run();
}

// API disajikan pada origin yang sama dengan frontend; CORS wildcard sengaja tidak diaktifkan.
app.get('/api/health', c => c.json({ ok: true, app: 'SAPA WARGA', time: new Date().toISOString() }));

app.post('/api/auth/register', async c => {
  const b = (await c.req.json() as any);
  if (!b.name?.trim() || !b.email?.trim() || !b.password || b.password.length < 10) return c.json({ error: 'Nama, email, dan password minimal 10 karakter wajib diisi.' }, 400);
  if (b.role && b.role !== 'warga') return c.json({ error: 'Role petugas hanya dapat dibuat oleh administrator.' }, 403);
  const id = uuid();
  try {
    await c.env.DB.prepare(`INSERT INTO users(id,name,email,phone,password_hash,nik,no_kk,address,rt,rw,kelurahan,kecamatan,role)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'warga')`).bind(id, b.name.trim(), b.email.toLowerCase().trim(), b.phone || null, await hashPassword(b.password), b.nik || null, b.no_kk || null, b.address || null, b.rt || null, b.rw || null, b.kelurahan || null, b.kecamatan || null).run();
    return json(c, 'Pendaftaran berhasil. Silakan login.', 201);
  } catch { return c.json({ error: 'Email atau NIK sudah terdaftar.' }, 409); }
});
app.post('/api/auth/login', async c => {
  const b = (await c.req.json() as any);
  if (!b.email || !b.password) return c.json({ error: 'Email dan password wajib diisi.' }, 400);
  const row = await c.env.DB.prepare('SELECT * FROM users WHERE email=? AND is_active=1').bind(b.email.toLowerCase().trim()).first() as any;
  if (!row || !(await verifyPassword(b.password, row.password_hash))) return c.json({ error: 'Email atau password salah.' }, 401);
  const user: SessionUser = { id: row.id, name: row.name, email: row.email, role: row.role, nik: row.nik, address: row.address, rt: row.rt, rw: row.rw, kelurahan: row.kelurahan, kecamatan: row.kecamatan };
  return c.json({ token: await makeToken(user, c.env.JWT_SECRET), user });
});
app.get('/api/auth/me', auth, c => c.json({ user: c.get('user') }));

app.get('/api/services', auth, async c => {
  const { results } = await c.env.DB.prepare('SELECT * FROM service_types WHERE is_active=1 ORDER BY name').all();
  return c.json({ services: results.map((x: any) => ({ ...x, requirements: JSON.parse(x.requirements || '[]') })) });
});
app.post('/api/applications', auth, async c => {
  const b = (await c.req.json() as any), u = c.get('user');
  if (!b.service_type_id || !b.purpose?.trim()) return c.json({ error: 'Jenis layanan dan keperluan wajib diisi.' }, 400);
  const svc = await c.env.DB.prepare('SELECT id FROM service_types WHERE id=? AND is_active=1').bind(b.service_type_id).first();
  if (!svc) return c.json({ error: 'Jenis layanan tidak tersedia.' }, 404);
  const id = uuid(), tracking = `SW-${new Date().getFullYear()}-${uuid().slice(0, 8).toUpperCase()}`;
  await c.env.DB.prepare('INSERT INTO applications(id,tracking_code,user_id,service_type_id,purpose,notes) VALUES(?,?,?,?,?,?)').bind(id, tracking, u.id, b.service_type_id, b.purpose.trim(), b.notes || null).run();
  await logEvent(c.env.DB, id, u.id, null, 'diajukan', 'Pengajuan dibuat oleh warga.');
  return c.json({ message: 'Pengajuan berhasil dikirim.', tracking_code: tracking, id }, 201);
});
app.get('/api/applications', auth, async c => {
  const u = c.get('user');
  let q: D1PreparedStatement;
  if (u.role === 'rt') q = c.env.DB.prepare(`SELECT a.*,s.name service_name,u.name applicant_name,u.nik,u.rt,u.rw FROM applications a JOIN service_types s ON s.id=a.service_type_id JOIN users u ON u.id=a.user_id WHERE u.rt=? AND u.rw=? AND LOWER(u.kelurahan)=LOWER(?) ORDER BY a.created_at DESC LIMIT 300`).bind(u.rt || '', u.rw || '', u.kelurahan || '');
  else if (u.role === 'rw') q = c.env.DB.prepare(`SELECT a.*,s.name service_name,u.name applicant_name,u.nik,u.rt,u.rw FROM applications a JOIN service_types s ON s.id=a.service_type_id JOIN users u ON u.id=a.user_id WHERE u.rw=? AND LOWER(u.kelurahan)=LOWER(?) ORDER BY a.created_at DESC LIMIT 300`).bind(u.rw || '', u.kelurahan || '');
  else if (u.role === 'petugas') q = c.env.DB.prepare(`SELECT a.*,s.name service_name,u.name applicant_name,u.nik,u.rt,u.rw,u.kelurahan FROM applications a JOIN service_types s ON s.id=a.service_type_id JOIN users u ON u.id=a.user_id WHERE LOWER(u.kelurahan)=LOWER(?) ORDER BY a.created_at DESC LIMIT 300`).bind(u.kelurahan || '');
  else if (staffRoles.includes(u.role as any)) q = c.env.DB.prepare(`SELECT a.*,s.name service_name,u.name applicant_name,u.nik,u.rt,u.rw,u.kelurahan FROM applications a JOIN service_types s ON s.id=a.service_type_id JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT 300`);
  else q = c.env.DB.prepare('SELECT a.*,s.name service_name FROM applications a JOIN service_types s ON s.id=a.service_type_id WHERE a.user_id=? ORDER BY a.created_at DESC').bind(u.id);
  const { results } = await q.all(); return c.json({ applications: results });
});
app.get('/api/applications/:id/events', auth, async c => {
  const a = await applicationFor(c, (c.req.param('id') ?? '')); if (!a) return c.json({ error: 'Pengajuan tidak ditemukan.' }, 404);
  if (!sameRegion(c.get('user'), a)) return c.json({ error: 'Akses lintas wilayah tidak diizinkan.' }, 403);
  const { results } = await c.env.DB.prepare(`SELECT e.*,u.name actor_name,u.role actor_role FROM application_events e JOIN users u ON u.id=e.actor_id WHERE e.application_id=? ORDER BY e.created_at`).bind(a.id).all();
  return c.json({ events: results });
});
app.patch('/api/applications/:id/status', auth, allow(...staffRoles), async c => {
  const b = (await c.req.json() as any), u = c.get('user'), id = (c.req.param('id') ?? ''), a = await applicationFor(c, id);
  if (!a) return c.json({ error: 'Pengajuan tidak ditemukan.' }, 404);
  if (!sameRegion(u, a)) return c.json({ error: 'Anda hanya dapat memproses pengajuan di wilayah tugas.' }, 403);
  const transitions: Record<string, string[]> = {
    rt: ['diajukan', 'ditinjau_rt', 'perlu_perbaikan', 'ditolak'],
    rw: ['ditinjau_rt', 'ditinjau_rw', 'perlu_perbaikan', 'ditolak'],
    petugas: ['ditinjau_rw', 'diproses_kelurahan', 'perlu_perbaikan', 'ditolak'],
    admin: ['diajukan', 'ditinjau_rt', 'ditinjau_rw', 'diproses_kelurahan', 'perlu_perbaikan', 'ditolak'],
    lurah: ['diproses_kelurahan', 'disetujui', 'ditolak']
  };
  if (!transitions[u.role]?.includes(b.status)) return c.json({ error: 'Perubahan status tidak diizinkan untuk peran Anda.' }, 403);
  const allowedNext: Record<string, string[]> = {
    diajukan: ['ditinjau_rt', 'perlu_perbaikan', 'ditolak'], ditinjau_rt: ['ditinjau_rw', 'perlu_perbaikan', 'ditolak'],
    ditinjau_rw: ['diproses_kelurahan', 'perlu_perbaikan', 'ditolak'], diproses_kelurahan: ['disetujui', 'perlu_perbaikan', 'ditolak'],
    perlu_perbaikan: ['diajukan'], disetujui: ['selesai'], ditolak: [], selesai: []
  };
  if (!(allowedNext[a.status] || []).includes(b.status)) return c.json({ error: `Transisi ${a.status} ke ${b.status} tidak valid.` }, 409);
  if (u.role === 'rt' && b.status === 'ditinjau_rt') {
    const svc = await c.env.DB.prepare('SELECT requirements FROM service_types WHERE id=?').bind(a.service_type_id).first() as any;
    const required: string[] = JSON.parse(svc?.requirements || '[]');
    const { results } = await c.env.DB.prepare('SELECT DISTINCT requirement_name FROM application_files WHERE application_id=?').bind(id).all<any>();
    const uploaded = new Set(results.map((x: any) => x.requirement_name));
    const missing = required.filter(name => !uploaded.has(name));
    if (missing.length) return c.json({ error: `Persyaratan belum lengkap: ${missing.join(', ')}` }, 409);
  }
  const col = u.role === 'rt' ? 'rt_note' : u.role === 'rw' ? 'rw_note' : 'officer_note';
  await c.env.DB.prepare(`UPDATE applications SET status=?,${col}=?,document_number=COALESCE(?,document_number),updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(b.status, b.note || null, b.document_number || null, id).run();
  await logEvent(c.env.DB, id, u.id, a.status, b.status, b.note || null);
  return json(c, 'Status pengajuan diperbarui.');
});

// Upload persyaratan disimpan privat di D1 (tanpa R2). Batas 1 MiB per berkas.
app.post('/api/applications/:id/files', auth, async c => {
  const id = (c.req.param('id') ?? ''), u = c.get('user'), a = await applicationFor(c, id);
  if (!a) return c.json({ error: 'Pengajuan tidak ditemukan.' }, 404);
  if (u.id !== a.user_id || a.status !== 'diajukan' && a.status !== 'perlu_perbaikan') return c.json({ error: 'Hanya pemilik pengajuan yang dapat mengunggah berkas pada tahap ini.' }, 403);
  const body = await c.req.parseBody(); const file = body.file;
  const svc = await c.env.DB.prepare('SELECT requirements FROM service_types WHERE id=?').bind(a.service_type_id).first() as any;
  const requiredNames: string[] = JSON.parse(svc?.requirements || '[]');
  const requirementName = String(body.requirement_name || '').slice(0, 100);
  if (!requiredNames.includes(requirementName)) return c.json({ error: 'Nama persyaratan tidak sesuai dengan layanan yang dipilih.' }, 400);
  if (!(file instanceof File)) return c.json({ error: 'Pilih berkas untuk diunggah.' }, 400);
  const allowed = ['application/pdf', 'image/jpeg', 'image/png'];
  if (!allowed.includes(file.type)) return c.json({ error: 'Format yang diizinkan hanya PDF, JPG, dan PNG.' }, 415);
  if (file.size < 1 || file.size > MAX_UPLOAD) return c.json({ error: 'Ukuran berkas maksimal 1 MiB.' }, 413);
  const total = await c.env.DB.prepare('SELECT COALESCE(SUM(size_bytes),0) total FROM application_files WHERE application_id=?').bind(id).first() as any;
  if ((total?.total || 0) + file.size > 5 * 1024 * 1024) return c.json({ error: 'Total berkas untuk satu pengajuan maksimal 5 MiB.' }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!validFileSignature(file.type, bytes)) return c.json({ error: 'Isi file tidak sesuai dengan tipe dokumen yang dikirim.' }, 415);
  const digest = await sha256(bytes), fileId = uuid();
  await c.env.DB.prepare(`INSERT INTO application_files(id,application_id,uploaded_by,requirement_name,original_name,mime_type,size_bytes,sha256,file_data) VALUES(?,?,?,?,?,?,?,?,?)`)
    .bind(fileId, id, u.id, requirementName, safeName(file.name), file.type, file.size, digest, bytes).run();
  return c.json({ message: 'Berkas berhasil diunggah.', file: { id: fileId, name: safeName(file.name), mime_type: file.type, size_bytes: file.size, sha256: digest } }, 201);
});
app.get('/api/applications/:id/files', auth, async c => {
  const id = (c.req.param('id') ?? ''), a = await applicationFor(c, id); if (!a) return c.json({ error: 'Pengajuan tidak ditemukan.' }, 404);
  if (!sameRegion(c.get('user'), a)) return c.json({ error: 'Akses berkas lintas wilayah tidak diizinkan.' }, 403);
  const { results } = await c.env.DB.prepare('SELECT id,requirement_name,original_name,mime_type,size_bytes,sha256,created_at FROM application_files WHERE application_id=? ORDER BY created_at').bind(id).all();
  return c.json({ files: results });
});
app.get('/api/files/:fileId', auth, async c => {
  const row = await c.env.DB.prepare(`SELECT f.*,a.user_id,u.rt,u.rw FROM application_files f JOIN applications a ON a.id=f.application_id JOIN users u ON u.id=a.user_id WHERE f.id=?`).bind(c.req.param('fileId')).first() as any;
  if (!row) return c.json({ error: 'Berkas tidak ditemukan.' }, 404);
  if (!sameRegion(c.get('user'), row)) return c.json({ error: 'Akses berkas tidak diizinkan.' }, 403);
  return new Response(row.file_data, { headers: { 'Content-Type': row.mime_type, 'Content-Disposition': `attachment; filename="${safeName(row.original_name)}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
});

app.post('/api/applications/:id/sign', auth, allow('lurah', 'admin'), async c => {
  const id = (c.req.param('id') ?? ''), u = c.get('user'), a = await applicationFor(c, id);
  if (!a) return c.json({ error: 'Pengajuan tidak ditemukan.' }, 404);
  if (!sameRegion(u, a)) return c.json({ error: 'Akses lintas wilayah tidak diizinkan.' }, 403);
  if (!['diproses_kelurahan', 'disetujui'].includes(a.status)) return c.json({ error: 'Pengajuan harus selesai diperiksa sebelum ditandatangani.' }, 409);
  const existing = await c.env.DB.prepare('SELECT id FROM application_signatures WHERE application_id=?').bind(id).first();
  if (existing) return c.json({ error: 'Dokumen ini sudah ditandatangani. Gunakan proses pembatalan resmi jika perlu koreksi.' }, 409);
  let b: any = {};
  try { b = await c.req.json() as any; } catch { b = {}; }
  const cfg = await c.env.DB.prepare("SELECT * FROM office_settings WHERE id='default'").first() as any;
  const template = await c.env.DB.prepare('SELECT * FROM letter_templates WHERE service_type_id=? AND is_active=1 ORDER BY updated_at DESC LIMIT 1').bind(a.service_type_id).first() as any;
  const signer = await c.env.DB.prepare('SELECT * FROM office_signers WHERE is_active=1 AND is_default=1 LIMIT 1').first() as any;
  let number = a.document_number;
  if (!number && cfg) {
    const now = new Date(), code = String(template?.number_code || cfg.letter_code || '400'), year=now.getFullYear(), month=now.getMonth()+1;
    await c.env.DB.prepare('INSERT INTO letter_counters(year,month,code,last_number) VALUES(?,?,?,0) ON CONFLICT(year,month,code) DO NOTHING').bind(year,month,code).run();
    await c.env.DB.prepare('UPDATE letter_counters SET last_number=last_number+1 WHERE year=? AND month=? AND code=?').bind(year,month,code).run();
    const counter=await c.env.DB.prepare('SELECT last_number FROM letter_counters WHERE year=? AND month=? AND code=?').bind(year,month,code).first() as any;
    const roman=['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'][month-1];
    number=String(cfg.number_pattern).replaceAll('{NOMOR}',String(counter.last_number).padStart(3,'0')).replaceAll('{KODE}',code).replaceAll('{BULAN_ROMAWI}',roman).replaceAll('{BULAN}',String(month).padStart(2,'0')).replaceAll('{TAHUN}',String(year));
  }
  number = number || `400/${new Date().getFullYear()}/${uuid().slice(0, 6).toUpperCase()}`;
  const signedAt = new Date().toISOString();
  const replacements:Record<string,string>={nama_pemohon:String(a.applicant_name||''),nik:String(a.nik||'-'),alamat:String(a.address||'-'),keperluan:String(a.purpose||''),nomor_surat:String(number),tanggal:new Date(signedAt).toLocaleDateString('id-ID'),nama_kelurahan:String(cfg?.kelurahan||a.kelurahan||''),jenis_layanan:String(a.service_name||'')};
  let bodyText=String(template?.body_template||'Yang bertanda tangan di bawah ini menerangkan bahwa:\nNama: {{nama_pemohon}}\nNIK: {{nik}}\nAlamat: {{alamat}}\nKeperluan: {{keperluan}}\nDemikian surat ini dibuat untuk dipergunakan sebagaimana mestinya.');
  for(const [key,value] of Object.entries(replacements)) bodyText=bodyText.replaceAll(`{{${key}}}`,value);
  const header=String(cfg?.kop_lines||[cfg?.office_name||'PEMERINTAH KELURAHAN',cfg?.kelurahan||a.kelurahan,cfg?.kecamatan,cfg?.kota,cfg?.alamat].filter(Boolean).join('\n')).split('\n');
  const bytes = buildPdf([
    ...header, '============================================================',
    String(template?.subject||'SURAT KETERANGAN / PELAYANAN ADMINISTRASI').toUpperCase(), `Nomor: ${number}`, '',
    ...bodyText.split('\n'), '', `Ditandatangani oleh: ${signer?.name||u.name}`, signer?.title||u.role, signer?.nip?`NIP: ${signer.nip}`:'',
    `Persetujuan elektronik oleh akun: ${u.name}`, `Waktu persetujuan: ${signedAt}`, `ID verifikasi: ${id}`,
    cfg?.footer_text||'', 'Catatan: persetujuan elektronik internal, bukan TTE tersertifikasi PSrE.'
  ].filter(Boolean));
  const digest = await sha256(bytes), sigId = uuid();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO application_signatures(id,application_id,signer_id,signer_name,signer_role,signature_method,statement,document_sha256) VALUES(?,?,?,?,?,?,?,?)')
      .bind(sigId, id, u.id, u.name, u.role, 'authenticated-approval', String(b.statement || 'Saya menyetujui penerbitan dokumen ini.').slice(0, 500), digest),
    c.env.DB.prepare('INSERT INTO signed_documents(id,application_id,file_name,size_bytes,sha256,file_data) VALUES(?,?,?,?,?,?)')
      .bind(uuid(), id, `${safeName(number)}.pdf`, bytes.length, digest, bytes),
    c.env.DB.prepare("UPDATE applications SET status='selesai',document_number=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(number, id),
    c.env.DB.prepare('INSERT INTO application_events(id,application_id,actor_id,from_status,to_status,note) VALUES(?,?,?,?,?,?)')
      .bind(uuid(), id, u.id, a.status, 'selesai', 'Dokumen disetujui dan PDF diterbitkan.')
  ]);
  return c.json({ message: 'Persetujuan elektronik dicatat dan PDF diterbitkan.', document_number: number, sha256: digest, signature_id: sigId }, 201);
});
app.get('/api/applications/:id/pdf', auth, async c => {
  const a = await applicationFor(c, (c.req.param('id') ?? '')); if (!a) return c.json({ error: 'Pengajuan tidak ditemukan.' }, 404);
  if (!sameRegion(c.get('user'), a)) return c.json({ error: 'Akses dokumen tidak diizinkan.' }, 403);
  const doc = await c.env.DB.prepare('SELECT * FROM signed_documents WHERE application_id=?').bind(a.id).first() as any;
  if (!doc) return c.json({ error: 'PDF belum diterbitkan.' }, 404);
  return new Response(doc.file_data, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${doc.file_name}"`, 'Cache-Control': 'private, no-store', 'X-Document-SHA256': doc.sha256 } });
});

app.post('/api/complaints', auth, async c => {
  const b = (await c.req.json() as any); if (!b.title || !b.description) return c.json({ error: 'Judul dan uraian aduan wajib diisi.' }, 400);
  const id = uuid(); await c.env.DB.prepare('INSERT INTO complaints(id,user_id,title,description,category,location) VALUES(?,?,?,?,?,?)').bind(id, c.get('user').id, b.title, b.description, b.category || 'Umum', b.location || null).run();
  return c.json({ message: 'Aduan berhasil dikirim.', id }, 201);
});
app.get('/api/complaints', auth, async c => {
  const u = c.get('user'); let q: D1PreparedStatement;
  if (u.role === 'rt') q = c.env.DB.prepare('SELECT c.*,u.name applicant_name,u.rt,u.rw FROM complaints c JOIN users u ON u.id=c.user_id WHERE u.rt=? AND u.rw=? AND LOWER(u.kelurahan)=LOWER(?) ORDER BY c.created_at DESC LIMIT 300').bind(u.rt || '', u.rw || '', u.kelurahan || '');
  else if (u.role === 'rw') q = c.env.DB.prepare('SELECT c.*,u.name applicant_name,u.rt,u.rw FROM complaints c JOIN users u ON u.id=c.user_id WHERE u.rw=? AND LOWER(u.kelurahan)=LOWER(?) ORDER BY c.created_at DESC LIMIT 300').bind(u.rw || '', u.kelurahan || '');
  else if (u.role === 'petugas') q = c.env.DB.prepare('SELECT c.*,u.name applicant_name,u.rt,u.rw,u.kelurahan FROM complaints c JOIN users u ON u.id=c.user_id WHERE LOWER(u.kelurahan)=LOWER(?) ORDER BY c.created_at DESC LIMIT 300').bind(u.kelurahan || '');
  else if (['admin','lurah'].includes(u.role)) q = c.env.DB.prepare('SELECT c.*,u.name applicant_name,u.rt,u.rw,u.kelurahan FROM complaints c JOIN users u ON u.id=c.user_id ORDER BY c.created_at DESC LIMIT 300');
  else q = c.env.DB.prepare('SELECT * FROM complaints WHERE user_id=? ORDER BY created_at DESC').bind(u.id);
  const { results } = await q.all(); return c.json({ complaints: results });
});
app.patch('/api/complaints/:id', auth, allow('rt', 'rw', 'petugas', 'admin', 'lurah'), async c => {
  const b = (await c.req.json() as any), u = c.get('user'); if (!['baru', 'ditindaklanjuti', 'selesai', 'ditolak'].includes(b.status)) return c.json({ error: 'Status tidak valid.' }, 400);
  const row = await c.env.DB.prepare('SELECT c.id,u.rt,u.rw,u.kelurahan FROM complaints c JOIN users u ON u.id=c.user_id WHERE c.id=?').bind((c.req.param('id') ?? '')).first() as any;
  if (!row) return c.json({ error: 'Aduan tidak ditemukan.' }, 404); if (!sameRegion(u, { ...row, user_id: '' })) return c.json({ error: 'Akses lintas wilayah tidak diizinkan.' }, 403);
  await c.env.DB.prepare('UPDATE complaints SET status=?,response=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(b.status, b.response || null, row.id).run(); return json(c, 'Aduan diperbarui.');
});
app.get('/api/announcements', auth, async c => { const { results } = await c.env.DB.prepare('SELECT * FROM announcements WHERE is_published=1 ORDER BY published_at DESC LIMIT 100').all(); return c.json({ announcements: results }); });
app.post('/api/announcements', auth, allow('admin', 'lurah', 'petugas'), async c => {
  const b = (await c.req.json() as any); if (!b.title || !b.body) return c.json({ error: 'Judul dan isi pengumuman wajib diisi.' }, 400);
  const id = uuid(); await c.env.DB.prepare('INSERT INTO announcements(id,title,body,category,created_by) VALUES(?,?,?,?,?)').bind(id, b.title, b.body, b.category || 'Informasi', c.get('user').id).run(); return c.json({ message: 'Pengumuman diterbitkan.', id }, 201);
});
app.get('/api/admin/overview', auth, allow('admin', 'lurah', 'petugas', 'rt', 'rw'), async c => {
  const u = c.get('user'); let region = '', binds: any[] = [];
  if (u.role === 'rt') { region = ' AND rt=? AND rw=? AND kelurahan=?'; binds = [u.rt || '', u.rw || '', u.kelurahan || '']; }
  else if (u.role === 'rw') { region = ' AND rw=? AND kelurahan=?'; binds = [u.rw || '', u.kelurahan || '']; }
  else if (u.role === 'petugas') { region = ' AND LOWER(kelurahan)=LOWER(?)'; binds = [u.kelurahan || '']; }
  const users = await c.env.DB.prepare(`SELECT COUNT(*) total FROM users WHERE role='warga'${region.replace(' WHERE', ' AND')}`).bind(...binds).first() as any;
  let appQ = c.env.DB.prepare('SELECT COUNT(*) total FROM applications');
  let complaintQ = c.env.DB.prepare("SELECT COUNT(*) total FROM complaints WHERE status!='selesai'");
  let statusQ = c.env.DB.prepare('SELECT status,COUNT(*) total FROM applications GROUP BY status');
  if (u.role === 'rt') { appQ = c.env.DB.prepare('SELECT COUNT(*) total FROM applications a JOIN users u ON u.id=a.user_id WHERE u.rt=? AND u.rw=? AND LOWER(u.kelurahan)=LOWER(?)').bind(u.rt || '', u.rw || '', u.kelurahan || '') as any; complaintQ = c.env.DB.prepare("SELECT COUNT(*) total FROM complaints c JOIN users u ON u.id=c.user_id WHERE c.status!='selesai' AND u.rt=? AND u.rw=? AND LOWER(u.kelurahan)=LOWER(?)").bind(u.rt || '', u.rw || '', u.kelurahan || '') as any; statusQ = c.env.DB.prepare('SELECT a.status,COUNT(*) total FROM applications a JOIN users u ON u.id=a.user_id WHERE u.rt=? AND u.rw=? AND LOWER(u.kelurahan)=LOWER(?) GROUP BY a.status').bind(u.rt || '', u.rw || '', u.kelurahan || '') as any; }
  else if (u.role === 'petugas') { appQ = c.env.DB.prepare('SELECT COUNT(*) total FROM applications a JOIN users u ON u.id=a.user_id WHERE LOWER(u.kelurahan)=LOWER(?)').bind(u.kelurahan || '') as any; complaintQ = c.env.DB.prepare("SELECT COUNT(*) total FROM complaints c JOIN users u ON u.id=c.user_id WHERE c.status!='selesai' AND LOWER(u.kelurahan)=LOWER(?)").bind(u.kelurahan || '') as any; statusQ = c.env.DB.prepare('SELECT a.status,COUNT(*) total FROM applications a JOIN users u ON u.id=a.user_id WHERE LOWER(u.kelurahan)=LOWER(?) GROUP BY a.status').bind(u.kelurahan || '') as any; }
  else if (u.role === 'rw') { appQ = c.env.DB.prepare('SELECT COUNT(*) total FROM applications a JOIN users u ON u.id=a.user_id WHERE u.rw=? AND LOWER(u.kelurahan)=LOWER(?)').bind(u.rw || '', u.kelurahan || '') as any; complaintQ = c.env.DB.prepare("SELECT COUNT(*) total FROM complaints c JOIN users u ON u.id=c.user_id WHERE c.status!='selesai' AND u.rw=? AND LOWER(u.kelurahan)=LOWER(?)").bind(u.rw || '', u.kelurahan || '') as any; statusQ = c.env.DB.prepare('SELECT a.status,COUNT(*) total FROM applications a JOIN users u ON u.id=a.user_id WHERE u.rw=? AND LOWER(u.kelurahan)=LOWER(?) GROUP BY a.status').bind(u.rw || '', u.kelurahan || '') as any; }
  const [apps, complaints, statuses] = await Promise.all([appQ.first() as any, complaintQ.first() as any, statusQ.all()]);
  return c.json({ stats: { warga: users?.total || 0, pengajuan: apps?.total || 0, aduan_aktif: complaints?.total || 0 }, by_status: statuses.results });
});
app.get('/api/admin/users', auth, allow('admin', 'lurah'), async c => {
  const u = c.get('user'); let q: D1PreparedStatement;
  if (u.role === 'admin' || u.role === 'lurah') q = c.env.DB.prepare('SELECT id,name,email,phone,role,nik,address,rt,rw,kelurahan,kecamatan,is_active,created_at FROM users ORDER BY created_at DESC LIMIT 500');
  else q = c.env.DB.prepare('SELECT id,name,email,phone,role,nik,address,rt,rw,kelurahan,kecamatan,is_active,created_at FROM users ORDER BY created_at DESC LIMIT 500');
  const { results } = await q.all(); return c.json({ users: results });
});
app.patch('/api/admin/users/:id', auth, allow('admin'), async c => {
  const b = (await c.req.json() as any); if (b.role && !['warga', 'rt', 'rw', 'petugas', 'admin', 'lurah'].includes(b.role)) return c.json({ error: 'Role tidak valid.' }, 400);
  if (['rt', 'rw', 'petugas'].includes(b.role) && (!b.kelurahan || (b.role === 'rt' && (!b.rt || !b.rw)) || (b.role === 'rw' && !b.rw))) return c.json({ error: 'Petugas RT/RW wajib memiliki wilayah tugas.' }, 400);
  await c.env.DB.prepare('UPDATE users SET role=COALESCE(?,role),is_active=COALESCE(?,is_active),rt=COALESCE(?,rt),rw=COALESCE(?,rw),kelurahan=COALESCE(?,kelurahan) WHERE id=?').bind(b.role ?? null, b.is_active === undefined ? null : (b.is_active ? 1 : 0), b.rt ?? null, b.rw ?? null, b.kelurahan ?? null, (c.req.param('id') ?? '')).run();
  return json(c, 'Pengguna diperbarui.');
});

// Modul konfigurasi administrasi kelurahan. Seluruh perubahan dicatat pada audit log.
const adminOnly = allow('admin');
async function audit(db: D1Database, actor: string, action: string, entity: string, entityId: string | null, detail: string) {
  await db.prepare('INSERT INTO office_audit_logs(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
    .bind(uuid(), actor, action, entity, entityId, detail.slice(0, 2000)).run();
}
app.get('/api/admin/office-settings', auth, adminOnly, async c => {
  const settings = await c.env.DB.prepare("SELECT * FROM office_settings WHERE id='default'").first() as any;
  const { results: signers } = await c.env.DB.prepare('SELECT * FROM office_signers ORDER BY is_default DESC,name').all();
  const { results: templates } = await c.env.DB.prepare(`SELECT t.*,s.name service_name,o.name signer_name FROM letter_templates t LEFT JOIN service_types s ON s.id=t.service_type_id LEFT JOIN office_signers o ON o.id=t.signer_id ORDER BY t.name`).all();
  return c.json({ settings: settings || null, signers, templates: templates.map((t:any)=>({...t,requirements:JSON.parse(t.requirements||'[]')})) });
});
app.put('/api/admin/office-settings', auth, adminOnly, async c => {
  const b = (await c.req.json() as any), u = c.get('user');
  const required = ['office_name','kelurahan','kecamatan','kota','provinsi'];
  if (required.some(k => !String(b[k]||'').trim())) return c.json({error:'Nama instansi, kelurahan, kecamatan, kota, dan provinsi wajib diisi.'},400);
  if (b.logo_data_url && (!/^data:image\/(png|jpeg|webp);base64,/.test(b.logo_data_url) || b.logo_data_url.length > 450000)) return c.json({error:'Logo harus PNG/JPG/WEBP dan maksimal sekitar 330 KB.'},400);
  const pattern = String(b.number_pattern || '{NOMOR}/{KODE}/{BULAN_ROMAWI}/{TAHUN}');
  if (pattern.length > 120 || !pattern.includes('{NOMOR}') || !pattern.includes('{TAHUN}')) return c.json({error:'Format nomor harus memuat {NOMOR} dan {TAHUN}.'},400);
  await c.env.DB.prepare(`INSERT INTO office_settings(id,office_name,kelurahan,kecamatan,kota,provinsi,kode_pos,alamat,telepon,email,website,logo_data_url,kop_lines,footer_text,number_pattern,letter_code,updated_by,updated_at)
    VALUES('default',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET office_name=excluded.office_name,kelurahan=excluded.kelurahan,kecamatan=excluded.kecamatan,kota=excluded.kota,provinsi=excluded.provinsi,kode_pos=excluded.kode_pos,alamat=excluded.alamat,telepon=excluded.telepon,email=excluded.email,website=excluded.website,logo_data_url=excluded.logo_data_url,kop_lines=excluded.kop_lines,footer_text=excluded.footer_text,number_pattern=excluded.number_pattern,letter_code=excluded.letter_code,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`)
    .bind(b.office_name.trim(),b.kelurahan.trim(),b.kecamatan.trim(),b.kota.trim(),b.provinsi.trim(),b.kode_pos||null,b.alamat||null,b.telepon||null,b.email||null,b.website||null,b.logo_data_url||null,String(b.kop_lines||'').slice(0,2000),String(b.footer_text||'').slice(0,1000),pattern,String(b.letter_code||'400').slice(0,30),u.id).run();
  await audit(c.env.DB,u.id,'update','office_settings','default','Memperbarui identitas dan kop surat kelurahan.');
  return json(c,'Identitas kelurahan berhasil disimpan.');
});
app.post('/api/admin/signers', auth, adminOnly, async c => {
  const b=(await c.req.json() as any),u=c.get('user'); if(!b.name?.trim()||!b.title?.trim())return c.json({error:'Nama dan jabatan penandatangan wajib diisi.'},400);
  const id=uuid(); if(b.is_default)await c.env.DB.prepare('UPDATE office_signers SET is_default=0').run();
  await c.env.DB.prepare('INSERT INTO office_signers(id,name,title,nip,signature_label,is_default) VALUES(?,?,?,?,?,?)').bind(id,b.name.trim(),b.title.trim(),b.nip||null,b.signature_label||null,b.is_default?1:0).run();
  await audit(c.env.DB,u.id,'create','office_signer',id,`Menambah pejabat penandatangan ${b.name}.`);return c.json({message:'Pejabat penandatangan ditambahkan.',id},201);
});
app.patch('/api/admin/signers/:id', auth, adminOnly, async c => {
  const b=(await c.req.json() as any),id=(c.req.param('id') ?? ''),u=c.get('user'); if(b.is_default)await c.env.DB.prepare('UPDATE office_signers SET is_default=0').run();
  await c.env.DB.prepare('UPDATE office_signers SET name=COALESCE(?,name),title=COALESCE(?,title),nip=COALESCE(?,nip),signature_label=COALESCE(?,signature_label),is_default=COALESCE(?,is_default),is_active=COALESCE(?,is_active),updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(b.name??null,b.title??null,b.nip??null,b.signature_label??null,b.is_default===undefined?null:(b.is_default?1:0),b.is_active===undefined?null:(b.is_active?1:0),id).run();
  await audit(c.env.DB,u.id,'update','office_signer',id,'Memperbarui data penandatangan.');return json(c,'Data penandatangan diperbarui.');
});
app.delete('/api/admin/signers/:id', auth, adminOnly, async c => {const id=(c.req.param('id') ?? ''),u=c.get('user');await c.env.DB.prepare('UPDATE office_signers SET is_active=0,is_default=0 WHERE id=?').bind(id).run();await audit(c.env.DB,u.id,'deactivate','office_signer',id,'Menonaktifkan penandatangan.');return json(c,'Penandatangan dinonaktifkan.');});
app.post('/api/admin/letter-templates', auth, adminOnly, async c => {
  const b=(await c.req.json() as any),u=c.get('user');if(!b.name?.trim()||!b.subject?.trim()||!b.body_template?.trim())return c.json({error:'Nama template, perihal, dan isi surat wajib diisi.'},400);
  if(String(b.body_template).length>12000)return c.json({error:'Isi template maksimal 12.000 karakter.'},413);
  const id=uuid();await c.env.DB.prepare('INSERT INTO letter_templates(id,name,service_type_id,subject,body_template,requirements,signer_id,number_code) VALUES(?,?,?,?,?,?,?,?)').bind(id,b.name.trim(),b.service_type_id||null,b.subject.trim(),b.body_template,JSON.stringify(Array.isArray(b.requirements)?b.requirements:[]),b.signer_id||null,b.number_code||null).run();
  await audit(c.env.DB,u.id,'create','letter_template',id,`Membuat template ${b.name}.`);return c.json({message:'Template surat dibuat.',id},201);
});
app.put('/api/admin/letter-templates/:id', auth, adminOnly, async c => {
  const b=(await c.req.json() as any),id=(c.req.param('id') ?? ''),u=c.get('user');if(!b.name?.trim()||!b.subject?.trim()||!b.body_template?.trim())return c.json({error:'Nama, perihal, dan isi template wajib diisi.'},400);
  await c.env.DB.prepare('UPDATE letter_templates SET name=?,service_type_id=?,subject=?,body_template=?,requirements=?,signer_id=?,number_code=?,is_active=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(b.name.trim(),b.service_type_id||null,b.subject.trim(),b.body_template,JSON.stringify(Array.isArray(b.requirements)?b.requirements:[]),b.signer_id||null,b.number_code||null,b.is_active===false?0:1,id).run();
  await audit(c.env.DB,u.id,'update','letter_template',id,`Memperbarui template ${b.name}.`);return json(c,'Template surat diperbarui.');
});
app.delete('/api/admin/letter-templates/:id', auth, adminOnly, async c => {const id=(c.req.param('id') ?? ''),u=c.get('user');await c.env.DB.prepare('UPDATE letter_templates SET is_active=0,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(id).run();await audit(c.env.DB,u.id,'deactivate','letter_template',id,'Menonaktifkan template surat.');return json(c,'Template dinonaktifkan.');});
app.post('/api/admin/letter-number/next', auth, adminOnly, async c => {
  const b=(await c.req.json() as any),u=c.get('user'),now=new Date(),year=Number(b.year)||now.getFullYear(),month=Number(b.month)||now.getMonth()+1;
  const cfg=await c.env.DB.prepare("SELECT number_pattern,letter_code FROM office_settings WHERE id='default'").first() as any;if(!cfg)return c.json({error:'Lengkapi identitas kelurahan terlebih dahulu.'},409);
  const code=String(b.code||cfg.letter_code||'400');await c.env.DB.prepare('INSERT INTO letter_counters(year,month,code,last_number) VALUES(?,?,?,0) ON CONFLICT(year,month,code) DO NOTHING').bind(year,month,code).run();
  await c.env.DB.prepare('UPDATE letter_counters SET last_number=last_number+1 WHERE year=? AND month=? AND code=?').bind(year,month,code).run();
  const row=await c.env.DB.prepare('SELECT last_number FROM letter_counters WHERE year=? AND month=? AND code=?').bind(year,month,code).first() as any;
  const roman=['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'][month-1]||'I';const number=String(row.last_number).padStart(3,'0');
  const result=String(cfg.number_pattern).replaceAll('{NOMOR}',number).replaceAll('{KODE}',code).replaceAll('{BULAN_ROMAWI}',roman).replaceAll('{BULAN}',String(month).padStart(2,'0')).replaceAll('{TAHUN}',String(year));
  await audit(c.env.DB,u.id,'generate','letter_number',null,`Menerbitkan nomor surat ${result}.`);return c.json({number:result,sequence:row.last_number,year,month,code});
});
app.get('/api/admin/audit', auth, adminOnly, async c => {const {results}=await c.env.DB.prepare('SELECT l.*,u.name actor_name FROM office_audit_logs l JOIN users u ON u.id=l.actor_id ORDER BY l.created_at DESC LIMIT 200').all();return c.json({logs:results});});

app.all('*', c => c.req.path.startsWith('/api/') ? c.json({ error: 'Endpoint tidak ditemukan.' }, 404) : c.env.ASSETS.fetch(c.req.raw));
app.notFound(c => c.json({ error: 'Endpoint tidak ditemukan.' }, 404));
app.onError((e, c) => { console.error(e); return c.json({ error: 'Terjadi kesalahan server.' }, 500); });
export default app;
