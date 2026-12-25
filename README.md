<p align="center">
  <img src="public/images/logo.png" alt="Logo NimeHub" width="140" />
</p>

<h1 align="center">NimeHub</h1>

<p align="center">
  Streaming anime subtitle Indonesia — cepat, ringan di HP, kualitas jujur sesuai resolusi asli.
</p>

<p align="center">
  <a href="https://nimehub.my.id"><strong>▶ Demo live: nimehub.my.id</strong></a>
</p>

---

## Tentang

NimeHub adalah website streaming anime subtitle Indonesia yang berjalan sebagai **satu Cloudflare Worker** (frontend SSR + API proxy dalam satu kesatuan, tanpa server terpisah). Katalog, jadwal rilis, genre, berita, dan pencarian bisa dibuka publik; streaming dikunci di belakang login.

## Fitur

- 🎬 **Streaming Sub Indo** dari beberapa sumber, dengan failover otomatis antarserver bila satu server rusak — tidak berhenti di layar hitam.
- 🖥️ **Semua Server**: halaman nonton menampilkan semua server yang tersedia, dikelompokkan per kualitas, lengkap label Sub Indo/Sub Eng.
- 📐 **Kualitas terukur, bukan label**: resolusi server diukur dari file/manifest aslinya (tkhd MP4, RESOLUTION HLS, itag Blogger). Server terbukti 1080p dikunci tetap 1080p selama pemutaran; label palsu tidak mengalahkan kualitas asli.
- 🔐 **Login Clerk** (email + Google) dengan panel bahasa Indonesia. Streaming terkunci sebelum login; pengunjung diarahkan ke panel login lalu kembali ke episode tujuan. Kunci ditegakkan di server (proxy streaming menolak tanpa sesi valid), bukan hanya di tampilan.
- 👤 **Aktivitas akun tersinkron**: riwayat tontonan dan watchlist tersimpan per akun di Cloudflare D1, posisi terakhir ditonton tersimpan dari laporan pemutaran nyata dan bisa dilanjutkan di perangkat lain.
- 🗂️ **Genre, jadwal, berita, pencarian** cepat dengan cache berlapis dan tenggat tunggu terbatas — hasil parsial tampil dulu, dilengkapi di latar.
- ▶️ **Player seragam**: tombol perbesar di pojok kanan bawah, fullscreen HP langsung landscape, layar tetap menyala saat di player, double-tap ±10 detik, shortcut keyboard di laptop, dan UI player memudar bersih saat dipause.
- 📱 **Ringan di HP**: beranda dioptimalkan untuk Android kelas menengah; animasi penuh tetap di laptop.
- 🔞 Kategori 18+ di belakang gerbang umur.

## Tech Stack

