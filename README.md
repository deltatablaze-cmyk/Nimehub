<p align="center">
  <img src="public/images/logo.png" alt="Logo NimeHub" width="140" />
</p>

<h1 align="center">NimeHub</h1>

<p align="center">
  Website streaming anime subtitle Indonesia — cepat, ringan di HP, dan kualitasnya jujur sesuai resolusi asli.
</p>

<p align="center">
  <a href="https://nimehub.my.id"><strong>Demo live: nimehub.my.id</strong></a>
</p>

---

## Tentang NimeHub

NimeHub adalah website untuk menonton anime dengan subtitle Indonesia. Pengunjung bisa membuka katalog, mencari judul, melihat detail dan sinopsis berbahasa Indonesia, memeriksa jadwal rilis dan genre, serta membaca berita anime tanpa login. Untuk menonton, pengguna masuk terlebih dahulu (email atau Google), lalu streaming terbuka dan aktivitasnya — riwayat tontonan, watchlist, dan posisi terakhir menonton — tersimpan di akunnya dan tersinkron antarperangkat.

Seluruh website berjalan sebagai **satu Cloudflare Worker**: frontend (SSR), API, proxy streaming, dan logika server berada dalam satu kesatuan deploy. Tidak ada server terpisah yang harus dirawat.

> **Catatan soal Express:** proyek ini **tidak memakai Express** dan tidak memakai server Node.js terpisah sama sekali. Peran yang biasanya dipegang Express (routing API, handler request, middleware) di sini dipegang oleh **server functions TanStack Start** yang berjalan di dalam Cloudflare Worker yang sama dengan frontend-nya. Jadi tidak ada `app.listen()`, tidak ada port backend, dan tidak ada proses server yang berjalan terus-menerus — Worker menjawab request di edge Cloudflare, dekat dengan pengunjung.

## Fitur

### Katalog dan penjelajahan

- **Beranda** dengan rilisan terbaru, ongoing, dan trending; dioptimalkan ringan untuk HP Android kelas menengah (animasi penuh tetap berjalan di laptop).
- **Pencarian** dengan dropdown hasil cepat dan halaman hasil penuh; pencarian dibatasi tenggat tunggu agar tidak menggantung, hasil parsial tampil dulu lalu dilengkapi di latar.
- **Detail anime**: poster, sinopsis bahasa Indonesia, metadata (genre, tahun, status, rating), dan daftar episode gabungan dari beberapa sumber — episode yang hanya ada di satu sumber tetap muncul, tidak ada episode karangan.
- **Genre**: daftar genre kanonis yang sama di semua permukaan (halaman genre, filter beranda, header, pencarian), tanpa genre kosong atau palsu.
- **Jadwal rilis** bergulir 7 hari dari data sumber yang nyata; tidak ada jadwal rekaan.
- **Berita anime** dari sumber extras (lihat konfigurasi `EXTRAS_URL`).
- **Ongoing dan tamat**: daftar anime yang sedang tayang dan yang sudah selesai, dengan pagination yang berhenti jujur di akhir data.

### Streaming dan server

- **Semua Server**: halaman nonton menampilkan semua server yang tersedia untuk episode itu, dikelompokkan per kualitas dengan jumlah servernya, lengkap dengan label bahasa **Sub Indo / Sub Eng**. Server unduhan ditandai sebagai unduhan dan tidak bisa diklik untuk streaming.
- **Failover otomatis**: bila server yang dipilih rusak, macet, atau menampilkan halaman error, player berpindah sendiri ke server berikutnya yang benar-benar memutar — urutan prioritasnya Sub Indo dulu, lalu tanpa label, lalu Sub Eng sebagai cadangan. Tidak berhenti di layar hitam atau spinner tanpa akhir; bila semua gagal, tampil pesan error yang jujur.
- **Pencarian lintas sumber**: bila jalur Sub Indo utama rusak, sistem mencari cadangan Sub Indo dari sumber lain sebelum menyerah ke Sub Eng. Server yang terbukti rusak diberi label "(Server Error)" dan diturunkan urutannya, tetapi tetap ditampilkan.
- **Tanpa popup/redirect**: menekan Play tidak membuka tab atau halaman iklan baru.

### Kualitas video yang jujur

Ini salah satu fokus utama NimeHub, karena label kualitas dari sumber sering tidak sesuai isi file-nya:

