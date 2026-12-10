# SAPA WARGA — Full Stack Cloudflare Workers

Aplikasi layanan administrasi kelurahan berbasis React + TypeScript dan Hono Worker dengan Cloudflare D1. Tidak memakai Cloudflare R2.

## Modul yang tersedia

- Registrasi/login warga dan role `warga`, `rt`, `rw`, `petugas`, `lurah`, `admin`.
- Katalog layanan, pengajuan surat, kode pelacakan, riwayat peristiwa/status.
- Upload setiap persyaratan layanan privat ke D1: PDF/JPG/PNG, validasi signature file, maks. 1 MiB per berkas dan 5 MiB total per pengajuan; RT tidak dapat memulai verifikasi sebelum semua persyaratan terunggah.
- RT hanya melihat RT+RW+kelurahan yang ditugaskan; RW hanya RW+kelurahan; petugas hanya kelurahan yang ditugaskan; warga hanya pengajuan sendiri; admin/lurah memiliki cakupan kelurahan penuh.
- Verifikasi berjenjang dan validasi transisi status di backend.
- Persetujuan elektronik internal oleh admin/lurah, penerbitan PDF otomatis, nomor dokumen, SHA-256, dan audit trail.
- Pengaduan, pengumuman, dashboard ringkasan, manajemen role/wilayah.

## Persyaratan

- Node.js 20+
- Akun Cloudflare dengan Workers dan D1
- npm

## Setup lokal

1. Install dependensi: `npm install`
2. Salin `.dev.vars.example` menjadi `.dev.vars` dan isi `JWT_SECRET` dengan nilai acak minimal 32 karakter.
3. Buat database D1: `npx wrangler d1 create sapa-warga-db`
4. Salin `database_id` dari output ke `wrangler.jsonc`.
5. Terapkan migrasi lokal: `npm run db:local`
6. Build frontend: `npm run build` (agar direktori `dist` tersedia untuk binding assets).
7. Jalankan Worker: `npx wrangler dev` (port default 8787).
8. Jalankan frontend Vite di terminal lain: `npm run dev` (proxy `/api` diarahkan ke Worker port 8787).

## Setup Cloudflare production

1. Buat D1 dan masukkan ID database ke `wrangler.jsonc`.
2. Set secret: `npx wrangler secret put JWT_SECRET` lalu masukkan secret acak minimal 32 karakter.
3. Terapkan migrasi remote: `npm run db:remote`.
4. Build dan deploy: `npm run deploy`.
5. Uji `https://<worker-domain>/api/health`.

Jangan commit `.dev.vars`, token, atau secret ke Git.

## Membuat administrator pertama

1. Daftarkan akun melalui halaman registrasi seperti akun warga biasa.
2. Dari terminal, ubah role akun tersebut menggunakan D1 (ganti email):

```sql
UPDATE users SET role='admin' WHERE email='admin@kelurahan.go.id';
```

Jalankan pada database remote dengan:

```bash
npx wrangler d1 execute sapa-warga-db --remote --command "UPDATE users SET role='admin' WHERE email='admin@kelurahan.go.id'"
```

3. Logout lalu login kembali agar token memuat role terbaru.
4. Dari panel admin, tetapkan role RT/RW/petugas beserta wilayah tugas. Untuk RT wajib mengisi RT, RW, dan kelurahan; RW wajib mengisi RW dan kelurahan; petugas wajib mengisi kelurahan.

