"""Deploy a built copy of the game to a Cloudflare Pages project whose worker
serves the files out of a KV namespace.

Usage: python3 scripts/deploy_kv.py <built dir> <build id> [--project NAME] [--dry-run] [--bootstrap FILE]

Files are stored once per content: the key is a hash of the bytes, and an index
of hash -> key is kept in the namespace itself, so a deploy writes only the
files that changed (the free plan allows 1000 KV writes a day). Nothing here is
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

# hash -> key of everything already stored
index = {}
got = curl(f"{API}/storage/kv/namespaces/{ns}/values/_index.json", raw=True)
try:
    j = json.loads(got)
    if isinstance(j, dict) and "success" not in j: index = j
except Exception: pass
if not index and bootstrap: index = json.loads(Path(bootstrap).read_text())

files = sorted(p for p in out.rglob("*") if p.is_file() and p.suffix != ".woff")
paths, todo = {}, []
for p in files:
    raw = p.read_bytes(); h = hashlib.sha256(raw).hexdigest()[:32]
    if h not in index:
        index[h] = f"h/{h}"; todo.append((index[h], raw))
    paths[p.relative_to(out).as_posix()] = index[h]
size = sum(len(r) for _, r in todo)
print(f"{len(files)} files, {len(todo)} to upload ({size // 1024} kB), {len(todo) + 1} KV writes")
if dry: sys.exit(0)

batch, n = [], 0
def flush():
    global batch, n
    if not batch: return
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f: json.dump(batch, f); name = f.name
    d = curl("-X", "PUT", f"{API}/storage/kv/namespaces/{ns}/bulk", "-H", "Content-Type: application/json", "--data-binary", f"@{name}")
    os.unlink(name)
    if not d.get("success"): sys.exit(f"upload failed, nothing was deployed: {d.get('errors') or d.get('raw')}")
    n += len(batch); batch = []
total = 0
for key, raw in todo:
    batch.append({"key": key, "value": base64.b64encode(raw).decode(), "base64": True}); total += len(raw)
    if total > 8_000_000: flush(); total = 0
batch.append({"key": "_index.json", "value": json.dumps(index)})
flush(); print("uploaded", n - 1, "files and the index")

worker = (Path(__file__).parent / "deploy_kv_worker.js").read_text().replace("__BUILD__", build).replace("__PATHS__", json.dumps(paths))
cfg = {"kv_namespaces": {"SITE": {"namespace_id": ns}}, "compatibility_date": "2026-06-01"}
d = curl("-X", "PATCH", f"{API}/pages/projects/{project}", "-H", "Content-Type: application/json", "-d", json.dumps({"deployment_configs": {"production": cfg, "preview": cfg}}))
if not d.get("success"): sys.exit(f"binding failed: {d.get('errors')}")
with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f: f.write(worker); wname = f.name
d = curl("-X", "POST", f"{API}/pages/projects/{project}/deployments", "-F", "manifest={}", "-F", "branch=main", "-F", f"_worker.js=@{wname};type=application/javascript")
os.unlink(wname)
print("deploy", d.get("success"), d.get("errors"), (d.get("result") or {}).get("url"))
if not d.get("success"): sys.exit(1)