- Resolusi setiap server **diukur dari file aslinya**, bukan dipercaya dari label sumber: dimensi `tkhd` untuk MP4 langsung, `RESOLUTION` di manifest HLS, dan itag asli untuk stream Blogger.
- Label 1080p/720p hanya tampil bila pengukuran membuktikannya. Embed yang ukurannya tidak bisa diukur dilabeli **Auto**, bukan diklaim HD.
- Ranking server memakai kualitas terukur: kualitas asli mengalahkan label palsu, jadi file 360p berlabel 1080p tidak akan mengalahkan 720p asli.
- Server yang terbukti 1080p **dikunci tetap 1080p** selama pemutaran di laptop maupun HP (varian tertinggi dipaksa dan ditegakkan ulang), turun hanya bila koneksi benar-benar stall berulang, lalu naik lagi begitu buffer pulih. Mode Data Saver di HP tetap dihormati.
- Pill kualitas di player menampilkan resolusi yang **benar-benar sedang diputar**, bukan label server.

### Player

Semua player milik NimeHub tampil seragam (player native, clean player, dan embed yang dibungkus helper):

- Tombol perbesar (fullscreen) di **pojok kanan bawah**.
- Fullscreen di HP langsung **landscape**; keluar fullscreen orientasi kembali normal.
- Layar **tetap menyala** (wake lock) sejak berada di player, sebelum Play sekalipun.
- UI player **memudar bersih saat dipause** sesudah 2,5 detik — frame terlihat penuh tanpa kontrol; ketuk layar atau gerakkan mouse untuk menampilkannya lagi.
- **Double-tap** kiri/kanan untuk lompat ±10 detik (bisa diakumulasi), tanpa tombol -10/+10 yang menetap di layar.
- **Shortcut keyboard laptop** tanpa harus klik player dulu: Space/K putar-jeda, panah/J/L ±10 detik, panah atas-bawah volume, M mute, F fullscreen, angka 0–9 lompat ke persen durasi.
- **Resume posisi terakhir**: detik terakhir yang benar-benar ditonton tersimpan dari laporan pemutaran nyata (bukan tebakan waktu), membuka episode lagi langsung melanjutkan dari sana.
- Tap layar hanya menampilkan/menyembunyikan kontrol; pause/play hanya dari tombol tengah atau control bar.

Embed langsung dari host pihak ketiga (cross-origin) memakai tombol bawaan host-nya sendiri, karena UI di dalam iframe pihak ketiga tidak bisa diubah dari luar.

### Akun dan login

- **Login Clerk** dengan metode **email + Google**, panel berbahasa Indonesia di `/masuk` dan `/daftar`.
- **Streaming dikunci sebelum login**: pengunjung yang membuka episode diarahkan ke panel login, lalu dikembalikan ke episode tujuan sesudah masuk/daftar. Katalog, detail, genre, jadwal, berita, dan pencarian tetap publik.
- Kunci ditegakkan **di server**, bukan hanya tampilan: server functions stream dan proxy pemutaran menolak request tanpa sesi login yang valid (401).
- **Riwayat tontonan dan watchlist per akun** tersimpan di Cloudflare D1 dan tersinkron antarperangkat; posisi terakhir menonton ikut tersimpan di akun.
- Kategori dewasa (Hentai/Erotica) berada di belakang **gate 18+** di semua jalur masuk; Ecchi adalah kategori terpisah dan tidak di-gate.

### Performa

- Cache berlapis: cache dokumen per-isolate dengan request coalescing, cache persisten lintas-colo di D1 untuk hasil lengkap, dan cache per sumber untuk pencarian/detail.
- Tenggat tunggu terbatas di setiap jalur lambat: hasil parsial yang sudah terbukti tampil dulu, sisanya dilengkapi di latar dan mengisi cache — tidak ada halaman yang menunggu sumber paling lambat.
- Halaman publik memakai cache bersama; halaman yang memuat keadaan akun (watch, masuk/daftar, aktivitas) selalu privat dan tidak di-cache bersama.
- Situs diam saat tidak dipakai: tidak ada polling atau request latar yang berjalan sendiri.
- Font hanya dua: **Plus Jakarta Sans** (judul) dan **Nunito Sans** (isi/UI).

## Arsitektur

Satu Cloudflare Worker melayani semuanya:

```text
Pengunjung (HP / laptop)
        |
        v
+-------------------------------------------------------------+
|  Cloudflare Worker (satu deploy)                            |
|                                                             |
|  TanStack Start (React 19, SSR)                             |
|    - Halaman: beranda, cari, detail, genre, jadwal,        |
|      berita, ongoing, tamat, watch, riwayat, watchlist     |
|    - Server functions: katalog, pencarian, stream,         |
|      aktivitas akun  <-- pengganti peran Express/API       |
|                                                             |
|  Proxy pemutaran (terkunci login):                          |
|    stream-proxy, embed-proxy, blogger-proxy,               |
|    nimegami-proxy, stream-check, image-proxy (publik)      |
|                                                             |
|  Scraping/parsing sumber (Cheerio) + cache berlapis         |
+--------+---------------------------+------------------------+
         |                           |
         v                           v
  Cloudflare D1                Sumber data pihak ketiga
  (riwayat + watchlist         (katalog, episode, server
   per akun, cache persisten)   streaming, berita/extras)

  Clerk (login email + Google) -- sesi diverifikasi di Worker
```

Alur menonton secara singkat:

1. Pengunjung membuka episode; bila belum login, diarahkan ke panel login dan kembali sesudah masuk.
2. Server functions mengambil daftar server episode dari beberapa sumber, mengukur kualitas aslinya, memeriksa server yang rusak, dan mengurutkannya (Sub Indo terukur tertinggi dulu).
3. Player memutar server terbaik; proxy pemutaran meneruskan stream dengan header yang benar dan menolak request tanpa sesi valid.
4. Posisi pemutaran dilaporkan berkala dan disimpan ke akun di D1 untuk resume dan riwayat.
5. Bila server gagal di tengah jalan, failover berpindah ke server berikutnya tanpa pengguna perlu memilih manual — walaupun semua server tetap bisa dipilih sendiri dari daftar Semua Server.

## Alat dan teknologi yang digunakan

Semua yang tercantum di bawah ini benar-benar ada di `package.json` proyek ini, beserta perannya. Versi adalah versi yang terpasang di proyek.

### Framework dan runtime

| Alat | Versi | Dipakai untuk |
| --- | --- | --- |
| TanStack Start | ^1.168.60 | Framework full-stack: SSR, routing file-based, dan **server functions** yang menggantikan peran backend/API terpisah (tidak ada Express) |
| TanStack Router | ^1.170.27 | Routing halaman (beranda, detail, watch, genre, jadwal, dll) dengan type-safety |
| TanStack Query | ^5.101.1 | Cache dan fetching data di client, terintegrasi dengan SSR |
| React + React DOM | ^19.2.0 | UI seluruh halaman dan komponen |
| Vite | ^8.2.0 | Dev server dan bundler build |
| Nitro | 3.0.260603-beta | Preset `cloudflare-module`: mengubah hasil build menjadi modul Cloudflare Worker |
| TypeScript | ^5.8.3 | Bahasa utama seluruh codebase |
| Cloudflare Workers | — | Runtime produksi: satu Worker untuk frontend + API + proxy |
| Cloudflare D1 | — | Database SQLite di edge: riwayat/watchlist per akun dan cache persisten |
| Cloudflare Workers AI | — | Binding AI untuk membantu terjemahan sinopsis ke bahasa Indonesia bila sumber hanya menyediakan bahasa Inggris |

### UI dan styling

| Alat | Versi | Dipakai untuk |
| --- | --- | --- |
| Tailwind CSS | ^4.2.1 | Styling utility-first seluruh UI (via plugin `@tailwindcss/vite`) |
| Radix UI | berbagai ^1.x | Primitif komponen aksesibel: dialog, dropdown, tabs, slider, tooltip, avatar, dll |
| Lucide React | ^0.575.0 | Ikon UI |
| Motion | ^13.4.0 | Animasi antarmuka (diredam di beranda HP agar ringan) |
| Embla Carousel | ^8.6.0 | Carousel/rak geser di beranda |
| Sonner | ^2.0.7 | Notifikasi toast |
| Vaul | ^1.1.2 | Drawer geser (menu mobile) |
| CMDK | ^1.1.1 | Command palette / pencarian cepat |
| Recharts | ^2.15.4 | Grafik (statistik/diagnostik) |
| React Day Picker | ^9.14.0 | Pemilih tanggal |
| React Resizable Panels | ^4.6.5 | Panel yang bisa diubah ukurannya |
| Input OTP | ^1.4.2 | Input kode OTP pada alur login |
| class-variance-authority, clsx, tailwind-merge | — | Menyusun dan menggabungkan class Tailwind secara rapi |
| tw-animate-css | ^1.3.4 | Utilitas animasi untuk Tailwind |
| Plus Jakarta Sans + Nunito Sans | — | Satu-satunya dua font yang dipakai situs |