| Bagian | Teknologi |
| --- | --- |
| Framework | [TanStack Start](https://tanstack.com/start) + React 19 (SSR) |
| Build/Server | Vite + Nitro (preset `cloudflare-module`) |
| Hosting | Cloudflare Workers (satu Worker: frontend + API) |
| Database | Cloudflare D1 (aktivitas akun + cache persisten) |
| Auth | [Clerk](https://clerk.com) (`@clerk/tanstack-react-start`, lokalisasi idID) |
| Styling | Tailwind CSS 4, Plus Jakarta Sans + Nunito Sans |
| Player | Video.js + hls.js, shell player kustom |

## Struktur Folder

```
NimeHub/
├── public/            # aset statis: logo, favicon, og-image, manifest, sw.js
├── scripts/           # regression-check.mjs (uji regresi terhadap situs live)
├── shims/             # shim kompatibilitas Cloudflare Workers
├── src/
│   ├── components/    # komponen UI (header, player, kartu anime, dll)
│   ├── lib/           # logika server: sumber konten, proxy, auth, aktivitas
│   │   └── sources/   # parser tiap sumber (NontonAnime, Samehadaku, Anoboy, Animasu, dll)
│   ├── routes/        # halaman: beranda, detail, watch, genre, jadwal, berita, masuk/daftar
│   ├── server.ts      # entry server (CSP, cache dokumen, header keamanan)
│   └── styles.css     # gaya global + player
├── supabase/          # setup.sql (opsional, warisan fitur upload lama)
├── providers.ts       # definisi provider streaming
├── deploy.py          # build + deploy ke Cloudflare (versi aman, tanpa kredensial tertanam)
├── vite.config.ts
├── wrangler.jsonc     # konfigurasi Cloudflare Worker + D1
└── package.json
```

## Prasyarat

- Node.js 20+ dan npm
- Akun [Cloudflare](https://dash.cloudflare.com) (untuk deploy)
- Akun [Clerk](https://dashboard.clerk.com) (untuk login)
- Python 3 (opsional, hanya untuk `deploy.py`)

## Menjalankan Lokal

```bash
npm install
cp .env.example .env.local   # isi VITE_CLERK_PUBLISHABLE_KEY (pk_test untuk lokal)
npm run dev                  # http://localhost:3000
```

Tanpa publishable key Clerk yang valid, halaman publik tetap tampil tetapi login dan streaming tidak berfungsi — itu memang perilaku kuncinya.

## Konfigurasi yang Harus Diisi

Semua nilai spesifik akun diganti placeholder di repo ini. Isi sebelum deploy:

| Tempat | Nilai | Cara mendapatkan |
| --- | --- | --- |
| `wrangler.jsonc` → `VITE_CLERK_PUBLISHABLE_KEY` | `pk_live_...` (production) / `pk_test_...` (lokal) | Clerk Dashboard → API Keys |
| `wrangler.jsonc` → `database_id` | ID database D1 kamu | `npx wrangler d1 create nimehub-activity` |
| `wrangler.jsonc` → `EXTRAS_URL` | URL sumber fitur tambahan (berita/karakter/countdown) | host extras milikmu; kosongkan bila tidak punya (`/berita` akan kosong jujur) |
| `wrangler.jsonc` → `routes` | domain kamu | ganti `nimehub.my.id` dengan domain di zone Cloudflare kamu, atau hapus `routes` dan set `"workers_dev": true` untuk subdomain workers.dev |
| Secret Worker `CLERK_SECRET_KEY` | `sk_live_...` | Clerk Dashboard → API Keys, pasang via `npx wrangler secret put CLERK_SECRET_KEY` — **jangan pernah commit** |

Lihat [`.env.example`](.env.example) untuk daftar variabel lokal. File `.env*` (selain contoh) sudah diabaikan `.gitignore`.

## Deploy ke Cloudflare

1. **Login Wrangler** (sekali saja):
   ```bash
   npx wrangler login
   ```
2. **Buat database D1** lalu salin `database_id` hasilnya ke `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create nimehub-activity
   ```
   Tabel aktivitas dibuat otomatis oleh aplikasi saat pertama dipakai.
3. **Siapkan Clerk production**:
   - Buat aplikasi di Clerk Dashboard, aktifkan metode **Email** dan **Google** saja.
   - Jalankan wizard deploy production instance; pasang record DNS yang diminta Clerk (`clerk`, `accounts`, `clkmail`, DKIM, `_dmarc`) di Cloudflare sebagai **DNS-only**.
   - Untuk Google OAuth: buat project di Google Cloud Console → OAuth consent (External, publish) → OAuth client *Web application* dengan redirect URI `https://clerk.<domain-kamu>/v1/oauth_callback`, lalu masukkan Client ID/Secret sebagai *custom credentials* di Clerk (SSO Connections → Google). Secret Google hanya dimasukkan di Dashboard, jangan ke repo.
   - Salin publishable key production (`pk_live_...`) ke `wrangler.jsonc`.
4. **Pasang secret Clerk** (bila ingin verifikasi sesi memakai secret; jalur JWKS publik juga bekerja tanpanya):
   ```bash
   npx wrangler secret put CLERK_SECRET_KEY
   ```
5. **Build + deploy**:
   ```bash
   python3 deploy.py
   ```
   atau manual:
   ```bash
   NITRO_PRESET=cloudflare-module npm run build
   npx wrangler deploy --config wrangler.jsonc
   ```
6. **Domain**: pastikan domain sudah ada sebagai zone di akun Cloudflare yang sama; route di `wrangler.jsonc` akan mengikat Worker ke domain tersebut.

> Catatan: `deploy.py` di repo ini adalah versi aman — ia memakai login Wrangler / variabel lingkungan `CLOUDFLARE_API_TOKEN` milikmu sendiri dan tidak memuat token atau ID akun apa pun.

## Uji Regresi

```bash
node scripts/regression-check.mjs                # terhadap https://nimehub.my.id
node scripts/regression-check.mjs https://domain-kamu.example
REGRESSION_CLERK_LOCK=1 node scripts/regression-check.mjs
```

Script ini memeriksa halaman inti, kunci streaming, gerbang 18+, label kualitas, dan perilaku player yang pernah diperbaiki agar tidak kambuh. Keluar dengan kode 1 bila ada yang gagal.

## Catatan Konten & Hak Cipta

NimeHub tidak meng-host file video apa pun. Katalog, metadata, dan tautan streaming diambil dari sumber pihak ketiga yang tersedia publik; seluruh konten anime adalah milik studio, lisensor, dan pemilik hak ciptanya masing-masing. Proyek ini dibuat untuk pembelajaran dan portofolio. Bila kamu pemilik hak dan keberatan atas penautan kontenmu, silakan hubungi pengembang untuk peninjauan dan penghapusan tautan.

## Lisensi

Lisensi belum ditentukan — seluruh hak cipta atas kode ini milik pemiliknya. Jangan menyalin, mendistribusikan, atau memakai ulang kode ini tanpa izin tertulis dari pemilik.

## Kredit

Dikembangkan oleh **DeltaBlaze**.
