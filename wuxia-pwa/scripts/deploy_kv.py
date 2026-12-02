"""Deploy a built copy of the game to a Cloudflare Pages project whose worker
serves the files out of a D1 database (and, for files stored before 2026-12-02,
a KV namespace).

Usage: python3 scripts/deploy_kv.py <built dir> <build id> [--project NAME] [--dry-run] [--bootstrap FILE]

Files are stored once per content: the key is a hash of the bytes, and an index
of hash -> key is kept in the database, so a deploy writes only the files that
changed. New files go to D1 as base64 text in parts (a KV namespace on the free
plan takes 1000 writes a day, which a few full deploys used up); keys without
the "d1:" prefix are older files still read from KV. Nothing here is
secret: the account is looked up through the API, and the request is
authenticated by whatever the environment provides for the Cloudflare API host
(CLOUDFLARE_API_TOKEN, or a proxy that injects one).
"""
import base64, hashlib, json, os, subprocess, sys, tempfile
from pathlib import Path

args = sys.argv[1:]
def opt(name, default=None):
    if name in args:
        i = args.index(name); v = args[i + 1]; del args[i:i + 2]; return v
    return default
dry = "--dry-run" in args
if dry: args.remove("--dry-run")
project = opt("--project", "chata-fa")
bootstrap = opt("--bootstrap")
out, build = Path(args[0]), args[1]
token = os.environ.get("CLOUDFLARE_API_TOKEN", "from-proxy")
HOST = "https://api.cloudflare.com/client/v4"

def curl(*a, raw=False):
    r = subprocess.run(["curl", "-s", "-H", f"Authorization: Bearer {token}", *a], capture_output=True, text=True)
    if raw: return r.stdout
    try: return json.loads(r.stdout)
    except Exception: return {"success": False, "raw": r.stdout[:300]}

acct = curl(f"{HOST}/accounts")["result"][0]["id"]
API = f"{HOST}/accounts/{acct}"
title = f"{project}-site"
ns = next((n["id"] for n in curl(f"{API}/storage/kv/namespaces?per_page=100")["result"] if n["title"] == title), None)
if not ns:
    if dry: sys.exit("no namespace yet; a real run would create it")
    ns = curl("-X", "POST", f"{API}/storage/kv/namespaces", "-H", "Content-Type: application/json", "-d", json.dumps({"title": title}))["result"]["id"]

dbname = f"{project}-files"
dbs = curl(f"{API}/d1/database?per_page=100").get("result") or []
db = next((d["uuid"] for d in dbs if d["name"] == dbname), None)
if not db:
    if dry: print("no database yet; a real run would create it")
    else: db = curl("-X", "POST", f"{API}/d1/database", "-H", "Content-Type: application/json", "-d", json.dumps({"name": dbname}))["result"]["uuid"]

def sql(statement, params=()):
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f: json.dump({"sql": statement, "params": list(params)}, f); name = f.name
    d = curl("-X", "POST", f"{API}/d1/database/{db}/query", "-H", "Content-Type: application/json", "--data-binary", f"@{name}")
    os.unlink(name)
    if not d.get("success"): sys.exit(f"database call failed, nothing was deployed: {d.get('errors') or d.get('raw')}")
    return d["result"][0].get("results", [])

# hash -> key of everything already stored
index = {}
if db:
    sql("CREATE TABLE IF NOT EXISTS files (key TEXT NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (key, part))")
    sql("CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)")
    rows = sql("SELECT value FROM meta WHERE name = 'index'")
    if rows: index = json.loads(rows[0]["value"])
if not index and bootstrap: index = json.loads(Path(bootstrap).read_text())

files = sorted(p for p in out.rglob("*") if p.is_file() and p.suffix != ".woff")
paths, todo = {}, []
for p in files:
    raw = p.read_bytes(); h = hashlib.sha256(raw).hexdigest()[:32]
    if h not in index:
        index[h] = f"d1:{h}"; todo.append((index[h], raw))
    paths[p.relative_to(out).as_posix()] = index[h]
size = sum(len(r) for _, r in todo)
print(f"{len(files)} files, {len(todo)} to upload ({size // 1024} kB)")
if dry: sys.exit(0)

PART = 450_000  # bytes of the file per row; base64 makes it a third longer, well under D1's 2 MB a value
rows = 0
for key, raw in todo:
    if sql("SELECT COUNT(*) AS n FROM files WHERE key = ?", [key])[0]["n"] > 0: sql("DELETE FROM files WHERE key = ?", [key])
    for i in range(0, max(1, len(raw)), PART):
        sql("INSERT INTO files (key, part, data) VALUES (?, ?, ?)", [key, i // PART, base64.b64encode(raw[i:i + PART]).decode()]); rows += 1
sql("INSERT INTO meta (name, value) VALUES ('index', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", [json.dumps(index)])
print("uploaded", len(todo), "files in", rows, "rows, and the index")

worker = (Path(__file__).parent / "deploy_kv_worker.js").read_text().replace("__BUILD__", build).replace("__PATHS__", json.dumps(paths))
cfg = {"kv_namespaces": {"SITE": {"namespace_id": ns}}, "d1_databases": {"DB": {"id": db}}, "compatibility_date": "2026-06-01"}
d = curl("-X", "PATCH", f"{API}/pages/projects/{project}", "-H", "Content-Type: application/json", "-d", json.dumps({"deployment_configs": {"production": cfg, "preview": cfg}}))
if not d.get("success"): sys.exit(f"binding failed: {d.get('errors')}")
with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f: f.write(worker); wname = f.name
d = curl("-X", "POST", f"{API}/pages/projects/{project}/deployments", "-F", "manifest={}", "-F", "branch=main", "-F", f"_worker.js=@{wname};type=application/javascript")
os.unlink(wname)
print("deploy", d.get("success"), d.get("errors"), (d.get("result") or {}).get("url"))
if not d.get("success"): sys.exit(1)