### Player dan video

| Alat | Versi | Dipakai untuk |
| --- | --- | --- |
| Video.js | ^8.24.0 | Player native untuk stream langsung (MP4/HLS), dimuat dinamis hanya bila server direct yang terpilih |
| hls.js | (di dalam jalur player) | Memutar stream HLS multi-varian di clean player, termasuk penguncian varian 1080p |
| Player shell sendiri | — | Clean player seragam untuk Blogger/vkspeed/Nimegami dan helper untuk embed: tombol seragam, double-tap, shortcut, wake lock, fade bersih saat pause, laporan posisi untuk resume |

### Scraping dan data

| Alat | Versi | Dipakai untuk |
| --- | --- | --- |
| Cheerio | ^1.2.0 | Parsing HTML halaman sumber di server (katalog, detail, episode, daftar server) — inti web scraping proyek ini |
| Zod | ^3.24.2 | Validasi skema data (input server functions, endpoint aktivitas) |
| React Hook Form + resolvers | ^7.71.2 | Form di client dengan validasi Zod |
| date-fns | ^4.1.0 | Format dan perhitungan tanggal (jadwal rilis, riwayat) |

### Autentikasi dan database

| Alat | Versi | Dipakai untuk |
| --- | --- | --- |
| Clerk (`@clerk/tanstack-react-start`) | ^1.8.1 | Login email + Google, panel masuk/daftar, sesi pengguna |
| Clerk Localizations | ^4.30.0 | Bahasa Indonesia (idID) pada panel login |
| Cloudflare D1 | — | Tabel riwayat + watchlist per user id Clerk; user id diambil dari token sesi terverifikasi, tidak dipercaya dari client |
| Firebase | ^12.19.0 | Kode lama yang **dorman** (config kosong, tidak dipakai login saat ini); dipertahankan agar tidak merusak apa pun, boleh diabaikan |

### Deploy dan tooling

| Alat | Versi | Dipakai untuk |
| --- | --- | --- |
| Wrangler | ^4 (via npx) | Deploy Worker, mengelola D1, secret, dan route domain |
| deploy.py | — | Skrip build + deploy satu perintah (versi aman tanpa kredensial tertanam) |
| ESLint + Prettier | ^9.32.0 / ^3.7.3 | Lint dan format kode |
| Skrip regresi (`scripts/regression-check.mjs`) | — | Ratusan pemeriksaan otomatis: kunci login, label-vs-ukuran kualitas, player, cache, dan permukaan halaman |

Yang **tidak** dipakai: Express, server Node.js terpisah, database server konvensional, dan framework CSS selain Tailwind. Backend-nya adalah server functions TanStack Start di dalam Worker yang sama.

## Sumber data

Katalog, episode, dan server streaming diambil dari beberapa situs/API anime pihak ketiga yang menyediakan subtitle Indonesia, ditambah sumber Sub Eng sebagai cadangan dan sumber extras untuk berita/karakter/countdown. Data diambil dan dirapikan di server (scraping dengan Cheerio, cache berlapis), lalu disajikan sebagai katalog NimeHub. Sinopsis ditampilkan dalam bahasa Indonesia; bila sumber hanya menyediakan bahasa Inggris, terjemahan dibantu Workers AI dan diberi label jujur sebagai terjemahan otomatis.

Seluruh konten anime, poster, dan video adalah milik pemilik hak ciptanya masing-masing. NimeHub tidak menyimpan file video; streaming diteruskan dari host sumber. Proyek ini dibuat untuk pembelajaran dan penggunaan pribadi — bila kamu men-deploy-nya sendiri, tanggung jawab atas penggunaan sumber data ada padamu.

## Struktur folder

