#!/usr/bin/env python3
"""Build + deploy NimeHub ke Cloudflare (satu Worker: frontend + API).

Versi aman untuk repo publik: tidak ada token/ID akun tertanam.
Autentikasi memakai `npx wrangler login` yang sudah kamu lakukan,
atau variabel lingkungan CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID
milikmu sendiri bila kamu memasangnya.

Sebelum deploy, isi placeholder di wrangler.jsonc:
  - VITE_CLERK_PUBLISHABLE_KEY  (pk_live_... dari Clerk Dashboard)
  - database_id D1              (hasil `npx wrangler d1 create nimehub-activity`)
  - EXTRAS_URL                  (host extras milikmu, atau kosongkan)
  - routes                      (domain kamu)

CLERK_SECRET_KEY (bila dipakai) pasang sebagai secret Worker:
  npx wrangler secret put CLERK_SECRET_KEY
Jangan pernah menulis secret ke file yang ter-commit.
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))

env = dict(os.environ)
env["NITRO_PRESET"] = "cloudflare-module"
env["CI"] = "true"

# Publishable key untuk build: dari lingkungan bila ada; bila tidak,
# Vite membaca .env.local, dan vars di wrangler.jsonc dipakai Worker.
# (Tidak ada key tertanam di script ini.)

result = subprocess.run(["npm", "run", "build"], cwd=HERE, env=env)
if result.returncode != 0:
    sys.exit(result.returncode)

result = subprocess.run(
    ["npx", "-y", "wrangler@4", "deploy", "--config", "wrangler.jsonc"],
    cwd=HERE,
    env=env,
)
sys.exit(result.returncode)
