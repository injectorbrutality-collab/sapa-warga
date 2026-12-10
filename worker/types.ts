export interface Env { DB: D1Database; ASSETS: Fetcher; APP_NAME: string; JWT_SECRET: string }
export type Role = 'warga'|'rt'|'rw'|'petugas'|'admin'|'lurah';
export interface SessionUser { id:string; name:string; email:string; role:Role; nik?:string|null; address?:string|null; rt?:string|null; rw?:string|null; kelurahan?:string|null; kecamatan?:string|null }