```text
NimeHub/
├── public/                  Aset statis: logo, favicon, og-image,
│                            manifest PWA, robots.txt, service worker
│   └── images/              Logo mata dan gambar pendukung
├── scripts/
│   └── regression-check.mjs Skrip regresi otomatis
├── shims/                   Shim kecil untuk kompatibilitas build
├── src/
│   ├── routes/              Halaman (file-based routing TanStack):
│   │                          index (beranda), cari, anime/ (detail),
│   │                          watch/ (nonton), genre/, jadwal, berita,
│   │                          ongoing, tamat, riwayat, watchlist,
│   │                          masuk.$ / daftar.$ (panel Clerk), profil
│   ├── components/
│   │   ├── anime/           Komponen katalog dan player
│   │   ├── social/          Komponen diskusi/sosial episode
│   │   └── ui/              Komponen UI dasar (Radix + Tailwind)
│   ├── lib/
│   │   ├── sources/         Parser/scraper tiap sumber data
│   │   │                      (katalog, episode, server, extras)
│   │   ├── *.functions.ts   Server functions (API internal)
│   │   ├── *.server.ts      Logika khusus server: proxy streaming,
│   │   │                      player shell, cache D1, auth Clerk,
│   │   │                      aktivitas akun, sinopsis
│   │   └── ...              Riwayat, watchlist, tema, utilitas
│   ├── server.ts            Entry Worker: header keamanan/CSP,
│   │                          cache dokumen, routing proxy
│   ├── start.ts             Konfigurasi TanStack Start
│   ├── router.tsx           Konfigurasi router + Query
│   └── styles.css           Tailwind dan gaya global player/UI
├── supabase/                Skema SQL warisan fitur lama (opsional)
├── deploy.py                Build + deploy ke Cloudflare
├── providers.ts             Definisi provider/sumber
├── vite.config.ts           Konfigurasi Vite + TanStack + Nitro
├── wrangler.jsonc           Konfigurasi Cloudflare Worker + D1
├── .env.example             Contoh variabel lingkungan lokal
├── package.json             Dependencies dan skrip npm
└── README.md                Dokumen ini
```

## Prasyarat

- Node.js 20 atau lebih baru dan npm.
- Akun Cloudflare (gratis cukup untuk memulai) dengan Wrangler: `npx wrangler login`.
- Akun Clerk untuk login (aplikasi dengan metode email + Google).
- Python 3 bila memakai `deploy.py` (opsional; perintah manualnya ada di bawah).
- Domain sendiri bila ingin production seperti demo (opsional; bisa mulai dari subdomain workers.dev).

## Menjalankan di lokal

```bash
npm install
cp .env.example .env.local   # lalu isi publishable key Clerk (pk_test_...)
npm run dev                  # http://localhost:3000
```

Skrip npm yang tersedia:

| Perintah | Fungsi |
| --- | --- |
| `npm run dev` | Dev server Vite di port 3000 |
| `npm run build` | Build produksi (untuk Cloudflare: `NITRO_PRESET=cloudflare-module npm run build`) |
| `npm run preview` | Pratinjau hasil build |
| `npm run lint` | ESLint |
| `npm run format` | Prettier |

Catatan lokal: fitur yang bergantung pada binding Cloudflare (D1 aktivitas akun, Workers AI) berjalan penuh di deploy Cloudflare; di dev lokal sebagian fitur itu bisa kosong/terbatas, tetapi katalog, pencarian, dan halaman publik tetap bisa dikembangkan.

## Konfigurasi yang harus diisi

Paket ini tidak memuat kredensial apa pun. Isi placeholder berikut dengan milikmu:

| Konfigurasi | Di mana | Keterangan |
| --- | --- | --- |
| `VITE_CLERK_PUBLISHABLE_KEY` | `.env.local` (lokal) dan `vars` di `wrangler.jsonc` (production) | Publishable key Clerk: `pk_test_...` untuk lokal, `pk_live_...` untuk production. Aman publik |
| `CLERK_SECRET_KEY` | Secret Worker: `npx wrangler secret put CLERK_SECRET_KEY` | **Jangan pernah** ditulis ke file yang ter-commit atau dikirim lewat chat |
| `database_id` D1 | `wrangler.jsonc` bagian `d1_databases` | Hasil `npx wrangler d1 create nimehub-activity` |
| `EXTRAS_URL` | `vars` di `wrangler.jsonc` | Host sumber extras (berita, karakter, countdown). Kosong = halaman berita kosong |
| `routes` | `wrangler.jsonc` | Ganti `nimehub.my.id` dengan domainmu, atau hapus untuk memakai workers.dev |

