#!/usr/bin/env bash
# Comfy Studio: one-command incremental APK build and release.
set -euo pipefail
exec python3 - "$(readlink -f "$0")" "$@" <<'PY_BUILD'
import os, sys, re, json, time, hashlib, shutil, subprocess, pathlib, tempfile
import zipfile, fcntl, signal, argparse, threading, stat, urllib.request, urllib.error
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from contextlib import contextmanager

START = time.monotonic()
P = pathlib.Path
SCRIPT = P(sys.argv[1]).resolve()
ROOT = SCRIPT.parent
REPO_NAME = "mgrxyal/comfy-studio"
REPO_URL = "https://github.com/mgrxyal/comfy-studio.git"
CERT = "53df2e3e7d111686080e4f66307769306e9a453c6f9ede9ded560167798893fd"
CORES = min(8, os.cpu_count() or 8)
SDK = P(os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or "/opt/android-sdk")
if not (SDK / "build-tools").is_dir():
    SDK = P("/opt/android-sdk")
BT = SDK / "build-tools/34.0.0"
D8 = SDK / "build-tools/35.0.0/d8"
D8JAR = SDK / "build-tools/35.0.0/lib/d8.jar"
ANDROID = SDK / "platforms/android-34/android.jar"
AAPT = BT / "aapt2"
CACHE = ROOT / "build-cache"
KS = ROOT / "keystore/comfystudio.jks"
PASS = ROOT / "keystore/.pass"
NS = "{http://schemas.android.com/apk/res/android}"
GPUS = ("G4", "A100", "L4")

parser = argparse.ArgumentParser(prog="./build.sh", usage="./build.sh VERSION [--no-release] [--clean] [--notes TEXT]")
parser.add_argument("version", nargs="?", help="new version, e.g. 4.1.2; omit with --no-release to build current version")
parser.add_argument("--no-release", action="store_true", help="build locally; do not run git or GitHub operations")
parser.add_argument("--clean", action="store_true", help="clear compilation cache before building")
parser.add_argument("--notes", help="GitHub release notes")
args = parser.parse_args(sys.argv[2:])
if args.version:
    args.version = args.version[1:] if args.version.startswith("v") else args.version
    if not re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", args.version):
        parser.error("version must be X.Y.Z")
elif not args.no_release:
    parser.error("a version is required for a release")

lock = threading.RLock()
print_lock = threading.Lock()

def log(s):
    with print_lock:
        print(s, flush=True)

@contextmanager
def timed(name):
    t = time.monotonic()
    result = {"status": "done"}
    try:
        yield result
    except BaseException:
        result["status"] = "FAILED"
        raise
    finally:
        now = time.monotonic()
        log(f"[{now-START:6.2f}s] {name:<22} {now-t:6.3f}s  {result['status']}")

def run(cmd, cwd=ROOT, check=True, input=None, binary=False):
    cmd = [str(x) for x in cmd]
    p = subprocess.run(cmd, cwd=str(cwd), stdin=subprocess.DEVNULL if input is None else None,
                       input=input, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if check and p.returncode:
        msg = (p.stdout + p.stderr).decode("utf-8", "replace").strip()
        raise RuntimeError(f"Command failed ({p.returncode}): {' '.join(cmd[:3])}\n{msg}")
    out = p.stdout if binary else p.stdout.decode("utf-8", "replace")
    err = p.stderr.decode("utf-8", "replace").strip()
    if check and err and P(cmd[0]).name not in ("git", "gh"):
        log(err)
    if not check:
        return p
    return out

def sha(b):
    return hashlib.sha256(b).hexdigest()

def fh(p):
    with open(p, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def key(obj):
    return sha(json.dumps(obj, sort_keys=True, separators=(",", ":")).encode())

def files(base):
    base = P(base)
    if not base.exists():
        return []
    result = []
    for p in sorted(base.rglob("*")):
        rel = p.relative_to(base)
        if "__pycache__" in rel.parts or p.suffix == ".pyc":
            continue
        if p.is_symlink():
            raise RuntimeError(f"Symlinks are not supported in build inputs: {p}")
        if p.is_file():
            result.append(p)
    return result

def tree(base):
    base = P(base)
    return {p.relative_to(base).as_posix(): fh(p) for p in files(base)}

def reset(p):
    p = P(p)
    if p.is_dir() and not p.is_symlink():
        shutil.rmtree(p)
    elif p.exists() or p.is_symlink():
        p.unlink()

def fresh(p):
    reset(p)
    P(p).mkdir(parents=True, exist_ok=True)
    return P(p)

def atomic_bytes(p, data):
    p = P(p)
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix="." + p.name + ".", dir=str(p.parent))
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        if p.exists():
            os.chmod(tmp, stat.S_IMODE(p.stat().st_mode))
        else:
            os.chmod(tmp, 0o644)
        os.replace(tmp, p)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)