## API utama

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`
- `GET /api/services`
- `POST /api/applications`, `GET /api/applications`
- `POST /api/applications/:id/files` (multipart: `file`, `requirement_name`)
- `GET /api/applications/:id/files`, `GET /api/files/:fileId`
- `GET /api/applications/:id/events`
- `PATCH /api/applications/:id/status`
- `POST /api/applications/:id/sign` (admin/lurah; membuat PDF dan catatan persetujuan internal)
- `GET /api/applications/:id/pdf`
- `POST /api/complaints`, `GET /api/complaints`, `PATCH /api/complaints/:id`
- `GET /api/announcements`, `POST /api/announcements`
- `GET /api/admin/overview`, `GET /api/admin/users`, `PATCH /api/admin/users/:id`

## Batasan penting sebelum dipakai untuk layanan resmi

- Persetujuan pada aplikasi ini adalah **persetujuan elektronik internal dengan audit trail**, bukan Tanda Tangan Elektronik tersertifikasi PSrE. Untuk surat resmi yang mensyaratkan TTE tersertifikasi, integrasikan penyelenggara PSrE yang sah dan verifikasi sertifikat/tanda tangan di sisi penerima. Jangan mengubah label internal ini menjadi klaim TTE tersertifikasi.
- Template PDF masih generik. Sesuaikan kop surat, redaksi, pejabat penandatangan, nomor surat, dasar hukum, dan format dengan SOP serta aturan pemerintah daerah sebelum digunakan.
- Berkas disimpan sebagai BLOB di D1. Tanpa R2, ukuran dibatasi 1 MiB per file dan 5 MiB per pengajuan; perhatikan kuota database dan kebijakan retensi dokumen.
- Untuk data kependudukan nyata, lakukan uji keamanan independen, HTTPS/domain resmi, kebijakan privasi, backup, audit akses, rate limiting, pemulihan akun, dan review kepatuhan UU PDP serta aturan kearsipan/administrasi setempat.
- Token bearer pada versi ini disimpan di sisi browser. Sebelum penggunaan publik skala besar, pertimbangkan sesi cookie HttpOnly/Secure/SameSite, proteksi CSRF, rate limiting login, dan penguatan kontrol keamanan.
- Pengujian build/deploy harus dijalankan di lingkungan yang memiliki akses npm dan akun Cloudflare. File ZIP tidak menyertakan credential atau database produksi.

## Modul Admin Kelurahan (v1.2.0)

Khusus akun `admin`, menu **Pengaturan** menyediakan:
- Identitas instansi/kelurahan, kecamatan, kota, provinsi, alamat, kontak, website, logo PNG/JPG/WEBP (maks. 330 KB), kop surat, dan footer.
- Data pejabat penandatangan: nama, jabatan, NIP, label persetujuan, aktif/nonaktif, dan penandatangan utama.
- Pola nomor surat otomatis dengan token `{NOMOR}`, `{KODE}`, `{BULAN_ROMAWI}`, `{BULAN}`, `{TAHUN}`. Pengambilan nomor menaikkan counter bulanan berdasarkan kode.
- Template surat yang dapat dibuat, diedit, dan dinonaktifkan tanpa mengubah source code. Placeholder: `{{nama_pemohon}}`, `{{nik}}`, `{{alamat}}`, `{{keperluan}}`, `{{nomor_surat}}`, `{{tanggal}}`, `{{nama_kelurahan}}`, `{{jenis_layanan}}`.
- Riwayat audit perubahan konfigurasi.

### Migrasi tambahan
Jalankan migrasi D1 setelah migrasi sebelumnya:

```bash
npx wrangler d1 migrations apply sapa-warga-db --remote
```

### Catatan produksi
- Logo disimpan sebagai data URL di D1, bukan Cloudflare R2. Pertimbangkan ukuran D1 dan backup berkala.
- Generator PDF saat ini menghasilkan PDF teks sederhana; logo gambar belum dirender sebagai gambar di PDF dan tata letak/kop final perlu diuji serta disesuaikan dengan format surat resmi pemerintah daerah.
- Persetujuan aplikasi adalah approval internal, bukan TTE tersertifikasi PSrE. Untuk tanda tangan elektronik tersertifikasi, integrasikan penyedia PSrE resmi.
- Endpoint konfigurasi hanya untuk role `admin`; perubahan dicatat di `office_audit_logs`.