## Deploy ke Cloudflare

1. **Buat database D1** untuk aktivitas akun:

   ```bash
   npx wrangler d1 create nimehub-activity
   ```

   Salin `database_id` hasilnya ke `wrangler.jsonc`.

2. **Siapkan Clerk** (ringkas):
   - Buat aplikasi di Clerk Dashboard, aktifkan metode **email** dan **Google** saja.
   - Untuk production, buat production instance dengan domainmu; pasang record DNS yang diminta Clerk (frontend API, accounts, mail/DKIM, DMARC) sebagai **DNS-only** di Cloudflare, tunggu status Domain DNS, SSL, dan Email DNS selesai.
   - Untuk Google OAuth production, buat OAuth client Web application di Google Cloud dengan redirect URI `https://clerk.<domainmu>/v1/oauth_callback`, lalu masukkan Client ID/Secret sebagai custom credentials di Clerk (secret tidak pernah lewat chat/file repo).
   - Salin publishable key production (`pk_live_...`) ke `vars` di `wrangler.jsonc`.

3. **Isi `wrangler.jsonc`**: publishable key, `database_id`, `EXTRAS_URL`, dan route domainmu.

4. **Build dan deploy** (satu perintah):

   ```bash
   python3 deploy.py
   ```

   Atau manual:

   ```bash
   NITRO_PRESET=cloudflare-module npm run build
   npx wrangler deploy --config wrangler.jsonc
   ```

5. **Verifikasi**: buka domainmu, cek beranda tampil, panel `/masuk` berbahasa Indonesia dengan tombol Google + email, membuka episode tanpa login diarahkan ke panel login, dan sesudah login episode memutar serta riwayat tersimpan.

## Pemeriksaan regresi

```bash
node scripts/regression-check.mjs
```

Skrip ini memeriksa ratusan hal sekaligus: kunci streaming tanpa login, endpoint aktivitas menolak tanpa sesi, label kualitas sesuai ukuran terukur, perilaku player, cache, dan permukaan halaman utama. Jalankan sesudah perubahan besar dan sebelum deploy.

## Troubleshooting singkat

- **Halaman berita kosong** — hampir selalu `EXTRAS_URL` belum diisi atau host extras-nya berpindah/mati. Periksa `vars` di `wrangler.jsonc` lebih dulu; var yang hanya dipasang di dashboard bisa terhapus oleh deploy berikutnya.
- **Panel login tidak muncul / tombol Google error** — periksa publishable key yang terpasang sesuai instance (test vs live), record DNS Clerk sudah DNS-only dan terverifikasi, dan redirect URI Google OAuth persis `https://clerk.<domainmu>/v1/oauth_callback`. Bila muncul pesan verifikasi browser saat daftar, pastikan CSP situs mengizinkan host pemeriksa Clerk (`*.protect.clerk.com`).
- **Tulisan 1080p tapi terasa 360p** — bedakan label server dan pill player: pill menunjukkan resolusi yang benar-benar diputar. Server terbukti 1080p dikunci tetap 1080p; bila pill tetap rendah, periksa apakah Data Saver aktif di HP atau koneksi memang di bawah bitrate varian 1080p (player turun satu tingkat sesudah stall berulang agar tidak spinner selamanya).
- **Satu server hitam/macat** — failover seharusnya berpindah sendiri; server yang terbukti rusak berlabel "(Server Error)". Bila episode tertentu tidak punya server Sub Indo yang hidup di semua sumber, situs menampilkan error jujur dan cadangan Sub Eng bila ada.
- **Loading terasa lama saat pertama dibuka** — colo Cloudflare yang dingin merender sekali lalu ter-cache; kunjungan berikutnya jauh lebih cepat. Hasil parsial memang sengaja tampil dulu dan dilengkapi di latar.

## Kredit dan lisensi

Dikembangkan oleh **DeltaBlaze** — [nimehub.my.id](https://nimehub.my.id).

Lisensi belum ditentukan; hak cipta kode ada pada pemiliknya. Konten anime, poster, dan video milik pemilik hak cipta masing-masing (lihat bagian Sumber data).
