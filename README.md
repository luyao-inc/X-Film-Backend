# xfilm Backend

Cloud API for xfilm desktop: PKCE connect (`ofk_` keys), media credits, community, and admin.

## Quick start (Docker)

Full stack (Postgres + Redis + MinIO + API + Front):

```bash
cd xfilm-Backend
docker compose up -d --build
```

| Service | URL |
|---------|-----|
| API | http://127.0.0.1:5300 |
| Front / Connect | http://127.0.0.1:5310 |
| Admin (separate container) | http://127.0.0.1:5311 |
| MinIO API | http://127.0.0.1:9020 |
| MinIO console | http://127.0.0.1:9021 |

Default admin: `admin` / `admin888`  
New members receive **100** credits on register.

Point xfilm desktop at this cloud (see also [`xfilm/docs/cloud-local.md`](../xfilm/docs/cloud-local.md)):

```powershell
$env:OPENFILM_API_URL = "http://127.0.0.1:5300"
```

### Local without Docker

```bash
cp .env.example .env   # USE_PGLITE=1
pnpm install && pnpm dev
# Front: cd ../xfilm-Front && pnpm install && pnpm dev
```