def save_json(p, data):
    atomic_bytes(p, (json.dumps(data, indent=1, sort_keys=True) + "\n").encode())

def load_json(p, default=None):
    try:
        return json.loads(P(p).read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return {} if default is None else default

CACHE.mkdir(exist_ok=True)
lockfile = open(CACHE / "lock", "w")
try:
    fcntl.flock(lockfile, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit("Another Comfy Studio build is already running.")

ART = CACHE / "artifacts"
if args.clean:
    reset(ART)
ART.mkdir(exist_ok=True)
STATE_FILE = CACHE / "state.json"
state = {} if args.clean else load_json(STATE_FILE)
state.setdefault("steps", {})
state.setdefault("dex", {})

def save_state():
    with lock:
        save_json(STATE_FILE, state)

def cached(name, inputs, fn, directory=None, label=None):
    directory = P(directory or ART / name)
    k = key(inputs)
    with timed(label or name) as tm:
        with lock:
            old = state["steps"].get(name)
        if old and old.get("key") == k and directory.is_dir() and tree(directory) == old.get("outputs"):
            tm["status"] = "cached"
            return directory
        with lock:
            state["steps"].pop(name, None)
        fresh(directory)
        detail = fn(directory)
        outputs = tree(directory)
        if not outputs:
            raise RuntimeError(f"{name} produced no output")
        with lock:
            state["steps"][name] = {"key": k, "outputs": outputs}
        tm["status"] = "built" + (f" ({detail})" if detail else "")
        return directory

def write_zip(path, entries):
    """entries: (zip name, bytes, compression, optional original ZipInfo)."""
    with zipfile.ZipFile(path, "w") as z:
        for name, data, compress in entries:
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = compress
            info.external_attr = 0o644 << 16
            z.writestr(info, data)

def current_version():
    m = ET.parse(ROOT / "src/AndroidManifest.xml").getroot()
    return m.attrib[NS + "versionName"], int(m.attrib[NS + "versionCode"])

def required_sub(text, pattern, repl, filename):
    new, n = re.subn(pattern, repl, text)
    if not n:
        raise RuntimeError(f"Version field not found in {filename}: {pattern}")
    return new

originals = {}
published_commit = False

def apply_version(version, code, old_version):
    changes = {}
    def edit(rel, fn):
        p = ROOT / rel
        before = p.read_bytes()
        after = fn(before.decode("utf-8")).encode("utf-8")
        if after != before:
            changes[p] = (before, after)

    def manifest(t):
        t = required_sub(t, r'android:versionCode="\d+"', f'android:versionCode="{code}"', "AndroidManifest.xml")
        return required_sub(t, r'android:versionName="[^"]+"', f'android:versionName="{version}"', "AndroidManifest.xml")
    edit("src/AndroidManifest.xml", manifest)

    def main_java(t):
        t = required_sub(t, r'APP_USER_AGENT\s*=\s*"ComfyStudio/[^"]+ \(Android; WebView\)"',
                         f'APP_USER_AGENT = "ComfyStudio/{version} (Android; WebView)"', "MainActivity.java")
        t = required_sub(t, r'res\.put\("versionCode",\s*\d+\)', f'res.put("versionCode", {code})', "MainActivity.java")
        return required_sub(t, r'res\.put\("versionName",\s*"[^"]+"\)', f'res.put("versionName", "{version}")', "MainActivity.java")
    edit("src/java/com/mgrxyal/comfystudio/MainActivity.java", main_java)

    js_pat = r'versionCode\s*:\s*\d+\s*,\s*versionName\s*:\s*(["\'])[^"\']+\1'
    found = False
    for p in files(ROOT / "src/assets"):
        if p.suffix == ".js":
            rel = p.relative_to(ROOT).as_posix()
            t = p.read_text()
            if re.search(js_pat, t):
                found = True
                edit(rel, lambda t, rel=rel: required_sub(t, js_pat,
                     f'versionCode: {code}, versionName: "{version}"', rel))
    if not found:
        raise RuntimeError("JavaScript version fallback not found")

    def html(t):
        return required_sub(t, r'(<span id="appVersionLabel"[^>]*>)v[^<]+(</span>)',
                            lambda m: f"{m.group(1)}v{version} (build {code}){m.group(2)}", "index.html")
    edit("src/assets/index.html", html)

    for p, (before, after) in changes.items():
        originals[p] = before
        atomic_bytes(p, after)

def restore_versions():
    for p, before in originals.items():
        if p.read_bytes() != before:
            atomic_bytes(p, before)
    if originals:
        log("Restored original version files after failed build.")

# The workspace and the Git checkout historically store notebooks in different places.
NOTEBOOKS_AT_ROOT = not (ROOT / "notebooks").exists() and (ROOT / ".git").exists()

def forbidden(path):
    p = P(path)
    parts = p.parts
    name = p.name.lower()
    return (
        any(x in {".git", "keystore", "build-cache", "release-repo", "__pycache__", "node_modules"} for x in parts)
        or name == ".pass" or name.startswith(".env")
        or name.endswith((".jks", ".keystore", ".p12", ".pfx", ".pem", ".key", ".pass", ".apk", ".idsig", ".pyc"))
    )

def managed_local():
    result = {}
    for folder in ("src", "helper"):
        for p in files(ROOT / folder):
            rel = p.relative_to(ROOT).as_posix()
            if forbidden(rel):
                raise RuntimeError(f"Refusing to include sensitive or generated file from source: {rel}")
            result[rel] = p
    for name in ("notebook_cell_v410.ipynb", "notebooks_build.py", "build.sh", ".gitignore"):
        p = ROOT / name
        if not p.is_file():
            raise RuntimeError(f"Required release file missing: {name}")
        result[name] = p
    for gpu in GPUS:
        name = f"ComfyStudio-{gpu}.ipynb"
        p = ROOT / name if NOTEBOOKS_AT_ROOT else ROOT / "notebooks" / name
        result[name] = p
    return result

def is_managed_repo_path(path):
    return (
        path.startswith(("src/", "helper/"))
        or path in {"notebook_cell_v410.ipynb", "notebooks_build.py", "build.sh", ".gitignore"}
        or path in {f"ComfyStudio-{g}.ipynb" for g in GPUS}
    )

SYNC = CACHE / "sync.json"
INITIAL_CONTENTS = {}

def git(repo, *a, **kw):
    return run(["git", "-C", repo, *a], **kw)

def release_preflight(version):
    with timed("release preflight"):
        persistent = ROOT / "release-repo"
        override = os.environ.get("COMFY_STUDIO_REPO")
        if override:
            repo = P(override).resolve()
        elif (ROOT / ".git").exists():
            repo = ROOT
        elif (persistent / ".git").exists():
            repo = persistent
        elif (P("/tmp/csrepo/.git")).exists():
            repo = P("/tmp/csrepo")
        else:
            repo = persistent
        if not (repo / ".git").exists():
            if repo.exists() and any(repo.iterdir()):
                raise RuntimeError(f"Cannot clone into nonempty directory: {repo}")
            run(["gh", "repo", "clone", REPO_NAME, repo, "--", "--branch", "main"])
        origin = git(repo, "remote", "get-url", "origin").strip()
        if not re.fullmatch(r"(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)mgrxyal/comfy-studio(?:\.git)?/?", origin):
            raise RuntimeError(f"Unexpected Git origin in {repo}")
        if git(repo, "branch", "--show-current").strip() != "main":
            raise RuntimeError(f"{repo} is not on main")
        git(repo, "fetch", "--quiet", "--tags", "origin", "main")
        local_head = git(repo, "rev-parse", "HEAD").strip()
        remote_head = git(repo, "rev-parse", "origin/main").strip()
        if local_head != remote_head:
            ancestor = git(repo, "merge-base", "--is-ancestor", local_head, remote_head, check=False)
            if ancestor.returncode != 0:
                raise RuntimeError("Local main is ahead of or diverged from origin/main; resolve this before releasing.")
            if repo != ROOT and git(repo, "status", "--porcelain", "--untracked-files=no").strip():
                raise RuntimeError(f"Release checkout has local changes: {repo}")
            # Fast-forward only; a checkout with overlapping local edits will refuse.
            git(repo, "merge", "--ff-only", "origin/main")

        tag = "v" + version
        refs = git(repo, "ls-remote", "origin", f"refs/tags/{tag}").strip()
        if refs or git(repo, "tag", "--list", tag).strip():
            raise RuntimeError(f"Tag {tag} already exists")
        release = run(["gh", "api", f"repos/{REPO_NAME}/releases/tags/{tag}"], check=False)
        if release.returncode == 0:
            raise RuntimeError(f"Release {tag} already exists")
        if b"404" not in (release.stdout + release.stderr):
            raise RuntimeError("Could not check GitHub releases: " + release.stderr.decode("utf-8", "replace"))

        remote_manifest = git(repo, "show", "HEAD:src/AndroidManifest.xml")
        rm = ET.fromstring(remote_manifest)
        remote_version = rm.attrib[NS + "versionName"]
        remote_code = int(rm.attrib[NS + "versionCode"])
        if tuple(map(int, version.split("."))) <= tuple(map(int, remote_version.split("."))):
            raise RuntimeError(f"Release version {version} must be newer than {remote_version} on main")

        if repo != ROOT:
            dirty = git(repo, "status", "--porcelain", "--untracked-files=all").strip()
            if dirty:
                raise RuntimeError(f"Release checkout is not clean: {repo}\n{dirty}")
            base = load_json(SYNC).get("commit")
            gitdir = P(git(repo, "rev-parse", "--absolute-git-dir").strip())
            if not base:
                base = load_json(gitdir / "comfy-studio-sync.json").get("commit")
            head = git(repo, "rev-parse", "HEAD").strip()
            local = managed_local()
            if base and base != head:
                changed = git(repo, "diff", "--name-only", "-z", base, head).split("\0")
            elif base == head:
                changed = []
            else:
                changed = []
            conflicts = []
            for path in filter(None, changed):
                if not is_managed_repo_path(path):
                    continue
                rp = repo / path
                rb = rp.read_bytes() if rp.is_file() else None
                lb = INITIAL_CONTENTS.get(path)
                if rb != lb:
                    conflicts.append(path)
            if not base:
                # Recover a safe decision from Git history when local cache metadata is absent.
                # A workspace file matching an older committed version may be stale.
                tracked_now = set(x for x in git(repo, "ls-files", "-z").split("\0") if x)
                for path in sorted(set(INITIAL_CONTENTS) | {x for x in tracked_now if is_managed_repo_path(x)}):
                    rp = repo / path
                    rb = rp.read_bytes() if rp.is_file() else None
                    lb = INITIAL_CONTENTS.get(path)
                    if rb == lb:
                        continue
                    history = git(repo, "log", "--format=%H", "-n", "50", "--", path).splitlines()
                    for commit in history[1:]:
                        old = subprocess.run(["git", "-C", str(repo), "show", f"{commit}:{path}"],
                                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                        if old.returncode == 0 and old.stdout == lb:
                            conflicts.append(path)
                            break
                    if lb is None and rb is not None:
                        conflicts.append(path)
            if conflicts:
                raise RuntimeError("GitHub main changed files that differ in the workspace:\n" + "\n".join(conflicts))
        return repo, remote_code

def publish(repo, apk, version, code, remote_code):
    global published_commit
    if code <= remote_code:
        raise RuntimeError(f"versionCode {code} must be greater than published versionCode {remote_code}")
    with timed("git commit + push"):
        head = git(repo, "rev-parse", "HEAD").strip()
        remote = git(repo, "ls-remote", "origin", "refs/heads/main").split()
        if not remote or remote[0] != head:
            raise RuntimeError("origin/main changed during the build; nothing was pushed.")
        local = managed_local()
        tracked = [x for x in git(repo, "ls-files", "-z").split("\0") if x]
        bad = [x for x in tracked if forbidden(x)]
        if bad:
            raise RuntimeError("Sensitive or generated files are tracked by Git: " + ", ".join(bad))

        keystore_bytes = KS.read_bytes()
        for path, p in local.items():
            if not p.is_file():
                raise RuntimeError(f"Missing release file: {p}")
            data = p.read_bytes()
            if data == keystore_bytes or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----", data):
                raise RuntimeError(f"Refusing to publish private credential in {path}")

        paths = []
        for path, p in local.items():
            dest = repo / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            if p.resolve() != dest.resolve():
                if not dest.exists() or dest.read_bytes() != p.read_bytes() or (
                    bool(dest.stat().st_mode & 0o111) != bool(p.stat().st_mode & 0o111)):
                    shutil.copy2(p, dest)
            paths.append(path)
        for path in tracked:
            if is_managed_repo_path(path) and path not in local:
                dest = repo / path
                if dest.exists():
                    dest.unlink()
                paths.append(path)

        for secret in ("keystore/comfystudio.jks", "keystore/.pass", "build-cache/state.json"):
            ignored = git(repo, "check-ignore", "--no-index", "-q", secret, check=False)
            if ignored.returncode != 0:
                raise RuntimeError(f".gitignore does not exclude {secret}")

        # Explicit paths prevent unrelated files from being committed.
        git(repo, "add", "-A", "--", *paths)
        staged = [x for x in git(repo, "diff", "--cached", "--name-only", "-z").split("\0") if x]
        if any(forbidden(x) for x in staged):
            raise RuntimeError("Refusing to commit sensitive or generated staged files")
        unexpected = set(staged) - set(paths)
        if unexpected:
            raise RuntimeError("Unrelated staged changes: " + ", ".join(sorted(unexpected)))
        if not staged:
            raise RuntimeError("No changes to commit for this release")
        commit_cmd = []
        author = git(repo, "var", "GIT_AUTHOR_IDENT", check=False)
        committer = git(repo, "var", "GIT_COMMITTER_IDENT", check=False)
        if author.returncode != 0 or committer.returncode != 0:
            # Retain the identity used by the previous repository commits.
            commit_cmd = ["-c", "user.name=mgrxyal",
                          "-c", "user.email=338856741+mgrxyal@users.noreply.github.com"]
        git(repo, *commit_cmd, "commit", "-m", f"Release Comfy Studio v{version}")
        published_commit = True
        git(repo, "push", "origin", "HEAD:refs/heads/main")
        commit = git(repo, "rev-parse", "HEAD").strip()
        save_json(SYNC, {"commit": commit})
        gitdir = P(git(repo, "rev-parse", "--absolute-git-dir").strip())
        save_json(gitdir / "comfy-studio-sync.json", {"commit": commit})

    tag = "v" + version
    with timed("GitHub release"):
        run(["gh", "release", "create", tag, apk, "--repo", REPO_NAME,
             "--target", commit, "--title", f"Comfy Studio {tag}",
             "--notes", args.notes if args.notes is not None else f"Comfy Studio {tag} (build {code}).",
             "--latest"])

    url = f"https://github.com/{REPO_NAME}/releases/download/{tag}/{apk.name}"
    with timed("verify download"):
        last = None
        for attempt in range(6):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "ComfyStudio-build"})
                with urllib.request.urlopen(req, timeout=30) as response:
                    status_code = response.status
                    data = response.read()
                if status_code != 200:
                    raise RuntimeError(f"Download returned HTTP {status_code}")
                if sha(data) != fh(apk):
                    raise RuntimeError("Downloaded APK does not match local APK")
                log(f"Download HTTP 200: {url}")
                break
            except Exception as e:
                last = e
                if attempt == 5:
                    raise RuntimeError(f"Release download verification failed: {last}")
                time.sleep(2)

def main():
    global D8
    old_version, old_code = current_version()
    version = args.version or old_version
    if version == old_version:
        code = old_code
    else:
        if tuple(map(int, version.split("."))) < tuple(map(int, old_version.split("."))):
            raise RuntimeError(f"Refusing to downgrade from {old_version} to {version}")
        code = old_code + 1

    estimate = 30 if not args.no_release else (10 if args.clean or not state["steps"] else 5)
    finish = datetime.now(ZoneInfo("America/New_York")) + timedelta(seconds=estimate)
    log(f"Building Comfy Studio v{version} (build {code}), {'local only' if args.no_release else 'release'}; "
        f"estimated {estimate}s, finish around {finish.strftime('%-I:%M:%S %p %Z')}.")

    for p in (AAPT, BT / "zipalign", BT / "apksigner", D8, ANDROID, KS, PASS):
        if not p.exists():
            raise RuntimeError(f"Required file missing: {p}")
    if PASS.is_symlink() or KS.is_symlink():
        raise RuntimeError("Signing files must not be symlinks")
    os.chmod(PASS, 0o600)

    pool = ThreadPoolExecutor(max_workers=CORES)
    futures = []
    def submit(fn, *a):
        f = pool.submit(fn, *a)
        futures.append(f)
        return f

    try:
        # Start network checks before local edits; conflict checks compare managed
        # files, so capture the original checkout state independently below.
        preflight = None
        if not args.no_release:
            for path, p in managed_local().items():
                if p.is_file():
                    INITIAL_CONTENTS[path] = p.read_bytes()
            preflight = submit(release_preflight, version)
        with timed("version + input hashes"):
            apply_version(version, code, old_version)
            snapshot_built = {}
            if not args.no_release:
                # Record every input after the version update. Notebook outputs are
                # generated in parallel and are checked separately below.
                snapshot_built = {path: p.read_bytes() for path, p in managed_local().items() if p.is_file()}
                for gpu in GPUS:
                    name = f"ComfyStudio-{gpu}.ipynb"
                    snapshot_built.pop(name, None)
            src = ROOT / "src"
            manifest = ET.parse(src / "AndroidManifest.xml").getroot()
            package = manifest.attrib["package"]
            sdk = manifest.find("uses-sdk")
            min_api = int(sdk.attrib.get(NS + "minSdkVersion", "24")) if sdk is not None else 24

            tool_paths = [AAPT, BT / "zipalign", BT / "lib/apksigner.jar", D8JAR, ANDROID, P(shutil.which("javac")).resolve()]
            hash_pool = ThreadPoolExecutor(max_workers=CORES)
            hashes = list(hash_pool.map(fh, tool_paths))
            hash_pool.shutdown()
            tools = {str(p.name) + ":" + str(i): h for i, (p, h) in enumerate(zip(tool_paths, hashes))}
            java_version = run(["java", "-version"], check=False).stderr.decode().strip()
            base_tools = key({"script": fh(SCRIPT), "tools": tools, "java": java_version})

        def check_js():
            with timed("node --check") as tm:
                js = [p for p in files(ROOT / "src") if p.suffix in (".js", ".mjs", ".cjs")]
                def one(p):
                    run(["node", "--check", p])
                with ThreadPoolExecutor(max_workers=CORES) as ex:
                    list(ex.map(one, js))
                tm["status"] = f"done ({len(js)} files)"
        js_future = submit(check_js)

        def notebooks():
            output_dir = ROOT if NOTEBOOKS_AT_ROOT else ROOT / "notebooks"
            outputs = [output_dir / f"ComfyStudio-{g}.ipynb" for g in GPUS]
            k = key({"script": fh(ROOT / "notebooks_build.py"),
                     "source": fh(ROOT / "notebook_cell_v410.ipynb"),
                     "python": sys.version})
            with timed("notebooks") as tm:
                old = state["steps"].get("notebooks")
                actual = {p.name: fh(p) if p.is_file() else None for p in outputs}
                if old and old.get("key") == k and old.get("outputs") == actual and None not in actual.values():
                    tm["status"] = "cached"
                    return
                with lock:
                    state["steps"].pop("notebooks", None)
                if NOTEBOOKS_AT_ROOT:
                    # notebooks_build.py writes to notebooks/ relative to itself.
                    # Keep the repository's root-level notebook layout intact.
                    with tempfile.TemporaryDirectory(dir=CACHE) as td:
                        td = P(td)
                        shutil.copy2(ROOT / "notebooks_build.py", td / "notebooks_build.py")
                        shutil.copy2(ROOT / "notebook_cell_v410.ipynb", td / "notebook_cell_v410.ipynb")
                        run([sys.executable, td / "notebooks_build.py"], cwd=td)
                        for p in outputs:
                            atomic_bytes(p, (td / "notebooks" / p.name).read_bytes())
                else:
                    run([sys.executable, ROOT / "notebooks_build.py"])
                with lock:
                    state["steps"]["notebooks"] = {"key": k, "outputs": {p.name: fh(p) for p in outputs}}
                tm["status"] = "built"
        nb_future = submit(notebooks)

        def compile_resource(p):
            rel = p.relative_to(ROOT / "src/res").as_posix()
            name = "resource-" + sha(rel.encode())[:16]
            def fn(d):
                run([AAPT, "compile", "-o", d, p])
            return cached(name, {"tools": base_tools, "path": rel, "hash": fh(p)}, fn,
                          label="aapt2: " + p.name)

        res_files = [p for p in files(ROOT / "src/res") if not any(x.startswith(".") for x in p.relative_to(ROOT / "src/res").parts)]
        if not res_files:
            raise RuntimeError("No Android resources found")

        def compile_all_resources():
            with timed("aapt2 compile") as tm:
                dirs = []
                with ThreadPoolExecutor(max_workers=CORES) as ex:
                    dirs = list(ex.map(compile_resource, res_files))
                compiled = [p for d in dirs for p in files(d)]
                if len({p.name for p in compiled}) != len(compiled):
                    raise RuntimeError("Duplicate compiled resource names")
                return sorted(compiled, key=lambda p: p.name)

        resource_future = submit(compile_all_resources)

        # If resources and the previously generated R.java are unchanged, Java can
        # compile in parallel with resource linking (for example after a version bump).
        resources = resource_future.result()

        def link():
            def fn(d):
                gen = d / "gen"
                gen.mkdir()
                run([AAPT, "link", "-o", d / "base.apk", "-I", ANDROID,
                     "--manifest", ROOT / "src/AndroidManifest.xml", "--java", gen, *resources])
            return cached("aapt2 link", {
                "tools": base_tools,
                "manifest": fh(ROOT / "src/AndroidManifest.xml"),
                "resources": {p.name: fh(p) for p in resources}
            }, fn)
        link_future = submit(link)

        # Generate a stable standalone copy of generated Java for speculative compilation.
        resource_key = key({"tools": base_tools, "package": package,
                            "resources": {p.name: fh(p) for p in res_files}})
        gen_cache = ART / "generated"
        gen_state = state.get("generated")
        linked = None
        if gen_state and gen_state.get("key") == resource_key and gen_cache.is_dir() and tree(gen_cache) == gen_state.get("outputs"):
            generated_dir = gen_cache
        else:
            linked = link_future.result()
            generated_dir = linked / "gen"

        def compile_java():
            sources = [p for p in files(ROOT / "src/java") if p.suffix == ".java"]
            gens = [p for p in files(generated_dir) if p.suffix == ".java"]
            inputs = {
                "tools": base_tools,
                "sources": {p.relative_to(ROOT).as_posix(): fh(p) for p in sources},
                "generated": {p.relative_to(generated_dir).as_posix(): fh(p) for p in gens},
            }
            def fn(d):
                argfile = CACHE / "javac-sources.txt"
                def quote(p):
                    return '"' + str(p).replace("\\", "\\\\").replace('"', '\\"') + '"'
                argfile.write_text("\n".join(quote(p) for p in sources + gens) + "\n")
                try:
                    run(["javac", f"-J-XX:ActiveProcessorCount={CORES}",
                         "-J-XX:+UseParallelGC", f"-J-XX:ParallelGCThreads={CORES}",
                         "-proc:none", "-encoding", "UTF-8", "-source", "8", "-target", "8",
                         "-Xlint:-options", "-cp", ANDROID, "-d", d, "@" + str(argfile)])
                finally:
                    argfile.unlink(missing_ok=True)
            return cached("javac", inputs, fn)

        # Dex depends only on compiled classes, so run it while linking continues.
        def dex_pipeline():
            classes = compile_java()
            class_map = tree(classes)
            nonclass = [n for n in class_map if not n.endswith(".class")]
            if nonclass:
                raise RuntimeError("Unexpected javac output files: " + ", ".join(nonclass))

            dex_dir = ART / "dex-final"
            dex_key_inputs = {"tools": base_tools, "classes": class_map, "min_api": min_api}
            def dex_fn(d):
                toolchain = key({"tools": base_tools, "min_api": min_api, "mode": "release-file-per-class-file"})
                per = ART / "dex-per-class"
                per.mkdir(exist_ok=True)
                old = state.get("dex", {})
                changed = []
                active = {}
                for name, h in class_map.items():
                    entry = old.get(name)
                    dex = per / (name[:-6] + ".dex")
                    k = key({"tool": toolchain, "class": h, "name": name})
                    if not entry or entry.get("key") != k or not dex.is_file() or fh(dex) != entry.get("hash"):
                        changed.append(name)
                    active[name] = k

                with tempfile.TemporaryDirectory(dir=CACHE) as td:
                    td = P(td)
                    alljar = td / "all.jar"
                    write_zip(alljar, [(n, (classes / n).read_bytes(), zipfile.ZIP_STORED) for n in sorted(class_map)])
                    fallback = False
                    new_entries = {n: old[n] for n in class_map if n not in changed and n in old}
                    if changed:
                        out = td / "out"
                        out.mkdir()
                        changed_jar = td / "changed.jar"
                        write_zip(changed_jar, [(n, (classes / n).read_bytes(), zipfile.ZIP_STORED) for n in changed])
                        globals_zip = td / "globals.zip"
                        run([D8, "--release", "--intermediate", "--file-per-class-file",
                             "--thread-count", str(CORES), "--min-api", str(min_api),
                             "--lib", ANDROID, "--classpath", alljar,
                             "--globals-output", globals_zip, "--output", out, changed_jar])
                        expected = {n[:-6] + ".dex" for n in changed}
                        produced = {p.relative_to(out).as_posix() for p in files(out)}
                        global_items = []
                        if globals_zip.exists():
                            with zipfile.ZipFile(globals_zip) as z:
                                global_items = z.namelist()
                        if produced != expected or global_items:
                            fallback = True
                        else:
                            for n in changed:
                                rel = n[:-6] + ".dex"
                                dest = per / rel
                                dest.parent.mkdir(parents=True, exist_ok=True)
                                shutil.copy2(out / rel, dest)
                                new_entries[n] = {"key": active[n], "hash": fh(dest)}
                    if fallback:
                        log("D8 generated shared synthetic classes; using a full release dex build.")
                        run([D8, "--release", "--thread-count", str(CORES), "--min-api", str(min_api),
                             "--lib", ANDROID, "--output", d, alljar])
                        with lock:
                            state["dex"] = {}
                        return f"full fallback, {len(class_map)} classes"

                    keep = {n[:-6] + ".dex" for n in class_map}
                    for p in files(per):
                        if p.relative_to(per).as_posix() not in keep:
                            p.unlink()
                    with lock:
                        state["dex"] = new_entries
                    merge_list = td / "merge.txt"
                    merge_list.write_text("\n".join(str(per / n) for n in sorted(keep)) + "\n")
                    run([D8, "--release", "--thread-count", str(CORES), "--min-api", str(min_api),
                         "--lib", ANDROID, "--output", d, "@" + str(merge_list)])
                    return f"{len(changed)} changed, {len(class_map)-len(changed)} cached classes"

            return cached("d8", dex_key_inputs, dex_fn, directory=dex_dir, label="d8 release")

        dex_future = submit(dex_pipeline)
        linked = link_future.result()
        linked_gen = tree(linked / "gen")
        if tree(generated_dir) != linked_gen:
            # Generated resources changed unexpectedly. Do not package mismatched code.
            dex_future.result()
            state.pop("generated", None)
            raise RuntimeError("Generated Android resources changed; rerun the build.")
        if generated_dir != gen_cache or tree(gen_cache) != linked_gen:
            fresh(gen_cache)
            shutil.copytree(linked / "gen", gen_cache, dirs_exist_ok=True)
        state["generated"] = {"key": resource_key, "outputs": linked_gen}

        dex = dex_future.result()

        assets = [p for p in files(ROOT / "src/assets")]
        def package_fn(d):
            entries = []
            with zipfile.ZipFile(linked / "base.apk") as z:
                for info in z.infolist():
                    entries.append((info.filename, z.read(info.filename), info.compress_type))
            for p in assets:
                name = "assets/" + p.relative_to(ROOT / "src/assets").as_posix()
                mode = zipfile.ZIP_STORED if p.suffix == ".so" else zipfile.ZIP_DEFLATED
                entries.append((name, p.read_bytes(), mode))
            dexfiles = sorted(dex.glob("classes*.dex"), key=lambda p: (len(p.name), p.name))
            if not dexfiles:
                raise RuntimeError("No dex files produced")
            for p in dexfiles:
                entries.append((p.name, p.read_bytes(), zipfile.ZIP_DEFLATED))
            names = [e[0] for e in entries]
            if len(names) != len(set(names)):
                raise RuntimeError("Duplicate entries in APK")
            write_zip(d / "unsigned.apk", entries)

        packaged = cached("package", {
            "tools": base_tools, "base": fh(linked / "base.apk"),
            "assets": tree(ROOT / "src/assets"), "dex": tree(dex)
        }, package_fn)

        def align_fn(d):
            run([BT / "zipalign", "-f", "4", packaged / "unsigned.apk", d / "aligned.apk"])
        aligned = cached("zipalign", {"tools": base_tools, "apk": fh(packaged / "unsigned.apk")}, align_fn)

        def sign_fn(d):
            out = d / f"ComfyStudio-v{version}.apk"
            run([BT / "apksigner", "sign", "--ks", KS, "--ks-key-alias", "comfystudio",
                 "--ks-pass", f"file:{PASS}",
                 "--v4-signing-enabled", "false", "--out", out, aligned / "aligned.apk"])
        signed = cached("apksigner sign", {
            "tools": base_tools, "apk": fh(aligned / "aligned.apk"),
            "keystore": fh(KS), "version": version
        }, sign_fn)
        apk = signed / f"ComfyStudio-v{version}.apk"

        def verify_sig():
            with timed("verify signature"):
                out = run([BT / "apksigner", "verify", "--verbose", "--print-certs", apk])
                certs = re.findall(r"Signer #\d+ certificate SHA-256 digest:\s*([0-9a-fA-F]+)", out)
                if [c.lower() for c in certs] != [CERT]:
                    raise RuntimeError("APK signing certificate does not match the expected Comfy Studio certificate")

        def verify_badge():
            with timed("verify badging"):
                out = run([AAPT, "dump", "badging", apk])
                first = out.splitlines()[0] if out else ""
                m = re.search(r"package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'", first)
                if not m or m.groups() != (package, str(code), version):
                    raise RuntimeError(f"APK badging mismatch: {first}")
                if f"sdkVersion:'{min_api}'" not in out and f"minSdkVersion:'{min_api}'" not in out:
                    raise RuntimeError("APK minimum SDK mismatch")
                run([BT / "zipalign", "-c", "4", apk])
                with zipfile.ZipFile(apk) as z:
                    bad = z.testzip()
                    if bad:
                        raise RuntimeError(f"Corrupt APK entry: {bad}")
                    expected_assets = {"assets/" + p.relative_to(ROOT / "src/assets").as_posix(): p for p in assets}
                    actual_assets = {n for n in z.namelist() if n.startswith("assets/") and not n.endswith("/")}
                    if actual_assets != set(expected_assets):
                        raise RuntimeError("APK asset list mismatch")
                    for n, p in expected_assets.items():
                        if z.read(n) != p.read_bytes():
                            raise RuntimeError(f"APK asset mismatch: {n}")

        v1 = submit(verify_sig)
        v2 = submit(verify_badge)
        v1.result()
        v2.result()
        js_future.result()
        nb_future.result()
        save_state()

        if not args.no_release:
            repo, remote_code = preflight.result()
            expected = dict(snapshot_built)
            now = {path: p.read_bytes() for path, p in managed_local().items() if p.is_file()}
            for gpu in GPUS:
                name = f"ComfyStudio-{gpu}.ipynb"
                expected.pop(name, None)
                # Verify notebook outputs match the cache recorded by notebooks().
                recorded = state["steps"].get("notebooks", {}).get("outputs", {}).get(name)
                if name not in now or sha(now[name]) != recorded:
                    raise RuntimeError(f"Notebook changed during the build: {name}")
                expected[name] = now[name]
            if now != expected:
                changed = sorted(k for k in set(now) | set(expected) if now.get(k) != expected.get(k))
                raise RuntimeError("Source files changed during the build; nothing was published:\n" + "\n".join(changed))
            # Ensure no source edits occurred while this build was running.
            with zipfile.ZipFile(apk) as z:
                for p in files(ROOT / "src/assets"):
                    n = "assets/" + p.relative_to(ROOT / "src/assets").as_posix()
                    if n not in z.namelist() or z.read(n) != p.read_bytes():
                        raise RuntimeError("Assets changed during build")
            publish(repo, apk, version, code, remote_code)

        log(f"APK: {apk}")
        log(f"Certificate SHA-256: {CERT}")
    finally:
        pool.shutdown(wait=True)

def interrupted(signum, frame):
    raise KeyboardInterrupt(f"Interrupted by signal {signum}")

signal.signal(signal.SIGTERM, interrupted)
status = 0
try:
    main()
except BaseException as e:
    status = 1
    log(f"ERROR: {e}")
    try:
        save_state()
    except Exception:
        pass
    if not published_commit:
        restore_versions()
finally:
    log(f"Total: {time.monotonic() - START:.3f}s" + (" (failed)" if status else ""))
sys.exit(status)
PY_BUILD
