import base64, concurrent.futures, hashlib, json, pathlib, tarfile, urllib.request
root=pathlib.Path(r"E:\ResDomain\outputs\tianhe-batch2-20261030")
lock=pathlib.Path(r"E:\ResDomain\_tmp\biomni-batch2-integration-20261030\package-lock.json")
cache=pathlib.Path(r"C:\Users\LC\AppData\Local\npm-cache\_cacache\content-v2")
download=root/"npm-downloads"; download.mkdir(exist_ok=True)
entries={}
def allows(values, target):
    if not values: return True
    return "!"+target not in values and (target in values or all(v.startswith("!") for v in values))
for name,p in json.loads(lock.read_text())["packages"].items():
    if not all(allows(p.get(k),v) for k,v in [("os","linux"),("cpu","arm64"),("libc","glibc")]): continue
    if not p.get("integrity"): continue
    alg,encoded=p["integrity"].split("-",1); h=base64.b64decode(encoded.split()[0]).hex()
    rel=pathlib.Path(alg)/h[:2]/h[2:4]/h[4:]
    entries[str(rel)]=(name,p,rel)
def prepare(entry):
    name,p,rel=entry; alg=p["integrity"].split("-",1)[0]; expected=rel.parts[1]+rel.parts[2]+rel.parts[3]
    path=cache/rel; origin="existing npm content cache"
    if not path.is_file():
        url=p.get("resolved","")
        assert url.startswith("https://registry.npmjs.org/"), url
        path=download/expected
        if not path.is_file():
            error=None
            for attempt in range(2):
                try:
                    with urllib.request.urlopen(url,timeout=60) as response, path.open("wb") as out:
                        while True:
                            chunk=response.read(1024*1024)
                            if not chunk: break
                            out.write(chunk)
                    error=None;break
                except Exception as exc: error=exc
            if error: raise error
        origin=url
    digest=hashlib.new(alg)
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024),b""): digest.update(chunk)
    assert digest.hexdigest()==expected, name
    return path,rel,{"name":name,"version":p["version"],"integrity":p["integrity"],"source":origin}
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    prepared=list(pool.map(prepare,entries.values()))
with tarfile.open(root/"npm-offline-cache.tgz","w:gz",compresslevel=1) as out:
    for path,rel,_ in prepared:
        out.add(path,arcname=str(pathlib.Path("npm-cache/_cacache/content-v2")/rel).replace("\\","/"),recursive=False)
(root/"dependency-manifest.json").write_text(json.dumps({"platform":"linux-arm64-glibc","lock_sha256":hashlib.sha256(lock.read_bytes()).hexdigest(),"packages":[x[2] for x in prepared]},indent=2)+"\n")
print(json.dumps({"verified_packages":len(prepared),"archive_bytes":(root/"npm-offline-cache.tgz").stat().st_size}))
