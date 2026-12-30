/* Comfy Studio — Mobile Android Remote for ComfyUI on Colab */
(function () {
  "use strict";

  const COLAB_NOTEBOOKS = {
    G4: "https://colab.research.google.com/github/mgrxyal/comfy-studio/blob/main/ComfyStudio-G4.ipynb",
    A100: "https://colab.research.google.com/github/mgrxyal/comfy-studio/blob/main/ComfyStudio-A100.ipynb",
    L4: "https://colab.research.google.com/github/mgrxyal/comfy-studio/blob/main/ComfyStudio-L4.ipynb"
  };
  function selectedRuntime() {
    const sel = document.getElementById("runtimeSelect");
    const v = sel && sel.value ? sel.value : "G4";
    return COLAB_NOTEBOOKS[v] ? v : "G4";
  }
  function updateRoutingLabel() {
    const rt = selectedRuntime();
    const el = document.getElementById("routingLabel");
    if (el) el.textContent = "Routing: " + rt;
  }
  const COLAB_NOTEBOOK_URL = COLAB_NOTEBOOKS.G4;

  const COLAB_SETUP_CELL = "try:\n    from google.colab import drive; drive.mount('/content/drive')\n    import os as _cs_mount_os\n    if not _cs_mount_os.path.isdir('/content/drive/MyDrive'):\n        raise RuntimeError('Drive directory is not available')\n    cs_drive_enabled = True\nexcept Exception as _cs_mount_err:\n    cs_drive_enabled = False\n    import textwrap as _cs_tw; print(\"Google Drive is NOT mounted. Error:\\n\" + _cs_tw.fill(\" \".join(str(_cs_mount_err).split()), 45) + \"\\nContinuing with local model downloads.\", flush=True)\n\nimport threading as _cs_initial_threading\nfor _cs_old_drive in globals().get(\"_cs_drive_workers\", []):\n    _cs_old_drive[\"stop\"].set()\nfor _cs_old_drive in globals().get(\"_cs_drive_workers\", []):\n    _cs_old_drive[\"thread\"].join(timeout=5)\n_cs_drive_previous = [w for w in globals().get(\"_cs_drive_workers\", []) if w[\"thread\"].is_alive()]\n_cs_drive_workers = list(_cs_drive_previous)\n\n# Comfy Studio v4.2 — One Cell, Just Tap Play! (live setup countdown + early Auto-Connect)\n!nvidia-smi --query-gpu=name,memory.total --format=csv,noheader\n\n# ===== Comfy Studio v4.2 status + reverse proxy (pure Python stdlib) =====\nimport socket, threading, select, json, time\nfrom urllib.parse import urlsplit\n\nCS_PROXY_PORT = 8189\nCS_BACKEND = (\"127.0.0.1\", 8188)\n_cs_lock = threading.Lock()\ncs_status = {\"ready\": False, \"stage\": \"Starting\", \"percent\": 0.0, \"elapsed_s\": 0, \"eta_s\": None, \"message\": \"\"}\n\ndef cs_set(**kw):\n    with _cs_lock:\n        cs_status.update(kw)\n\ndef cs_get():\n    with _cs_lock:\n        return dict(cs_status)\n\n_CS_CORS = (b\"Access-Control-Allow-Origin: *\\r\\n\"\n            b\"Access-Control-Allow-Methods: GET, POST, PUT, DELETE, PATCH, OPTIONS, HEAD\\r\\n\"\n            b\"Access-Control-Allow-Headers: *\\r\\n\"\n            b\"Access-Control-Allow-Private-Network: true\\r\\n\")\n\nclass _CSClosed(Exception):\n    pass\n\nclass _CSReader:\n    def __init__(self, sock, buf=b\"\"):\n        self.sock = sock\n        self.buf = buf\n\n    def fill(self):\n        chunk = self.sock.recv(262144)\n        if not chunk:\n            raise _CSClosed()\n        self.buf += chunk\n\n    def read_head(self):\n        while b\"\\r\\n\\r\\n\" not in self.buf:\n            if len(self.buf) > 1024 * 1024:\n                raise _CSClosed()\n            self.fill()\n        i = self.buf.index(b\"\\r\\n\\r\\n\") + 4\n        head, self.buf = self.buf[:i], self.buf[i:]\n        return head\n\n    def read_line(self):\n        while b\"\\r\\n\" not in self.buf:\n            self.fill()\n        line, self.buf = self.buf.split(b\"\\r\\n\", 1)\n        return line\n\n    def read_exact(self, n):\n        while len(self.buf) < n:\n            self.fill()\n        data, self.buf = self.buf[:n], self.buf[n:]\n        return data\n\n    def read_some(self):\n        if self.buf:\n            data, self.buf = self.buf, b\"\"\n            return data\n        chunk = self.sock.recv(262144)\n        if not chunk:\n            raise _CSClosed()\n        return chunk\n\ndef _cs_headers(head):\n    lines = head.split(b\"\\r\\n\")\n    headers = []\n    for ln in lines[1:]:\n        if b\":\" in ln:\n            k, v = ln.split(b\":\", 1)\n            headers.append((k.strip().lower().decode(\"latin-1\"), v.strip().decode(\"latin-1\")))\n    return lines[0], headers\n\ndef _cs_hget(headers, name):\n    vals = [v for k, v in headers if k == name]\n    return \", \".join(vals) if vals else None\n\ndef _cs_reply(conn, code, reason, body):\n    data = body if isinstance(body, bytes) else body.encode(\"utf-8\")\n    head = (b\"HTTP/1.1 \" + str(code).encode() + b\" \" + reason + b\"\\r\\n\"\n            b\"Content-Type: application/json\\r\\n\"\n            b\"Content-Length: \" + str(len(data)).encode() + b\"\\r\\n\"\n            b\"Cache-Control: no-store\\r\\n\" + _CS_CORS +\n            b\"Connection: close\\r\\n\\r\\n\")\n    try:\n        conn.sendall(head + data)\n    except OSError:\n        pass\n\ndef _cs_pump_chunked(reader, out):\n    # copies a chunked body verbatim (including trailers) from reader to out socket\n    while True:\n        line = reader.read_line()\n        size = int(line.split(b\";\")[0].strip() or b\"0\", 16)\n        if size == 0:\n            block = line + b\"\\r\\n\"\n            while True:\n                t = reader.read_line()\n                block += t + b\"\\r\\n\"\n                if t == b\"\":\n                    break\n            out.sendall(block)\n            return\n        data = reader.read_exact(size + 2)\n        out.sendall(line + b\"\\r\\n\" + data)\n\ndef _cs_pump_length(reader, out, n):\n    while n > 0:\n        data = reader.read_some()\n        if len(data) > n:\n            # should not happen for requests; keep remainder\n            reader.buf = data[n:] + reader.buf\n            data = data[:n]\n        out.sendall(data)\n        n -= len(data)\n\ndef _cs_relay(a, b):\n    socks = [a, b]\n    try:\n        while True:\n            r, _, x = select.select(socks, [], socks, 3600)\n            if x or not r:\n                break\n            for s in r:\n                try:\n                    data = s.recv(262144)\n                except OSError:\n                    return\n                if not data:\n                    return\n                other = b if s is a else a\n                try:\n                    other.sendall(data)\n                except OSError:\n                    return\n    finally:\n        for s in (a, b):\n            try:\n                s.shutdown(socket.SHUT_RDWR)\n            except OSError:\n                pass\n\ndef _cs_forward_response(backend_reader, conn, method):\n    # returns True if the client connection may be reused\n    while True:\n        head = backend_reader.read_head()\n        _, rh = _cs_headers(head)\n        try:\n            code = int(head.split(b\" \", 2)[1])\n        except (IndexError, ValueError):\n            return False\n        conn.sendall(head)\n        if 100 <= code < 200 and code != 101:\n            continue\n        if code == 101:\n            if backend_reader.buf:\n                conn.sendall(backend_reader.buf)\n                backend_reader.buf = b\"\"\n            _cs_relay(conn, backend_reader.sock)\n            return False\n        if method == \"HEAD\" or code in (204, 304):\n            mode = \"none\"\n        elif \"chunked\" in (_cs_hget(rh, \"transfer-encoding\") or \"\").lower():\n            mode = \"chunked\"\n        elif _cs_hget(rh, \"content-length\") is not None:\n            mode = \"length\"\n        else:\n            mode = \"eof\"\n        if mode == \"length\":\n            _cs_pump_length(backend_reader, conn, int(_cs_hget(rh, \"content-length\")))\n        elif mode == \"chunked\":\n            _cs_pump_chunked(backend_reader, conn)\n        elif mode == \"eof\":\n            try:\n                while True:\n                    conn.sendall(backend_reader.read_some())\n            except _CSClosed:\n                pass\n            return False\n        if \"close\" in (_cs_hget(rh, \"connection\") or \"\").lower():\n            return False\n        return True\n\ndef _cs_handle(conn):\n    conn.settimeout(3600)\n    reader = _CSReader(conn)\n    try:\n        while True:\n            try:\n                head = reader.read_head()\n            except _CSClosed:\n                return\n            reqline, headers = _cs_headers(head)\n            parts = reqline.decode(\"latin-1\").split(\" \")\n            method = parts[0].upper() if parts else \"\"\n            target = parts[1] if len(parts) > 1 else \"/\"\n            version = parts[2] if len(parts) > 2 else \"HTTP/1.1\"\n            path = urlsplit(target).path\n            upgrade = (_cs_hget(headers, \"upgrade\") or \"\").lower() == \"websocket\"\n            conn_hdr = (_cs_hget(headers, \"connection\") or \"\").lower()\n            close_after = \"close\" in conn_hdr or (version == \"HTTP/1.0\" and \"keep-alive\" not in conn_hdr)\n            ready = cs_get()[\"ready\"]\n\n            if path == \"/cs_status\" and method in (\"GET\", \"HEAD\", \"OPTIONS\"):\n                # drain nothing: GET has no body\n                st = cs_get()\n                _cs_reply(conn, 200, b\"OK\", b\"\" if method == \"HEAD\" else json.dumps(st))\n                return\n            if not ready:\n                if method == \"OPTIONS\":\n                    _cs_reply(conn, 204, b\"No Content\", b\"\")\n                else:\n                    st = cs_get()\n                    st[\"error\"] = \"ComfyUI is still setting up\"\n                    _cs_reply(conn, 503, b\"Service Unavailable\", json.dumps(st))\n                return\n            try:\n                backend = socket.create_connection(CS_BACKEND, timeout=30)\n            except OSError:\n                _cs_reply(conn, 502, b\"Bad Gateway\", json.dumps({\"error\": \"ComfyUI backend unreachable\"}))\n                return\n            backend.settimeout(3600)\n            try:\n                backend.sendall(head)\n                te = (_cs_hget(headers, \"transfer-encoding\") or \"\").lower()\n                cl = _cs_hget(headers, \"content-length\")\n                if \"chunked\" in te:\n                    _cs_pump_chunked(reader, backend)\n                elif cl is not None and int(cl) > 0:\n                    _cs_pump_length(reader, backend, int(cl))\n                if upgrade:\n                    if reader.buf:\n                        backend.sendall(reader.buf)\n                        reader.buf = b\"\"\n                    # relay both directions; backend response (101) flows through the relay\n                    _cs_relay(conn, backend)\n                    return\n                keep = _cs_forward_response(_CSReader(backend), conn, method)\n            finally:\n                try:\n                    backend.close()\n                except OSError:\n                    pass\n            if not keep or close_after:\n                return\n    except Exception:\n        return\n    finally:\n        try:\n            conn.close()\n        except OSError:\n            pass\n\ndef _cs_serve(srv):\n    while True:\n        try:\n            conn, _ = srv.accept()\n        except OSError:\n            return\n        threading.Thread(target=_cs_handle, args=(conn,), daemon=True).start()\n\ndef cs_start_proxy():\n    old = globals().get(\"cs_proxy_srv\")\n    if old is not None:\n        try:\n            old.close()\n        except OSError:\n            pass\n        time.sleep(0.5)\n    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)\n    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)\n    srv.bind((\"127.0.0.1\", CS_PROXY_PORT))\n    srv.listen(128)\n    threading.Thread(target=_cs_serve, args=(srv,), daemon=True).start()\n    return srv\n\n\nimport os, sys, time, json, secrets, subprocess, collections, threading, urllib.request, html as _html\nfrom urllib.parse import quote\nfrom concurrent.futures import ThreadPoolExecutor, as_completed\n\ncs_t0 = time.monotonic()\ncs_set(ready=False, stage=\"Starting\", percent=0.0, elapsed_s=0, eta_s=None, message=\"Starting setup\")\ncs_proxy_srv = cs_start_proxy()\n\n# Persistent secret relay topic for this runtime so the app auto-follows renewed tunnel URLs\ncs_relay_topic = globals().get(\"cs_relay_topic\")\nif not cs_relay_topic:\n    cs_relay_topic = \"cs-\" + secrets.token_hex(16)\n\n# ---------- progress tracking ----------\nCS_MODELS = [\n    (\"Wan 2.2 Video 5B\", \"https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors\", \"/content/ComfyUI/models/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors\"),\n    (\"Wan 2.2 text encoder (umt5)\", \"https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors\", \"/content/ComfyUI/models/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors\"),\n    (\"Wan 2.2 VAE\", \"https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/vae/wan2.2_vae.safetensors\", \"/content/ComfyUI/models/vae/wan2.2_vae.safetensors\"),\n    (\"Z-Image Turbo\", \"https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/diffusion_models/z_image_turbo_bf16.safetensors\", \"/content/ComfyUI/models/diffusion_models/z_image_turbo_bf16.safetensors\"),\n    (\"Qwen 3 4B text encoder\", \"https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors\", \"/content/ComfyUI/models/text_encoders/qwen_3_4b.safetensors\"),\n    (\"Z-Image VAE\", \"https://huggingface.co/cocktailpeanut/xulf-dev/resolve/main/ae.safetensors\", \"/content/ComfyUI/models/vae/ae.safetensors\"),\n    (\"Wan 2.2 Animate 14B (FP8)\", \"https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled/resolve/main/Wan22Animate/Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors\", \"/content/ComfyUI/models/diffusion_models/Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors\"),\n    (\"LightX2V 14B Fast LoRA\", \"https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Lightx2v/lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors\", \"/content/ComfyUI/models/loras/lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors\"),\n    (\"CLIP Vision H\", \"https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/clip_vision/clip_vision_h.safetensors\", \"/content/ComfyUI/models/clip_vision/clip_vision_h.safetensors\"),\n    (\"Wan 2.1 VAE\", \"https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/vae/wan_2.1_vae.safetensors\", \"/content/ComfyUI/models/vae/wan_2.1_vae.safetensors\"),\n    (\"DWPose Detector (YOLOX-L)\", \"https://huggingface.co/hr16/yolox-onnx/resolve/main/yolox_l.torchscript.pt\", \"/content/ComfyUI/custom_nodes/comfyui_controlnet_aux/ckpts/hr16/yolox-onnx/yolox_l.torchscript.pt\"),\n    (\"DWPose Estimator\", \"https://huggingface.co/hr16/DWPose-TorchScript-BatchSize5/resolve/main/dw-ll_ucoco_384_bs5.torchscript.pt\", \"/content/ComfyUI/custom_nodes/comfyui_controlnet_aux/ckpts/hr16/DWPose-TorchScript-BatchSize5/dw-ll_ucoco_384_bs5.torchscript.pt\"),\n]\n# fixed time estimates (seconds) for non-download stages\nCS_EST = {\"pinggy\": 20, \"clone\": 90, \"ytdlp\": 15, \"helper\": 2, \"startup\": 60}\n_cs_prog = {\n    \"stage\": \"Starting\", \"message\": \"\", \"fixed_left\": float(CS_EST[\"pinggy\"] + CS_EST[\"clone\"] + CS_EST[\"ytdlp\"] + CS_EST[\"helper\"] + CS_EST[\"startup\"]),\n    \"fixed_stage_end\": None, \"dl_index\": None, \"dl_done_bytes\": 0,\n    \"dl_total\": [9984379936, 6731335872, 253806246, 12309866400, 8044982048, 335304388, 18401760586, 738005744, 1264219396, 253815318, 217697649, 135059124],\n    \"dl_base\": [0] * len(CS_MODELS), \"dl_finished\": [False] * len(CS_MODELS), \"speed\": None, \"samples\": [],\n    \"ready\": False, \"failed\": None, \"stop\": False,\n}\n_cs_prog_lock = threading.Lock()\n\ndef _cs_fmt(sec):\n    if sec is None:\n        return \"--:--\"\n    sec = max(0, int(round(sec)))\n    if sec >= 3600:\n        return \"%d:%02d:%02d\" % (sec // 3600, (sec % 3600) // 60, sec % 60)\n    return \"%02d:%02d\" % (sec // 60, sec % 60)\n\ndef _cs_size(path):\n    try:\n        return os.path.getsize(path)\n    except OSError:\n        return 0\n\ndef cs_compute():\n    now = time.monotonic()\n    with _cs_prog_lock:\n        p = dict(_cs_prog)\n        totals = list(p[\"dl_total\"])\n        finished = list(p[\"dl_finished\"])\n    elapsed = now - cs_t0\n    if p[\"ready\"]:\n        return {\"ready\": True, \"stage\": \"Ready\", \"percent\": 100.0, \"elapsed_s\": int(elapsed), \"eta_s\": 0, \"message\": \"✅ READY\"}\n    remaining_bytes = 0.0\n    done_bytes = 0.0\n    total_bytes = 0.0\n    unknown = False\n    for i, (name, url, dest) in enumerate(CS_MODELS):\n        tot = totals[i]\n        if finished[i]:\n            size = tot if tot else _cs_size(dest)\n            done_bytes += size\n            total_bytes += size\n            continue\n        drive_have = globals().get(\"_cs_drive_loading\", {}).get(i)\n        have = _cs_size(dest) if drive_have is None else drive_have\n        if tot:\n            have = min(have, tot)\n            total_bytes += tot\n            done_bytes += have\n            remaining_bytes += tot - have\n        else:\n            unknown = True\n            done_bytes += have\n    speed = p[\"speed\"]\n    dl_fraction = (done_bytes / total_bytes) if total_bytes > 0 else 0.0\n    fixed_total = float(sum(CS_EST.values()))\n    fixed_done = max(0.0, fixed_total - p[\"fixed_left\"])\n    pct = min(99.5, (fixed_done / fixed_total) * 20.0 + dl_fraction * 80.0)\n    if p[\"dl_index\"] is not None:\n        with _cs_prog_lock:\n            _cs_prog[\"samples\"].append((now, done_bytes))\n            _cs_prog[\"samples\"] = [(t, b) for t, b in _cs_prog[\"samples\"] if now - t <= 20.0]\n            if len(_cs_prog[\"samples\"]) >= 2:\n                dt = _cs_prog[\"samples\"][-1][0] - _cs_prog[\"samples\"][0][0]\n                db = _cs_prog[\"samples\"][-1][1] - _cs_prog[\"samples\"][0][1]\n                if dt >= 1.5 and db > 0:\n                    inst = db / dt\n                    speed = inst if speed is None else (0.35 * inst + 0.65 * speed)\n                    _cs_prog[\"speed\"] = speed\n    eta = None\n    if not unknown:\n        if remaining_bytes <= 0:\n            eta = max(0.0, p[\"fixed_left\"])\n        elif speed and speed > 1024:\n            eta = p[\"fixed_left\"] + (remaining_bytes / speed)\n        else:\n            eta = p[\"fixed_left\"] + (remaining_bytes / (180.0 * 1024 * 1024))\n    if p.get(\"drive_message\"):\n        de = p.get(\"drive_eta\")\n        if de is not None:\n            eta = p[\"fixed_left\"] + de\n    return {\n        \"ready\": False,\n        \"stage\": p[\"stage\"],\n        \"percent\": round(pct, 1),\n        \"elapsed_s\": int(elapsed),\n        \"eta_s\": None if eta is None else int(round(eta)),\n        \"message\": p.get(\"drive_message\") or p[\"message\"],\n    }\n\ndef cs_stage(stage, message=\"\", fixed_left=None):\n    with _cs_prog_lock:\n        _cs_prog[\"stage\"] = stage\n        _cs_prog[\"message\"] = message\n        if fixed_left is not None:\n            _cs_prog[\"fixed_left\"] = float(fixed_left)\n    cs_tick(force=True)\n\ntry:\n    from IPython.display import display, HTML\nexcept Exception:\n    display = HTML = None\n\n_cs_display = {\"handle\": None}\n\ndef cs_render(st):\n    pct = max(0.0, min(100.0, float(st.get(\"percent\") or 0.0)))\n    failed = _cs_prog.get(\"failed\")\n    if failed:\n        color = \"#ef4444\"\n        title = \"Setup failed\"\n        sub = _html.escape(str(failed))\n        eta_str = \"--:--\"\n    elif st.get(\"ready\"):\n        color = \"#10b981\"\n        title = \"✅ READY — Comfy Studio is live\"\n        sub = \"Open Comfy Studio on your phone or tap the button above.\"\n        eta_str = \"00:00\"\n    else:\n        color = \"#6366f1\"\n        title = _html.escape(str(st.get(\"stage\") or \"Setting up\"))\n        sub = _html.escape(str(st.get(\"message\") or \"\"))\n        eta_str = _cs_fmt(st.get(\"eta_s\"))\n    return (\n        '<div style=\"font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;padding:14px 16px;'\n        'border-radius:12px;border:1px solid #334155;max-width:520px;margin:8px 0;\">'\n        '<div style=\"display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;\">'\n        '<strong style=\"font-size:14px;\">' + title + '</strong>'\n        '<span style=\"font-size:12px;color:#94a3b8;\">ETA ' + eta_str + ' · ' + (\"%.0f%%\" % pct) + '</span>'\n        '</div>'\n        '<div style=\"background:#1e293b;height:10px;border-radius:999px;overflow:hidden;margin-bottom:6px;\">'\n        '<div style=\"background:' + color + ';height:100%;width:' + (\"%.1f%%\" % pct) + ';transition:width 0.4s;\"></div>'\n        '</div>'\n        '<div style=\"font-size:12px;color:#94a3b8;\">' + sub + ' · Elapsed ' + _cs_fmt(st.get(\"elapsed_s\")) + '</div>'\n        '</div>'\n    )\n\ndef cs_tick(force=False):\n    st = cs_compute()\n    cs_set(**st)\n    if display is not None and HTML is not None:\n        try:\n            if _cs_display[\"handle\"] is None:\n                _cs_display[\"handle\"] = display(HTML(cs_render(st)), display_id=True)\n            else:\n                _cs_display[\"handle\"].update(HTML(cs_render(st)))\n        except Exception:\n            pass\n\ndef _cs_ticker():\n    while not _cs_prog[\"stop\"]:\n        try:\n            cs_tick()\n        except Exception:\n            pass\n        time.sleep(1.0)\n\nthreading.Thread(target=_cs_ticker, daemon=True).start()\ncs_tick(force=True)\n\ndef cs_run(cmd, log_path):\n    with open(log_path, \"ab\") as lf:\n        return subprocess.call(cmd, shell=True, stdout=lf, stderr=subprocess.STDOUT)\n\ndef cs_fail(msg):\n    with _cs_prog_lock:\n        _cs_prog[\"failed\"] = msg\n    cs_tick(force=True)\n    raise RuntimeError(msg)\n\n# ---------- Pinggy tunnel + ntfy.sh auto-relay ----------\ncs_stage(\"Installing Pinggy\", \"Installing the Pinggy tunnel\", CS_EST[\"clone\"] + CS_EST[\"ytdlp\"] + CS_EST[\"helper\"] + CS_EST[\"startup\"] + CS_EST[\"pinggy\"])\ntry:\n    import pinggy\nexcept ImportError:\n    if cs_run(\"pip install -q pinggy\", \"/content/cs_setup.log\") != 0:\n        cs_fail(\"pip install pinggy failed. See /content/cs_setup.log\")\n    import pinggy\n\ndef cs_probe_status(url):\n    try:\n        req = urllib.request.Request(url, headers={\"User-Agent\": \"ComfyStudio/4.2.0\"})\n        with urllib.request.urlopen(req, timeout=8) as resp:\n            if resp.status == 200:\n                data = json.loads(resp.read().decode(\"utf-8\"))\n                return isinstance(data, dict) and \"ready\" in data\n    except Exception:\n        pass\n    return False\n\ndef cs_publish_relay(url):\n    try:\n        req = urllib.request.Request(\n            \"https://ntfy.sh/\" + cs_relay_topic,\n            data=url.encode(\"utf-8\"),\n            method=\"POST\",\n            headers={\"User-Agent\": \"ComfyStudio/4.2.0\", \"Cache\": \"yes\"},\n        )\n        with urllib.request.urlopen(req, timeout=10) as resp:\n            return resp.status == 200\n    except Exception as e:\n        print(\"Relay publish warning:\", e, flush=True)\n        return False\n\ndef cs_show_connect_button(url, label=\"Open Comfy Studio (Auto-Connect)\"):\n    print(\"OPEN THIS LINK:\", url, flush=True)\n    deep_link = \"comfystudio://connect?url=\" + quote(url, safe=\"\") + \"&relay=\" + quote(cs_relay_topic, safe=\"\")\n    if display is not None and HTML is not None:\n        display(HTML(\n            '<div style=\"margin:12px 0;\"><a href=\"' + deep_link + '\" style=\"display:inline-block;padding:16px 24px;'\n            'background:#10b981;color:#fff;font-weight:700;font-size:16px;border-radius:12px;text-decoration:none;'\n            'font-family:system-ui,sans-serif;\">🚀 ' + _html.escape(label) + '</a></div>'\n        ))\n\ndef cs_open_tunnel(old_tunnel=None):\n    new_t = pinggy.start_tunnel(forwardto=\"localhost:8189\")\n    urls = new_t.urls if isinstance(new_t.urls, (list, tuple)) else [new_t.urls]\n    new_url = next((str(u) for u in urls if str(u).startswith(\"https://\")), None)\n    if not new_url:\n        try:\n            new_t.stop()\n        except Exception:\n            pass\n        raise RuntimeError(\"Pinggy did not return a public HTTPS URL: \" + str(urls))\n    new_url = new_url.rstrip(\"/\")\n    for attempt in range(1, 11):\n        if cs_probe_status(new_url + \"/cs_status\"):\n            break\n        if attempt < 10:\n            time.sleep(3)\n    else:\n        try:\n            new_t.stop()\n        except Exception:\n            pass\n        raise RuntimeError(\"Public Pinggy tunnel did not answer /cs_status: \" + new_url)\n    cs_publish_relay(new_url)\n    # Only close old tunnel AFTER the new one is live and published (zero-gap renewal)\n    if old_tunnel is not None:\n        try:\n            old_tunnel.stop()\n        except Exception:\n            pass\n    return new_t, new_url, time.monotonic()\n\ncs_stage(\"Opening tunnel\", \"Starting the Pinggy tunnel\", CS_EST[\"clone\"] + CS_EST[\"ytdlp\"] + CS_EST[\"helper\"] + CS_EST[\"startup\"])\n# Clean up any orphaned old tunnel from a previous run\nold_t = globals().get(\"tunnel\")\ntry:\n    tunnel, https_url, cs_tunnel_started = cs_open_tunnel(old_tunnel=old_t)\nexcept Exception as e:\n    cs_fail(str(e))\nprint(\"Public tunnel is ready (auto-renews every 55m via relay).\", flush=True)\ncs_show_connect_button(https_url)\n\n# ---------- ComfyUI + custom nodes ----------\ncs_stage(\"Installing ComfyUI\", \"Cloning ComfyUI and installing dependencies\", CS_EST[\"clone\"] + CS_EST[\"ytdlp\"] + CS_EST[\"helper\"] + CS_EST[\"startup\"])\nif not os.path.isdir(\"/content/ComfyUI\"):\n    if cs_run(\"git clone -q https://github.com/comfyanonymous/ComfyUI.git /content/ComfyUI && pip install -q -r /content/ComfyUI/requirements.txt\", \"/content/cs_setup.log\") != 0:\n        cs_fail(\"ComfyUI clone or dependency install failed. See /content/cs_setup.log\")\n\nif not os.path.isdir(\"/content/ComfyUI/custom_nodes/comfyui_controlnet_aux\"):\n    cs_stage(\"Installing DWPose\", \"Installing comfyui_controlnet_aux for Wan-Animate pose/face control\")\n    if cs_run(\"git clone -q https://github.com/Fannovel16/comfyui_controlnet_aux.git /content/ComfyUI/custom_nodes/comfyui_controlnet_aux && pip install -q -r /content/ComfyUI/custom_nodes/comfyui_controlnet_aux/requirements.txt\", \"/content/cs_setup.log\") != 0:\n        cs_fail(\"comfyui_controlnet_aux install failed. See /content/cs_setup.log\")\n\ncs_stage(\"Installing yt-dlp\", \"Installing yt-dlp and creating model folders\", CS_EST[\"ytdlp\"] + CS_EST[\"helper\"] + CS_EST[\"startup\"])\nif cs_run(\n    \"pip install -q yt-dlp && mkdir -p \"\n    \"/content/ComfyUI/models/diffusion_models /content/ComfyUI/models/text_encoders \"\n    \"/content/ComfyUI/models/vae /content/ComfyUI/models/loras /content/ComfyUI/models/clip_vision \"\n    \"/content/ComfyUI/models/checkpoints /content/ComfyUI/custom_nodes/comfy_studio_helper \"\n    \"/content/ComfyUI/custom_nodes/comfyui_controlnet_aux/ckpts/hr16/yolox-onnx \"\n    \"/content/ComfyUI/custom_nodes/comfyui_controlnet_aux/ckpts/hr16/DWPose-TorchScript-BatchSize5\",\n    \"/content/cs_setup.log\"\n) != 0:\n    cs_fail(\"yt-dlp install or folder setup failed. See /content/cs_setup.log\")\n\n# ---------- Google Drive model cache and output backup ----------\nimport shutil, uuid\nCS_DRIVE_MOUNT = \"/content/drive\"\nCS_DRIVE_ROOT = \"/content/drive/MyDrive/ComfyStudio\"\nCS_DRIVE_MODELS = CS_DRIVE_ROOT + \"/models\"\nCS_DRIVE_MANIFEST = CS_DRIVE_MODELS + \"/manifest.json\"\nCS_DRIVE_OUTPUTS = CS_DRIVE_ROOT + \"/outputs\"\nCS_DRIVE_OUT_INDEX = CS_DRIVE_ROOT + \"/outputs_manifest.json\"\n_cs_drive_workers = globals().get(\"_cs_drive_workers\", [])\n_cs_drive_lock = globals().get(\"_cs_drive_lock\") or threading.RLock()\n_cs_drive_manifest = {\"version\": 1, \"models\": {}}\n_cs_drive_loading = {}\n_cs_drive_expected = list(_cs_prog[\"dl_total\"])\n_cs_drive_content_lengths = {}\n\ndef _cs_drive_note(msg):\n    print(\" \".join(str(msg).split()), flush=True)\n\ndef _cs_drive_rel(dest):\n    base = \"/content/ComfyUI/models/\"\n    if dest.startswith(base):\n        return dest[len(base):]\n    # DWPose models live inside the custom node; cache them under their original relative path.\n    return dest[len(\"/content/ComfyUI/\"):]\n\ndef _cs_drive_read_json(path, key):\n    try:\n        with open(path, \"r\") as f:\n            data = json.load(f)\n        if isinstance(data, dict) and isinstance(data.get(key), dict):\n            return data\n    except FileNotFoundError:\n        pass\n    except Exception as e:\n        _cs_drive_note(\"Could not read Google Drive manifest \" + os.path.basename(path) + \": \" + str(e))\n    return {\"version\": 1, key: {}}\n\ndef _cs_drive_replace(src, dst):\n    try:\n        os.replace(src, dst)\n    except OSError:\n        # Some Drive FUSE versions cannot rename over an existing file.\n        if not (dst.startswith(CS_DRIVE_MOUNT + \"/\") and os.path.isfile(src) and os.path.isfile(dst)):\n            raise\n        os.remove(dst)\n        os.replace(src, dst)\n\ndef _cs_drive_write_json(path, data):\n    tmp = path + \".\" + uuid.uuid4().hex + \".part\"\n    try:\n        with open(tmp, \"w\") as f:\n            json.dump(data, f, indent=1)\n            f.flush()\n        _cs_drive_replace(tmp, path)\n    finally:\n        if os.path.exists(tmp):\n            try:\n                os.remove(tmp)\n            except OSError:\n                pass\n\ndef _cs_drive_cached(idx, manifest=None):\n    name, url, dest = CS_MODELS[idx]\n    rel = _cs_drive_rel(dest)\n    path = os.path.join(CS_DRIVE_MODELS, rel)\n    try:\n        entry = (_cs_drive_manifest if manifest is None else manifest)[\"models\"].get(rel)\n        if not isinstance(entry, dict):\n            return None\n        size = entry.get(\"size\")\n        if not isinstance(size, int) or isinstance(size, bool) or size <= 0:\n            return None\n        if entry.get(\"url\") != url:\n            return None\n        # Some upstream files differ from the notebook's initial size estimates.\n        # Use the actual Content-Length saved when the model was downloaded.\n        if os.path.isfile(path) and os.path.getsize(path) == size:\n            return size\n    except OSError:\n        pass\n    return None\n\nclass _CSDriveStopped(Exception):\n    pass\n\ndef _cs_drive_copy(src, dst, stop=None, idx=None, expected=None):\n    os.makedirs(os.path.dirname(dst), exist_ok=True)\n    tmp = dst + \".\" + uuid.uuid4().hex + \".part\"\n    count = 0\n    try:\n        with open(src, \"rb\") as fi, open(tmp, \"wb\") as fo:\n            while True:\n                if stop is not None and stop.is_set():\n                    raise _CSDriveStopped()\n                chunk = fi.read(8 * 1024 * 1024)\n                if not chunk:\n                    break\n                fo.write(chunk)\n                count += len(chunk)\n                if idx is not None:\n                    _cs_drive_loading[idx] = count\n            fo.flush()\n        if expected is not None and count != expected:\n            raise IOError(\"Copied size mismatch: got \" + str(count) + \", expected \" + str(expected))\n        if os.path.getsize(tmp) != count:\n            raise IOError(\"Copied file size verification failed\")\n        _cs_drive_replace(tmp, dst)\n    finally:\n        if os.path.exists(tmp):\n            try:\n                os.remove(tmp)\n            except OSError:\n                pass\n\ndef cs_drive_load():\n    global cs_drive_enabled, _cs_drive_manifest\n    if not cs_drive_enabled:\n        return list(range(len(CS_MODELS)))\n    try:\n        os.makedirs(CS_DRIVE_MODELS, exist_ok=True)\n        os.makedirs(CS_DRIVE_OUTPUTS, exist_ok=True)\n        with _cs_drive_lock:\n            _cs_drive_manifest = _cs_drive_read_json(CS_DRIVE_MANIFEST, \"models\")\n    except Exception as e:\n        cs_drive_enabled = False\n        _cs_drive_note(\"Google Drive cache unavailable (\" + str(e) + \"); continuing with local model downloads.\")\n        return list(range(len(CS_MODELS)))\n\n    cached = {}\n    remaining = []\n    for i, (name, url, dest) in enumerate(CS_MODELS):\n        size = _cs_drive_cached(i)\n        if size:\n            with _cs_prog_lock:\n                _cs_prog[\"dl_total\"][i] = size\n                local_ok = os.path.isfile(dest) and _cs_size(dest) == size\n                _cs_prog[\"dl_finished\"][i] = local_ok\n            if not local_ok:\n                cached[i] = size\n        else:\n            remaining.append(i)\n\n    if cached:\n        started = time.monotonic()\n        total = sum(cached.values())\n        for i in cached:\n            _cs_drive_loading[i] = 0\n\n        def update(force=False):\n            done = sum(min(_cs_drive_loading.get(i, 0), size) for i, size in cached.items())\n            elapsed = max(0.001, time.monotonic() - started)\n            eta = ((total - done) * elapsed / done) if done > 0 else None\n            with _cs_prog_lock:\n                _cs_prog[\"drive_message\"] = (\n                    \"Loading from Drive: %.2f / %.2f GB (%d / %d bytes) — ETA %s\"\n                    % (done / 1e9, total / 1e9, done, total, _cs_fmt(eta))\n                )\n                _cs_prog[\"drive_eta\"] = eta\n\n        with _cs_prog_lock:\n            _cs_prog[\"dl_index\"] = 0\n            _cs_prog[\"samples\"] = []\n            _cs_prog[\"fixed_left\"] = float(CS_EST[\"helper\"] + CS_EST[\"startup\"])\n        update()\n        cs_stage(\"Loading from Drive\", _cs_prog.get(\"drive_message\", \"\"))\n        stop_progress = threading.Event()\n\n        def progress():\n            while not stop_progress.wait(1.0):\n                update()\n\n        pt = threading.Thread(target=progress, daemon=True)\n        pt.start()\n\n        def load_one(i):\n            name, url, dest = CS_MODELS[i]\n            try:\n                _cs_drive_copy(os.path.join(CS_DRIVE_MODELS, _cs_drive_rel(dest)), dest, idx=i, expected=cached[i])\n                with _cs_prog_lock:\n                    _cs_prog[\"dl_finished\"][i] = True\n                return True\n            except Exception as e:\n                _cs_drive_note(\"Could not load \" + name + \" from Google Drive (\" + str(e) + \"); downloading it instead.\")\n                return False\n\n        try:\n            workers = max(1, min(len(cached), os.cpu_count() or 4))\n            with ThreadPoolExecutor(max_workers=workers) as pool:\n                futs = {pool.submit(load_one, i): i for i in cached}\n                for fut in as_completed(futs):\n                    i = futs[fut]\n                    update()\n                    if not fut.result():\n                        remaining.append(i)\n                    cs_stage(\"Loading from Drive\", _cs_prog.get(\"drive_message\", \"\"))\n            update()\n        finally:\n            stop_progress.set()\n            pt.join(timeout=2)\n            with _cs_prog_lock:\n                _cs_prog.pop(\"drive_message\", None)\n                _cs_prog.pop(\"drive_eta\", None)\n                _cs_prog[\"samples\"] = []\n                _cs_prog[\"speed\"] = None\n            _cs_drive_loading.clear()\n    # Inform the user about insufficient space before downloading, using metadata only.\n    try:\n        free = shutil.disk_usage(CS_DRIVE_MOUNT).free\n        for i, (name, url, dest) in enumerate(CS_MODELS):\n            if _cs_drive_cached(i):\n                continue\n            size = _cs_prog[\"dl_total\"][i] or 0\n            if size <= free:\n                free -= size\n            else:\n                _cs_drive_note(\"Not enough Google Drive space to cache \" + name + \"; this model will only be stored locally.\")\n    except Exception as e:\n        _cs_drive_note(\"Could not check Google Drive free space (\" + str(e) + \"); caching will be checked again after startup.\")\n    return sorted(remaining)\n\ndef _cs_drive_model_size(idx):\n    name, url, dest = CS_MODELS[idx]\n    size = _cs_size(dest)\n    if size <= 0:\n        return None\n    recorded = _cs_drive_content_lengths.get(idx)\n    if recorded:\n        return size if size == recorded else None\n    return size\n\ndef cs_drive_save_models(stop):\n    # If a previous run's worker was still finishing, wait until it exits before writing.\n    for old in list(_cs_drive_previous):\n        while old[\"thread\"].is_alive():\n            if stop.wait(0.2):\n                return\n    lock = _cs_drive_lock\n    saved = 0\n    try:\n        with lock:\n            manifest = _cs_drive_read_json(CS_DRIVE_MANIFEST, \"models\")\n        for i, (name, url, dest) in enumerate(CS_MODELS):\n            if stop.is_set():\n                return\n            try:\n                rel = _cs_drive_rel(dest)\n                dst = os.path.join(CS_DRIVE_MODELS, rel)\n                size = _cs_drive_model_size(i)\n                if size is None:\n                    _cs_drive_note(\"Skipped Google Drive cache for \" + name + \": local model size does not match the expected size.\")\n                    continue\n                if _cs_drive_cached(i, manifest) == size:\n                    continue\n                # Remove interrupted partial copies left behind by an earlier session.\n                parent = os.path.dirname(dst)\n                if os.path.isdir(parent):\n                    prefix = os.path.basename(dst) + \".\"\n                    for fn in os.listdir(parent):\n                        if fn.startswith(prefix) and fn.endswith(\".part\"):\n                            try:\n                                os.remove(os.path.join(parent, fn))\n                            except OSError:\n                                pass\n                free = shutil.disk_usage(CS_DRIVE_MOUNT).free\n                if size > free:\n                    _cs_drive_note(\"Not enough Google Drive space: skipped caching \" + name + \" (needs %.2f GB, %.2f GB free).\" % (size / 1e9, free / 1e9))\n                    continue\n                with lock:\n                    if rel in manifest[\"models\"]:\n                        manifest[\"models\"].pop(rel, None)\n                        _cs_drive_write_json(CS_DRIVE_MANIFEST, manifest)\n                _cs_drive_copy(dest, dst, stop=stop, expected=size)\n                with lock:\n                    manifest[\"models\"][rel] = {\"size\": size, \"url\": url}\n                    _cs_drive_write_json(CS_DRIVE_MANIFEST, manifest)\n                saved += 1\n            except _CSDriveStopped:\n                return\n            except Exception as e:\n                _cs_drive_note(\"Could not cache \" + name + \" to Google Drive (\" + str(e) + \"); local model is still available.\")\n        if saved:\n            _cs_drive_note(\"Google Drive cache updated: saved \" + str(saved) + \" model(s).\")\n    except Exception as e:\n        _cs_drive_note(\"Google Drive caching stopped (\" + str(e) + \"); ComfyUI continues with local models.\")\n\ndef cs_drive_sync_outputs(state, stop=None):\n    source = \"/content/ComfyUI/output\"\n    if not os.path.isdir(source):\n        return 0\n    if \"index\" not in state:\n        state[\"index\"] = _cs_drive_read_json(CS_DRIVE_OUT_INDEX, \"files\")\n    index = state[\"index\"][\"files\"]\n    seen = state.setdefault(\"seen\", {})\n    mapping = state.setdefault(\"mapping\", {})\n    session = state.setdefault(\"session\", time.strftime(\"%Y%m%d-%H%M%S\") + \"-\" + uuid.uuid4().hex[:6])\n    copied = 0\n    dirty = False\n    for base, dirs, filenames in os.walk(source):\n        for fn in filenames:\n            if stop is not None and stop.is_set():\n                break\n            src = os.path.join(base, fn)\n            rel = os.path.relpath(src, source).replace(os.sep, \"/\")\n            try:\n                if os.path.islink(src) or not os.path.isfile(src) or fn.endswith((\".part\", \".tmp\")):\n                    continue\n                before = os.stat(src)\n                sig = [before.st_size, before.st_mtime_ns]\n                target_rel = mapping.get(rel, rel)\n                dst = os.path.join(CS_DRIVE_OUTPUTS, target_rel)\n                entry = index.get(target_rel)\n                if seen.get(rel) == sig and os.path.isfile(dst) and os.path.getsize(dst) == before.st_size:\n                    continue\n\n                if rel not in mapping and os.path.exists(dst):\n                    if isinstance(entry, dict) and entry.get(\"size\") == before.st_size and entry.get(\"mtime_ns\") == before.st_mtime_ns and os.path.isfile(dst) and os.path.getsize(dst) == before.st_size:\n                        mapping[rel] = rel\n                        seen[rel] = sig\n                        continue\n                    # Preserve outputs from earlier sessions when ComfyUI restarts its file numbering.\n                    stem, ext = os.path.splitext(rel)\n                    target_rel = stem + \"_\" + session + ext\n                    dst = os.path.join(CS_DRIVE_OUTPUTS, target_rel)\n                    n = 1\n                    while os.path.exists(dst):\n                        target_rel = stem + \"_\" + session + \"_\" + str(n) + ext\n                        dst = os.path.join(CS_DRIVE_OUTPUTS, target_rel)\n                        n += 1\n\n                free = shutil.disk_usage(CS_DRIVE_MOUNT).free\n                if before.st_size > free:\n                    warning = (rel, tuple(sig))\n                    warnings = state.setdefault(\"warnings\", set())\n                    if warning not in warnings:\n                        _cs_drive_note(\"Not enough Google Drive space to save output \" + rel + \".\")\n                        warnings.add(warning)\n                    continue\n\n                os.makedirs(os.path.dirname(dst), exist_ok=True)\n                tmp = dst + \".\" + uuid.uuid4().hex + \".part\"\n                try:\n                    shutil.copyfile(src, tmp)\n                    after = os.stat(src)\n                    if [after.st_size, after.st_mtime_ns] != sig or os.path.getsize(tmp) != before.st_size:\n                        continue  # File changed while copying; retry on the next sync.\n                    _cs_drive_replace(tmp, dst)\n                finally:\n                    if os.path.exists(tmp):\n                        os.remove(tmp)\n                mapping[rel] = target_rel\n                seen[rel] = sig\n                index[target_rel] = {\"size\": before.st_size, \"mtime_ns\": before.st_mtime_ns}\n                copied += 1\n                dirty = True\n            except Exception as e:\n                _cs_drive_note(\"Could not save output \" + rel + \" to Google Drive: \" + str(e))\n    if dirty:\n        try:\n            _cs_drive_write_json(CS_DRIVE_OUT_INDEX, state[\"index\"])\n        except Exception as e:\n            state[\"index_dirty\"] = True\n            _cs_drive_note(\"Could not save Google Drive output index: \" + str(e))\n        else:\n            state[\"index_dirty\"] = False\n    elif state.get(\"index_dirty\"):\n        _cs_drive_write_json(CS_DRIVE_OUT_INDEX, state[\"index\"])\n        state[\"index_dirty\"] = False\n    return copied\n\ndef cs_drive_start_background():\n    if not cs_drive_enabled:\n        return\n    try:\n        cache_stop = threading.Event()\n        out_stop = threading.Event()\n        state = globals().get(\"_cs_drive_output_state\")\n        if state is None:\n            state = {}\n            globals()[\"_cs_drive_output_state\"] = state\n\n        def output_loop():\n            while not out_stop.is_set():\n                try:\n                    cs_drive_sync_outputs(state, out_stop)\n                except Exception as e:\n                    _cs_drive_note(\"Google Drive output sync failed: \" + str(e))\n                if out_stop.wait(30):\n                    break\n\n        previous_outputs = [old for old in _cs_drive_previous if old[\"kind\"] == \"outputs\"]\n\n        def delayed_outputs():\n            for old in previous_outputs:\n                while old[\"thread\"].is_alive():\n                    if out_stop.wait(0.2):\n                        return\n            output_loop()\n\n        for kind, stop, target in (\n            (\"cache\", cache_stop, lambda: cs_drive_save_models(cache_stop)),\n            (\"outputs\", out_stop, delayed_outputs),\n        ):\n            t = threading.Thread(target=target, daemon=True, name=\"ComfyStudio-Drive-\" + kind)\n            _cs_drive_workers.append({\"kind\": kind, \"stop\": stop, \"thread\": t})\n            t.start()\n    except Exception as e:\n        _cs_drive_note(\"Could not start Google Drive background sync: \" + str(e))\n\n# ---------- parallel model downloads (wget -c, idempotent) ----------\ndef cs_remote_size(url):\n    try:\n        req = urllib.request.Request(url, method=\"HEAD\", headers={\"User-Agent\": \"ComfyStudio/4.2.0\"})\n        with urllib.request.urlopen(req, timeout=20) as resp:\n            n = resp.headers.get(\"Content-Length\")\n            return int(n) if n else None\n    except Exception:\n        return None\n\ndef cs_download_one(idx):\n    name, url, dest = CS_MODELS[idx]\n    total = cs_remote_size(url)\n    if cs_drive_enabled and total:\n        _cs_drive_content_lengths[idx] = total\n    have = _cs_size(dest)\n    if total:\n        with _cs_prog_lock:\n            _cs_prog[\"dl_total\"][idx] = total\n    if total and have == total:\n        with _cs_prog_lock:\n            _cs_prog[\"dl_finished\"][idx] = True\n        return\n    if total and have > total:\n        os.remove(dest)\n    rc = cs_run(\"wget -q -c '\" + url + \"' -O '\" + dest + \"'\", \"/content/cs_download.log\")\n    if rc != 0:\n        raise RuntimeError(\"Download failed: \" + name + \" (wget exit \" + str(rc) + \"). See /content/cs_download.log\")\n    if _cs_size(dest) == 0:\n        raise RuntimeError(\"Download produced an empty file: \" + name)\n    with _cs_prog_lock:\n        _cs_prog[\"dl_finished\"][idx] = True\n        if not _cs_prog[\"dl_total\"][idx]:\n            _cs_prog[\"dl_total\"][idx] = _cs_size(dest)\n\ncs_download_indices = cs_drive_load()\n\nwith _cs_prog_lock:\n    _cs_prog[\"dl_index\"] = 0\n    _cs_prog[\"samples\"] = []\n    _cs_prog[\"fixed_left\"] = float(CS_EST[\"helper\"] + CS_EST[\"startup\"])\n\nif cs_download_indices or not cs_drive_enabled:\n    cs_stage(\"Downloading models\", \"Downloading models in parallel (3x) — skipping any already on disk\")\n    with ThreadPoolExecutor(max_workers=3) as pool:\n        futs = {pool.submit(cs_download_one, i): i for i in cs_download_indices}\n        done_cnt = 0\n        for fut in as_completed(futs):\n            try:\n                fut.result()\n            except Exception as e:\n                cs_fail(str(e))\n            done_cnt += 1\n            cs_stage(\"Downloading models (\" + str(done_cnt) + \"/\" + str(len(cs_download_indices)) + \")\", \"Downloaded \" + CS_MODELS[futs[fut]][0])\n\n\nwith _cs_prog_lock:\n    _cs_prog[\"dl_index\"] = None\ncs_tick(force=True)\n\n# ---------- helper ----------\ncs_stage(\"Installing helper\", \"Installing the Comfy Studio helper node\", CS_EST[\"helper\"] + CS_EST[\"startup\"])\nimport base64\nopen(\"/content/ComfyUI/custom_nodes/comfy_studio_helper/__init__.py\", \"wb\").write(base64.b64decode(\"aW1wb3J0IG9zCmltcG9ydCB1dWlkCmltcG9ydCBiYXNlNjQKaW1wb3J0IHN1YnByb2Nlc3MKZnJvbSBhaW9odHRwIGltcG9ydCB3ZWIKZnJvbSBzZXJ2ZXIgaW1wb3J0IFByb21wdFNlcnZlcgoKTk9ERV9DTEFTU19NQVBQSU5HUyA9IHt9Ck5PREVfRElTUExBWV9OQU1FX01BUFBJTkdTID0ge30KClJPT1QgPSAiL2NvbnRlbnQvQ29tZnlVSSIKT1VUX0RJUiA9IG9zLnBhdGguam9pbihST09ULCAib3V0cHV0IikKUkVGX0RJUiA9IG9zLnBhdGguam9pbihPVVRfRElSLCAiY29tZnlfc3R1ZGlvX3JlZnMiKQpQT1NUX0RJUiA9IG9zLnBhdGguam9pbihPVVRfRElSLCAiY29tZnlfc3R1ZGlvX3Bvc3QiKQpJTl9ESVIgPSBvcy5wYXRoLmpvaW4oUk9PVCwgImlucHV0IikKCgpkZWYgX3J1bihjbWQsIHRpbWVvdXQ9NjAwKToKICAgIHJldHVybiBzdWJwcm9jZXNzLnJ1bihjbWQsIHN0ZG91dD1zdWJwcm9jZXNzLlBJUEUsIHN0ZGVycj1zdWJwcm9jZXNzLlBJUEUsIHRleHQ9VHJ1ZSwgdGltZW91dD10aW1lb3V0KQoKCmRlZiBfcmVzb2x2ZV9tZWRpYShmaWxlbmFtZSwgc3ViZm9sZGVyPSIiLCBtZWRpYV90eXBlPSJvdXRwdXQiKToKICAgIGJhc2UgPSBJTl9ESVIgaWYgbWVkaWFfdHlwZSA9PSAiaW5wdXQiIGVsc2UgT1VUX0RJUgogICAgY2xlYW5fbmFtZSA9IG9zLnBhdGguYmFzZW5hbWUoc3RyKGZpbGVuYW1lIG9yICIiKSkKICAgIGNsZWFuX3N1YiA9IHN0cihzdWJmb2xkZXIgb3IgIiIpLnN0cmlwKCkuc3RyaXAoIi8iKS5yZXBsYWNlKCIuLiIsICIiKQogICAgcCA9IG9zLnBhdGguam9pbihiYXNlLCBjbGVhbl9zdWIsIGNsZWFuX25hbWUpIGlmIGNsZWFuX3N1YiBlbHNlIG9zLnBhdGguam9pbihiYXNlLCBjbGVhbl9uYW1lKQogICAgaWYgb3MucGF0aC5leGlzdHMocCk6CiAgICAgICAgcmV0dXJuIHAKICAgIGZvciBhbHQgaW4gKE9VVF9ESVIsIFJFRl9ESVIsIFBPU1RfRElSLCBJTl9ESVIpOgogICAgICAgIGNhbmQgPSBvcy5wYXRoLmpvaW4oYWx0LCBjbGVhbl9uYW1lKQogICAgICAgIGlmIG9zLnBhdGguZXhpc3RzKGNhbmQpOgogICAgICAgICAgICByZXR1cm4gY2FuZAogICAgcmV0dXJuIE5vbmUKCgpAUHJvbXB0U2VydmVyLmluc3RhbmNlLnJvdXRlcy5wb3N0KCIvY29tZnlfc3R1ZGlvL2dyYWJfdXJsIikKYXN5bmMgZGVmIGNvbWZ5X3N0dWRpb19ncmFiX3VybChyZXF1ZXN0KToKICAgIHRyeToKICAgICAgICBkYXRhID0gYXdhaXQgcmVxdWVzdC5qc29uKCkKICAgIGV4Y2VwdCBFeGNlcHRpb246CiAgICAgICAgZGF0YSA9IHt9CiAgICB1cmwgPSBzdHIoZGF0YS5nZXQoInVybCIpIG9yICIiKS5zdHJpcCgpCiAgICB0cnk6CiAgICAgICAgZnJhbWVzX24gPSBpbnQoZGF0YS5nZXQoImZyYW1lcyIpIG9yIDYpCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIGZyYW1lc19uID0gNgogICAgZnJhbWVzX24gPSBtYXgoMSwgbWluKDEyLCBmcmFtZXNfbikpCiAgICBpZiBub3QgdXJsLnN0YXJ0c3dpdGgoImh0dHA6Ly8iKSBhbmQgbm90IHVybC5zdGFydHN3aXRoKCJodHRwczovLyIpOgogICAgICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogRmFsc2UsICJlcnJvciI6ICJNaXNzaW5nIG9yIGludmFsaWQgdXJsIn0sIHN0YXR1cz00MDApCgogICAgb3MubWFrZWRpcnMoUkVGX0RJUiwgZXhpc3Rfb2s9VHJ1ZSkKICAgIG9zLm1ha2VkaXJzKElOX0RJUiwgZXhpc3Rfb2s9VHJ1ZSkKICAgIHRva2VuID0gdXVpZC51dWlkNCgpLmhleFs6MTBdCiAgICBvdXR0bXBsID0gb3MucGF0aC5qb2luKFJFRl9ESVIsICJyZWZfIiArIHRva2VuICsgIi4lKGV4dClzIikKICAgIGNtZCA9IFsKICAgICAgICAieXQtZGxwIiwKICAgICAgICAiLWYiLCAiYnYqW2V4dD1tcDRdK2JhW2V4dD1tNGFdL2JbZXh0PW1wNF0vYnYqK2JhL2IiLAogICAgICAgICItLW1lcmdlLW91dHB1dC1mb3JtYXQiLCAibXA0IiwKICAgICAgICAiLS1uby1wbGF5bGlzdCIsCiAgICAgICAgIi1vIiwgb3V0dG1wbCwKICAgICAgICAiLS1wcmludCIsICJhZnRlcl9tb3ZlOiUodGl0bGUpcyIsCiAgICAgICAgIi0tbm8tc2ltdWxhdGUiLAogICAgICAgIHVybCwKICAgIF0KICAgIHByb2MgPSBfcnVuKGNtZCwgdGltZW91dD0zMDApCiAgICBpZiBwcm9jLnJldHVybmNvZGUgIT0gMDoKICAgICAgICBwcm9jID0gX3J1bihbInl0LWRscCIsICItLW5vLXBsYXlsaXN0IiwgIi1vIiwgb3V0dG1wbCwgdXJsXSwgdGltZW91dD0zMDApCgogICAgZmlsZXMgPSBzb3J0ZWQoW2YgZm9yIGYgaW4gb3MubGlzdGRpcihSRUZfRElSKSBpZiBmLnN0YXJ0c3dpdGgoInJlZl8iICsgdG9rZW4gKyAiLiIpIGFuZCBub3QgZi5lbmRzd2l0aCgiLnBhcnQiKV0pCiAgICBpZiBub3QgZmlsZXM6CiAgICAgICAgZXJyID0gKHByb2Muc3RkZXJyIG9yIHByb2Muc3Rkb3V0IG9yICJ5dC1kbHAgZmFpbGVkIilbLTUwMDpdCiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogZXJyfSwgc3RhdHVzPTUwMCkKCiAgICB2aWRlb19uYW1lID0gZmlsZXNbMF0KICAgIGZvciBmIGluIGZpbGVzOgogICAgICAgIGlmIGYubG93ZXIoKS5lbmRzd2l0aCgiLm1wNCIpOgogICAgICAgICAgICB2aWRlb19uYW1lID0gZgogICAgICAgICAgICBicmVhawogICAgdmlkZW9fcGF0aCA9IG9zLnBhdGguam9pbihSRUZfRElSLCB2aWRlb19uYW1lKQogICAgdGl0bGUgPSB2aWRlb19uYW1lCiAgICBpZiBwcm9jLnN0ZG91dDoKICAgICAgICBsaW5lcyA9IFtsbi5zdHJpcCgpIGZvciBsbiBpbiBwcm9jLnN0ZG91dC5zcGxpdGxpbmVzKCkgaWYgbG4uc3RyaXAoKV0KICAgICAgICBpZiBsaW5lczoKICAgICAgICAgICAgdGl0bGUgPSBsaW5lc1stMV0KCiAgICBkdXJhdGlvbiA9IDAuMAogICAgcHJvYmUgPSBfcnVuKFsiZmZwcm9iZSIsICItdiIsICJlcnJvciIsICItc2hvd19lbnRyaWVzIiwgImZvcm1hdD1kdXJhdGlvbiIsICItb2YiLCAiZGVmYXVsdD1udz0xOm5rPTEiLCB2aWRlb19wYXRoXSwgdGltZW91dD02MCkKICAgIHRyeToKICAgICAgICBkdXJhdGlvbiA9IGZsb2F0KChwcm9iZS5zdGRvdXQgb3IgIjAiKS5zdHJpcCgpKQogICAgZXhjZXB0IEV4Y2VwdGlvbjoKICAgICAgICBkdXJhdGlvbiA9IDAuMAoKICAgIGZyYW1lcyA9IFtdCiAgICBmb3IgaSBpbiByYW5nZShmcmFtZXNfbik6CiAgICAgICAgdCA9IGR1cmF0aW9uICogKGkgKyAwLjUpIC8gZnJhbWVzX24gaWYgZHVyYXRpb24gPiAwLjIgZWxzZSBmbG9hdChpKQogICAgICAgIGZuYW1lID0gImNzX3JlZl8iICsgdG9rZW4gKyAiXyIgKyBzdHIoaSArIDEpICsgIi5qcGciCiAgICAgICAgZnBhdGggPSBvcy5wYXRoLmpvaW4oSU5fRElSLCBmbmFtZSkKICAgICAgICBfcnVuKFsiZmZtcGVnIiwgIi15IiwgIi1zcyIsICIlLjNmIiAlIHQsICItaSIsIHZpZGVvX3BhdGgsICItZnJhbWVzOnYiLCAiMSIsICItcTp2IiwgIjIiLCBmcGF0aF0sIHRpbWVvdXQ9MTIwKQogICAgICAgIGlmIG9zLnBhdGguZXhpc3RzKGZwYXRoKSBhbmQgb3MucGF0aC5nZXRzaXplKGZwYXRoKSA+IDA6CiAgICAgICAgICAgIGZyYW1lcy5hcHBlbmQoewogICAgICAgICAgICAgICAgImZpbGVuYW1lIjogZm5hbWUsCiAgICAgICAgICAgICAgICAidXJsIjogIi92aWV3P2ZpbGVuYW1lPSIgKyBmbmFtZSArICImdHlwZT1pbnB1dCIsCiAgICAgICAgICAgIH0pCgogICAgIyBQbGFjZSBhIGNvcHkvaGFyZGxpbmsgaW4gQ29tZnlVSSBpbnB1dC8gc28gTG9hZFZpZGVvIGNhbiB1c2UgaXQgZGlyZWN0bHkgd2l0aG91dCByZS11cGxvYWRpbmcKICAgIGltcG9ydCBzaHV0aWwKICAgIGRyaXZlX2V4dCA9IG9zLnBhdGguc3BsaXRleHQodmlkZW9fbmFtZSlbMV0gb3IgIi5tcDQiCiAgICBpbnB1dF92aWRlb19uYW1lID0gImNzX2RyaXZlXyIgKyB0b2tlbiArIGRyaXZlX2V4dAogICAgaW5wdXRfdmlkZW9fcGF0aCA9IG9zLnBhdGguam9pbihJTl9ESVIsIGlucHV0X3ZpZGVvX25hbWUpCiAgICB0cnk6CiAgICAgICAgaWYgb3MucGF0aC5leGlzdHMoaW5wdXRfdmlkZW9fcGF0aCk6CiAgICAgICAgICAgIG9zLnJlbW92ZShpbnB1dF92aWRlb19wYXRoKQogICAgICAgIG9zLmxpbmsodmlkZW9fcGF0aCwgaW5wdXRfdmlkZW9fcGF0aCkKICAgIGV4Y2VwdCBFeGNlcHRpb246CiAgICAgICAgdHJ5OgogICAgICAgICAgICBzaHV0aWwuY29weTIodmlkZW9fcGF0aCwgaW5wdXRfdmlkZW9fcGF0aCkKICAgICAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgICAgICBpbnB1dF92aWRlb19uYW1lID0gIiIKCiAgICB2dywgdmggPSAwLCAwCiAgICB2cHJvYmUgPSBfcnVuKFsiZmZwcm9iZSIsICItdiIsICJlcnJvciIsICItc2VsZWN0X3N0cmVhbXMiLCAidjowIiwgIi1zaG93X2VudHJpZXMiLCAic3RyZWFtPXdpZHRoLGhlaWdodCIsICItb2YiLCAiY3N2PXM9eDpwPTAiLCB2aWRlb19wYXRoXSwgdGltZW91dD0zMCkKICAgIHRyeToKICAgICAgICBwYXJ0cyA9ICh2cHJvYmUuc3Rkb3V0IG9yICIiKS5zdHJpcCgpLnNwbGl0bGluZXMoKVswXS5zcGxpdCgieCIpCiAgICAgICAgaWYgbGVuKHBhcnRzKSA9PSAyOgogICAgICAgICAgICB2dywgdmggPSBpbnQocGFydHNbMF0pLCBpbnQocGFydHNbMV0pCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIHBhc3MKCiAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoewogICAgICAgICJvayI6IFRydWUsCiAgICAgICAgInRpdGxlIjogdGl0bGUsCiAgICAgICAgInZpZGVvX3VybCI6ICIvdmlldz9maWxlbmFtZT0iICsgdmlkZW9fbmFtZSArICImc3ViZm9sZGVyPWNvbWZ5X3N0dWRpb19yZWZzJnR5cGU9b3V0cHV0IiwKICAgICAgICAiZmlsZW5hbWUiOiB2aWRlb19uYW1lLAogICAgICAgICJzdWJmb2xkZXIiOiAiY29tZnlfc3R1ZGlvX3JlZnMiLAogICAgICAgICJpbnB1dF9maWxlbmFtZSI6IGlucHV0X3ZpZGVvX25hbWUsCiAgICAgICAgIndpZHRoIjogdncsCiAgICAgICAgImhlaWdodCI6IHZoLAogICAgICAgICJkdXJhdGlvbiI6IGR1cmF0aW9uLAogICAgICAgICJmcmFtZXMiOiBmcmFtZXMsCiAgICB9KQoKCkBQcm9tcHRTZXJ2ZXIuaW5zdGFuY2Uucm91dGVzLnBvc3QoIi9jb21meV9zdHVkaW8vdXBsb2FkX3ZpZGVvIikKYXN5bmMgZGVmIGNvbWZ5X3N0dWRpb191cGxvYWRfdmlkZW8ocmVxdWVzdCk6CiAgICBpbXBvcnQgc2h1dGlsCiAgICBvcy5tYWtlZGlycyhJTl9ESVIsIGV4aXN0X29rPVRydWUpCiAgICB0b2tlbiA9IHV1aWQudXVpZDQoKS5oZXhbOjEwXQogICAgY3R5cGUgPSAocmVxdWVzdC5jb250ZW50X3R5cGUgb3IgIiIpLmxvd2VyKCkKICAgIG91dF9uYW1lID0gIiIKICAgIG91dF9wYXRoID0gIiIKICAgIGlmICJtdWx0aXBhcnQvIiBpbiBjdHlwZToKICAgICAgICByZWFkZXIgPSBhd2FpdCByZXF1ZXN0Lm11bHRpcGFydCgpCiAgICAgICAgd2hpbGUgVHJ1ZToKICAgICAgICAgICAgcGFydCA9IGF3YWl0IHJlYWRlci5uZXh0KCkKICAgICAgICAgICAgaWYgcGFydCBpcyBOb25lOgogICAgICAgICAgICAgICAgYnJlYWsKICAgICAgICAgICAgaWYgcGFydC5uYW1lIGluICgidmlkZW8iLCAiZmlsZSIsICJpbWFnZSIpOgogICAgICAgICAgICAgICAgb3JpZyA9IG9zLnBhdGguYmFzZW5hbWUocGFydC5maWxlbmFtZSBvciAiZHJpdmluZy5tcDQiKQogICAgICAgICAgICAgICAgZXh0ID0gb3MucGF0aC5zcGxpdGV4dChvcmlnKVsxXSBvciAiLm1wNCIKICAgICAgICAgICAgICAgIG91dF9uYW1lID0gImNzX2RyaXZlXyIgKyB0b2tlbiArIGV4dAogICAgICAgICAgICAgICAgb3V0X3BhdGggPSBvcy5wYXRoLmpvaW4oSU5fRElSLCBvdXRfbmFtZSkKICAgICAgICAgICAgICAgIHdpdGggb3BlbihvdXRfcGF0aCwgIndiIikgYXMgZjoKICAgICAgICAgICAgICAgICAgICB3aGlsZSBUcnVlOgogICAgICAgICAgICAgICAgICAgICAgICBjaHVuayA9IGF3YWl0IHBhcnQucmVhZF9jaHVuaygxMDI0ICogMTAyNCkKICAgICAgICAgICAgICAgICAgICAgICAgaWYgbm90IGNodW5rOgogICAgICAgICAgICAgICAgICAgICAgICAgICAgYnJlYWsKICAgICAgICAgICAgICAgICAgICAgICAgZi53cml0ZShjaHVuaykKICAgICAgICAgICAgICAgIGJyZWFrCiAgICBlbHNlOgogICAgICAgIHRyeToKICAgICAgICAgICAgZGF0YSA9IGF3YWl0IHJlcXVlc3QuanNvbigpCiAgICAgICAgZXhjZXB0IEV4Y2VwdGlvbjoKICAgICAgICAgICAgZGF0YSA9IHt9CiAgICAgICAgc3JjID0gX3Jlc29sdmVfbWVkaWEoZGF0YS5nZXQoImZpbGVuYW1lIiksIGRhdGEuZ2V0KCJzdWJmb2xkZXIiLCAiIiksIGRhdGEuZ2V0KCJ0eXBlIiwgIm91dHB1dCIpKQogICAgICAgIGlmIG5vdCBzcmM6CiAgICAgICAgICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogRmFsc2UsICJlcnJvciI6ICJTb3VyY2UgdmlkZW8gbm90IGZvdW5kIn0sIHN0YXR1cz00MDQpCiAgICAgICAgZXh0ID0gb3MucGF0aC5zcGxpdGV4dChzcmMpWzFdIG9yICIubXA0IgogICAgICAgIG91dF9uYW1lID0gImNzX2RyaXZlXyIgKyB0b2tlbiArIGV4dAogICAgICAgIG91dF9wYXRoID0gb3MucGF0aC5qb2luKElOX0RJUiwgb3V0X25hbWUpCiAgICAgICAgdHJ5OgogICAgICAgICAgICBvcy5saW5rKHNyYywgb3V0X3BhdGgpCiAgICAgICAgZXhjZXB0IEV4Y2VwdGlvbjoKICAgICAgICAgICAgc2h1dGlsLmNvcHkyKHNyYywgb3V0X3BhdGgpCgogICAgaWYgbm90IG91dF9wYXRoIG9yIG5vdCBvcy5wYXRoLmV4aXN0cyhvdXRfcGF0aCkgb3Igb3MucGF0aC5nZXRzaXplKG91dF9wYXRoKSA9PSAwOgogICAgICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogRmFsc2UsICJlcnJvciI6ICJObyB2aWRlbyByZWNlaXZlZCJ9LCBzdGF0dXM9NDAwKQoKICAgIHZ3LCB2aCwgZHVyID0gMCwgMCwgMC4wCiAgICBwMSA9IF9ydW4oWyJmZnByb2JlIiwgIi12IiwgImVycm9yIiwgIi1zZWxlY3Rfc3RyZWFtcyIsICJ2OjAiLCAiLXNob3dfZW50cmllcyIsICJzdHJlYW09d2lkdGgsaGVpZ2h0IiwgIi1vZiIsICJjc3Y9cz14OnA9MCIsIG91dF9wYXRoXSwgdGltZW91dD0zMCkKICAgIHRyeToKICAgICAgICBwYXJ0cyA9IChwMS5zdGRvdXQgb3IgIiIpLnN0cmlwKCkuc3BsaXRsaW5lcygpWzBdLnNwbGl0KCJ4IikKICAgICAgICBpZiBsZW4ocGFydHMpID09IDI6CiAgICAgICAgICAgIHZ3LCB2aCA9IGludChwYXJ0c1swXSksIGludChwYXJ0c1sxXSkKICAgIGV4Y2VwdCBFeGNlcHRpb246CiAgICAgICAgcGFzcwogICAgcDIgPSBfcnVuKFsiZmZwcm9iZSIsICItdiIsICJlcnJvciIsICItc2hvd19lbnRyaWVzIiwgImZvcm1hdD1kdXJhdGlvbiIsICItb2YiLCAiZGVmYXVsdD1udz0xOm5rPTEiLCBvdXRfcGF0aF0sIHRpbWVvdXQ9MzApCiAgICB0cnk6CiAgICAgICAgZHVyID0gZmxvYXQoKHAyLnN0ZG91dCBvciAiMCIpLnN0cmlwKCkpCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIHBhc3MKICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogVHJ1ZSwgIm5hbWUiOiBvdXRfbmFtZSwgIndpZHRoIjogdncsICJoZWlnaHQiOiB2aCwgImR1cmF0aW9uIjogZHVyfSkKCgpAUHJvbXB0U2VydmVyLmluc3RhbmNlLnJvdXRlcy5wb3N0KCIvY29tZnlfc3R1ZGlvL3N0aXRjaCIpCmFzeW5jIGRlZiBjb21meV9zdHVkaW9fc3RpdGNoKHJlcXVlc3QpOgogICAgdHJ5OgogICAgICAgIGRhdGEgPSBhd2FpdCByZXF1ZXN0Lmpzb24oKQogICAgZXhjZXB0IEV4Y2VwdGlvbjoKICAgICAgICBkYXRhID0ge30KICAgIGNsaXBzID0gZGF0YS5nZXQoImNsaXBzIikgb3IgW10KICAgIGlmIG5vdCBpc2luc3RhbmNlKGNsaXBzLCBsaXN0KSBvciBsZW4oY2xpcHMpID09IDA6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogIk5vIGNsaXBzIHByb3ZpZGVkIn0sIHN0YXR1cz00MDApCgogICAgb3MubWFrZWRpcnMoUE9TVF9ESVIsIGV4aXN0X29rPVRydWUpCiAgICB0b2tlbiA9IHV1aWQudXVpZDQoKS5oZXhbOjEwXQogICAgbm9ybV9wYXRocyA9IFtdCiAgICBmb3IgaWR4LCBjIGluIGVudW1lcmF0ZShjbGlwcyk6CiAgICAgICAgaWYgaXNpbnN0YW5jZShjLCBkaWN0KToKICAgICAgICAgICAgc3JjID0gX3Jlc29sdmVfbWVkaWEoYy5nZXQoImZpbGVuYW1lIiksIGMuZ2V0KCJzdWJmb2xkZXIiLCAiIiksIGMuZ2V0KCJ0eXBlIiwgIm91dHB1dCIpKQogICAgICAgIGVsc2U6CiAgICAgICAgICAgIHNyYyA9IF9yZXNvbHZlX21lZGlhKHN0cihjKSkKICAgICAgICBpZiBub3Qgc3JjOgogICAgICAgICAgICBjb250aW51ZQogICAgICAgIG5vcm0gPSBvcy5wYXRoLmpvaW4oUE9TVF9ESVIsICJzZWdfJXNfJTAyZC5tcDQiICUgKHRva2VuLCBpZHgpKQogICAgICAgIHAgPSBfcnVuKFsKICAgICAgICAgICAgImZmbXBlZyIsICIteSIsICItaSIsIHNyYywKICAgICAgICAgICAgIi12ZiIsICJzY2FsZT10cnVuYyhpdy8yKSoyOnRydW5jKGloLzIpKjIsZnBzPTI0IiwKICAgICAgICAgICAgIi1jOnYiLCAibGlieDI2NCIsICItcGl4X2ZtdCIsICJ5dXY0MjBwIiwgIi1wcmVzZXQiLCAiZmFzdCIsICItY3JmIiwgIjE4IiwKICAgICAgICAgICAgIi1hbiIsIG5vcm0KICAgICAgICBdLCB0aW1lb3V0PTMwMCkKICAgICAgICBpZiBwLnJldHVybmNvZGUgPT0gMCBhbmQgb3MucGF0aC5leGlzdHMobm9ybSk6CiAgICAgICAgICAgIG5vcm1fcGF0aHMuYXBwZW5kKG5vcm0pCgogICAgaWYgbm90IG5vcm1fcGF0aHM6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogIkNvdWxkIG5vdCByZXNvbHZlIG9yIG5vcm1hbGl6ZSBjbGlwcyJ9LCBzdGF0dXM9NTAwKQoKICAgIGxpc3RfZmlsZSA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgImxpc3RfJXMudHh0IiAlIHRva2VuKQogICAgd2l0aCBvcGVuKGxpc3RfZmlsZSwgInciLCBlbmNvZGluZz0idXRmLTgiKSBhcyBmOgogICAgICAgIGZvciBucCBpbiBub3JtX3BhdGhzOgogICAgICAgICAgICBmLndyaXRlKCJmaWxlICclcydcbiIgJSBucC5yZXBsYWNlKCInIiwgIidcXCcnIikpCgogICAgb3V0X25hbWUgPSAiQ29tZnlTdHVkaW9fTW92aWVfJXMubXA0IiAlIHRva2VuCiAgICBvdXRfcGF0aCA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgb3V0X25hbWUpCiAgICBwcm9jID0gX3J1bihbImZmbXBlZyIsICIteSIsICItZiIsICJjb25jYXQiLCAiLXNhZmUiLCAiMCIsICItaSIsIGxpc3RfZmlsZSwgIi1jIiwgImNvcHkiLCBvdXRfcGF0aF0sIHRpbWVvdXQ9MzAwKQogICAgaWYgcHJvYy5yZXR1cm5jb2RlICE9IDAgb3Igbm90IG9zLnBhdGguZXhpc3RzKG91dF9wYXRoKToKICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IEZhbHNlLCAiZXJyb3IiOiAocHJvYy5zdGRlcnIgb3IgInN0aXRjaCBmYWlsZWQiKVstNDAwOl19LCBzdGF0dXM9NTAwKQoKICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7CiAgICAgICAgIm9rIjogVHJ1ZSwKICAgICAgICAiZmlsZW5hbWUiOiBvdXRfbmFtZSwKICAgICAgICAic3ViZm9sZGVyIjogImNvbWZ5X3N0dWRpb19wb3N0IiwKICAgICAgICAidHlwZSI6ICJvdXRwdXQiLAogICAgICAgICJ2aWRlb191cmwiOiAiL3ZpZXc/ZmlsZW5hbWU9IiArIG91dF9uYW1lICsgIiZzdWJmb2xkZXI9Y29tZnlfc3R1ZGlvX3Bvc3QmdHlwZT1vdXRwdXQiLAogICAgICAgICJjbGlwX2NvdW50IjogbGVuKG5vcm1fcGF0aHMpLAogICAgfSkKCgpAUHJvbXB0U2VydmVyLmluc3RhbmNlLnJvdXRlcy5wb3N0KCIvY29tZnlfc3R1ZGlvL3Bvc3Rwcm9jZXNzIikKYXN5bmMgZGVmIGNvbWZ5X3N0dWRpb19wb3N0cHJvY2VzcyhyZXF1ZXN0KToKICAgIHRyeToKICAgICAgICBkYXRhID0gYXdhaXQgcmVxdWVzdC5qc29uKCkKICAgIGV4Y2VwdCBFeGNlcHRpb246CiAgICAgICAgZGF0YSA9IHt9CiAgICBvcCA9IHN0cihkYXRhLmdldCgib3AiKSBvciAiIikuc3RyaXAoKS5sb3dlcigpCiAgICBzcmMgPSBfcmVzb2x2ZV9tZWRpYShkYXRhLmdldCgiZmlsZW5hbWUiKSwgZGF0YS5nZXQoInN1YmZvbGRlciIsICIiKSwgZGF0YS5nZXQoInR5cGUiLCAib3V0cHV0IikpCiAgICBpZiBub3Qgc3JjOgogICAgICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogRmFsc2UsICJlcnJvciI6ICJTb3VyY2UgbWVkaWEgbm90IGZvdW5kIG9uIENvbGFiIn0sIHN0YXR1cz00MDQpCgogICAgb3MubWFrZWRpcnMoUE9TVF9ESVIsIGV4aXN0X29rPVRydWUpCiAgICB0b2tlbiA9IHV1aWQudXVpZDQoKS5oZXhbOjhdCiAgICBsb3dlciA9IHNyYy5sb3dlcigpCiAgICBpc192aWRlbyA9IGxvd2VyLmVuZHN3aXRoKCgiLm1wNCIsICIud2VibSIsICIubW92IiwgIi5ta3YiLCAiLmdpZiIpKQoKICAgIGlmIG9wID09ICJ1cHNjYWxlIjoKICAgICAgICBpbXBvcnQgc2h1dGlsCiAgICAgICAgc2NhbGUgPSBpbnQoZGF0YS5nZXQoInNjYWxlIikgb3IgMikKICAgICAgICBzY2FsZSA9IDQgaWYgc2NhbGUgPj0gNCBlbHNlIDIKICAgICAgICBpZiBhd2FpdCBfY29tZnlfaGFzX25vZGUoIlNlZWRWUjJDb25kaXRpb25pbmciKToKICAgICAgICAgICAgdHJ5OgogICAgICAgICAgICAgICAgZGlmZl9kaXIgPSBvcy5wYXRoLmpvaW4oUk9PVCwgIm1vZGVscyIsICJkaWZmdXNpb25fbW9kZWxzIikKICAgICAgICAgICAgICAgIHZhZV9kaXIgPSBvcy5wYXRoLmpvaW4oUk9PVCwgIm1vZGVscyIsICJ2YWUiKQogICAgICAgICAgICAgICAgZnJlZV9nYiA9IHNodXRpbC5kaXNrX3VzYWdlKCIvY29udGVudCIpLmZyZWUgLyAoMTAyNC4wICoqIDMpCiAgICAgICAgICAgICAgICBtNyA9ICJzZWVkdnIyXzdiX2ZwOF9lNG0zZm4uc2FmZXRlbnNvcnMiCiAgICAgICAgICAgICAgICBtMyA9ICJzZWVkdnIyXzNiX2ZwOF9lNG0zZm4uc2FmZXRlbnNvcnMiCiAgICAgICAgICAgICAgICBtdiA9ICJzZWVkdnIyX2VtYV92YWVfZnAxNi5zYWZldGVuc29ycyIKICAgICAgICAgICAgICAgIGlmIG9zLnBhdGguZXhpc3RzKG9zLnBhdGguam9pbihkaWZmX2RpciwgbTcpKSBhbmQgb3MucGF0aC5nZXRzaXplKG9zLnBhdGguam9pbihkaWZmX2RpciwgbTcpKSA+IDFfMDAwXzAwMF8wMDA6CiAgICAgICAgICAgICAgICAgICAgY2hvc2VuX3NyID0gbTcKICAgICAgICAgICAgICAgIGVsaWYgZnJlZV9nYiA+PSAxMS4wOgogICAgICAgICAgICAgICAgICAgIF9kb3dubG9hZF9tb2RlbF9maWxlKCJodHRwczovL2h1Z2dpbmdmYWNlLmNvL0NvbWZ5LU9yZy9TZWVkVlIyL3Jlc29sdmUvbWFpbi9kaWZmdXNpb25fbW9kZWxzLyIgKyBtNywgb3MucGF0aC5qb2luKGRpZmZfZGlyLCBtNykpCiAgICAgICAgICAgICAgICAgICAgY2hvc2VuX3NyID0gbTcKICAgICAgICAgICAgICAgIGVsaWYgb3MucGF0aC5leGlzdHMob3MucGF0aC5qb2luKGRpZmZfZGlyLCBtMykpIGFuZCBvcy5wYXRoLmdldHNpemUob3MucGF0aC5qb2luKGRpZmZfZGlyLCBtMykpID4gMV8wMDBfMDAwXzAwMDoKICAgICAgICAgICAgICAgICAgICBjaG9zZW5fc3IgPSBtMwogICAgICAgICAgICAgICAgZWxpZiBmcmVlX2diID49IDUuMDoKICAgICAgICAgICAgICAgICAgICBfZG93bmxvYWRfbW9kZWxfZmlsZSgiaHR0cHM6Ly9odWdnaW5nZmFjZS5jby9Db21meS1PcmcvU2VlZFZSMi9yZXNvbHZlL21haW4vZGlmZnVzaW9uX21vZGVscy8iICsgbTMsIG9zLnBhdGguam9pbihkaWZmX2RpciwgbTMpKQogICAgICAgICAgICAgICAgICAgIGNob3Nlbl9zciA9IG0zCiAgICAgICAgICAgICAgICBlbHNlOgogICAgICAgICAgICAgICAgICAgIGNob3Nlbl9zciA9IE5vbmUKICAgICAgICAgICAgICAgIGlmIGNob3Nlbl9zcjoKICAgICAgICAgICAgICAgICAgICBfZG93bmxvYWRfbW9kZWxfZmlsZSgiaHR0cHM6Ly9odWdnaW5nZmFjZS5jby9Db21meS1PcmcvU2VlZFZSMi9yZXNvbHZlL21haW4vdmFlLyIgKyBtdiwgb3MucGF0aC5qb2luKHZhZV9kaXIsIG12KSkKICAgICAgICAgICAgICAgICAgICBpbl9uYW1lID0gX3N0YWdlX3RvX2lucHV0KHNyYywgImNzX3NyXyIpCiAgICAgICAgICAgICAgICAgICAgc3csIHNoLCBzZnBzID0gX3Byb2JlX21lZGlhX2RpbXMoc3JjKQogICAgICAgICAgICAgICAgICAgIHN3LCBzaCA9IHN3IG9yIDEwMjQsIHNoIG9yIDEwMjQKICAgICAgICAgICAgICAgICAgICBtYXhfbG9uZyA9IDE5MjAgaWYgaXNfdmlkZW8gZWxzZSAzODQwCiAgICAgICAgICAgICAgICAgICAgbWF4X3Nob3J0ID0gMTA4MCBpZiBpc192aWRlbyBlbHNlIDIxNjAKICAgICAgICAgICAgICAgICAgICB0dywgdGggPSBzdyAqIHNjYWxlLCBzaCAqIHNjYWxlCiAgICAgICAgICAgICAgICAgICAgbGltID0gbWluKG1heF9sb25nIC8gbWF4KHR3LCB0aCksIG1heF9zaG9ydCAvIG1pbih0dywgdGgpLCAxLjApCiAgICAgICAgICAgICAgICAgICAgdHcgPSBtYXgoMjU2LCBpbnQocm91bmQoKHR3ICogbGltKSAvIDE2LjApKSAqIDE2KQogICAgICAgICAgICAgICAgICAgIHRoID0gbWF4KDI1NiwgaW50KHJvdW5kKCh0aCAqIGxpbSkgLyAxNi4wKSkgKiAxNikKICAgICAgICAgICAgICAgICAgICB3ZiA9IHsKICAgICAgICAgICAgICAgICAgICAgICAgIjEiOiB7ImNsYXNzX3R5cGUiOiAiVU5FVExvYWRlciIsICJpbnB1dHMiOiB7InVuZXRfbmFtZSI6IGNob3Nlbl9zciwgIndlaWdodF9kdHlwZSI6ICJkZWZhdWx0In19LAogICAgICAgICAgICAgICAgICAgICAgICAiMiI6IHsiY2xhc3NfdHlwZSI6ICJWQUVMb2FkZXIiLCAiaW5wdXRzIjogeyJ2YWVfbmFtZSI6IG12fX0sCiAgICAgICAgICAgICAgICAgICAgICAgICI0IjogeyJjbGFzc190eXBlIjogIkltYWdlU2NhbGUiLCAiaW5wdXRzIjogeyJpbWFnZSI6IFsiMyIsIDBdLCAidXBzY2FsZV9tZXRob2QiOiAibGFuY3pvcyIsICJ3aWR0aCI6IHR3LCAiaGVpZ2h0IjogdGgsICJjcm9wIjogImRpc2FibGVkIn19LAogICAgICAgICAgICAgICAgICAgICAgICAiNSI6IHsiY2xhc3NfdHlwZSI6ICJTZWVkVlIyUHJlcHJvY2VzcyIsICJpbnB1dHMiOiB7InJlc2l6ZWRfaW1hZ2VzIjogWyI0IiwgMF19fSwKICAgICAgICAgICAgICAgICAgICAgICAgIjYiOiB7ImNsYXNzX3R5cGUiOiAiVkFFRW5jb2RlIiwgImlucHV0cyI6IHsicGl4ZWxzIjogWyI1IiwgMF0sICJ2YWUiOiBbIjIiLCAwXX19LAogICAgICAgICAgICAgICAgICAgICAgICAiNyI6IHsiY2xhc3NfdHlwZSI6ICJTZWVkVlIyQ29uZGl0aW9uaW5nIiwgImlucHV0cyI6IHsibW9kZWwiOiBbIjEiLCAwXSwgInZhZV9jb25kaXRpb25pbmciOiBbIjYiLCAwXX19LAogICAgICAgICAgICAgICAgICAgICAgICAiOCI6IHsiY2xhc3NfdHlwZSI6ICJLU2FtcGxlciIsICJpbnB1dHMiOiB7Im1vZGVsIjogWyIxIiwgMF0sICJwb3NpdGl2ZSI6IFsiNyIsIDBdLCAibmVnYXRpdmUiOiBbIjciLCAxXSwgImxhdGVudF9pbWFnZSI6IFsiNiIsIDBdLCAic2VlZCI6IGludCh1dWlkLnV1aWQ0KCkuaW50ICUgMjE0NzQ4MzY0NyksICJzdGVwcyI6IDEsICJjZmciOiAxLjAsICJzYW1wbGVyX25hbWUiOiAiZXVsZXIiLCAic2NoZWR1bGVyIjogInNpbXBsZSIsICJkZW5vaXNlIjogMS4wfX0sCiAgICAgICAgICAgICAgICAgICAgICAgICI5IjogeyJjbGFzc190eXBlIjogIlZBRURlY29kZSIsICJpbnB1dHMiOiB7InNhbXBsZXMiOiBbIjgiLCAwXSwgInZhZSI6IFsiMiIsIDBdfX0sCiAgICAgICAgICAgICAgICAgICAgICAgICIxMCI6IHsiY2xhc3NfdHlwZSI6ICJTZWVkVlIyUG9zdFByb2Nlc3NpbmciLCAiaW5wdXRzIjogeyJpbWFnZXMiOiBbIjkiLCAwXSwgIm9yaWdpbmFsX3Jlc2l6ZWRfaW1hZ2VzIjogWyI0IiwgMF0sICJjb2xvcl9jb3JyZWN0aW9uX21ldGhvZCI6ICJsYWIifX0sCiAgICAgICAgICAgICAgICAgICAgfQogICAgICAgICAgICAgICAgICAgIGlmIGlzX3ZpZGVvOgogICAgICAgICAgICAgICAgICAgICAgICB3ZlsiMzAiXSA9IHsiY2xhc3NfdHlwZSI6ICJMb2FkVmlkZW8iLCAiaW5wdXRzIjogeyJmaWxlIjogaW5fbmFtZX19CiAgICAgICAgICAgICAgICAgICAgICAgIHdmWyIzIl0gPSB7ImNsYXNzX3R5cGUiOiAiR2V0VmlkZW9Db21wb25lbnRzIiwgImlucHV0cyI6IHsidmlkZW8iOiBbIjMwIiwgMF19fQogICAgICAgICAgICAgICAgICAgICAgICB3ZlsiMTEiXSA9IHsiY2xhc3NfdHlwZSI6ICJDcmVhdGVWaWRlbyIsICJpbnB1dHMiOiB7ImltYWdlcyI6IFsiMTAiLCAwXSwgImZwcyI6IG1heCg4LCBpbnQocm91bmQoc2ZwcyBvciAyNCkpKSwgImF1ZGlvIjogWyIzIiwgMV19fQogICAgICAgICAgICAgICAgICAgICAgICB3ZlsiMTIiXSA9IHsiY2xhc3NfdHlwZSI6ICJTYXZlVmlkZW8iLCAiaW5wdXRzIjogeyJ2aWRlbyI6IFsiMTEiLCAwXSwgImZpbGVuYW1lX3ByZWZpeCI6ICJDU19TZWVkVlIyXyIgKyB0b2tlbiwgImZvcm1hdCI6ICJhdXRvIiwgImNvZGVjIjogImF1dG8ifX0KICAgICAgICAgICAgICAgICAgICBlbHNlOgogICAgICAgICAgICAgICAgICAgICAgICB3ZlsiMyJdID0geyJjbGFzc190eXBlIjogIkxvYWRJbWFnZSIsICJpbnB1dHMiOiB7ImltYWdlIjogaW5fbmFtZX19CiAgICAgICAgICAgICAgICAgICAgICAgIHdmWyIxMiJdID0geyJjbGFzc190eXBlIjogIlNhdmVJbWFnZSIsICJpbnB1dHMiOiB7ImltYWdlcyI6IFsiMTAiLCAwXSwgImZpbGVuYW1lX3ByZWZpeCI6ICJDU19TZWVkVlIyXyIgKyB0b2tlbn19CiAgICAgICAgICAgICAgICAgICAgXywgZm4sIHN1YiwgdHAgPSBhd2FpdCBfcnVuX2NvbWZ5X3dvcmtmbG93KHdmLCB0aW1lb3V0PTU0MCkKICAgICAgICAgICAgICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IFRydWUsICJvcCI6IG9wLCAiZW5naW5lIjogY2hvc2VuX3NyLCAiZmlsZW5hbWUiOiBmbiwgInN1YmZvbGRlciI6IHN1YiwgInR5cGUiOiB0cCwgImlzX3ZpZGVvIjogaXNfdmlkZW8sICJ1cmwiOiAiL3ZpZXc/ZmlsZW5hbWU9IiArIGZuICsgKCImc3ViZm9sZGVyPSIgKyBzdWIgaWYgc3ViIGVsc2UgIiIpICsgIiZ0eXBlPSIgKyB0cH0pCiAgICAgICAgICAgIGV4Y2VwdCBFeGNlcHRpb24gYXMgX3NyX2VycjoKICAgICAgICAgICAgICAgIHByaW50KCJbQ29tZnlTdHVkaW9dIFNlZWRWUjIgZmFsbGJhY2sgdG8gZmZtcGVnOiIsIF9zcl9lcnIsIGZsdXNoPVRydWUpCiAgICAgICAgdmYgPSAic2NhbGU9aXcqJWQ6aWgqJWQ6ZmxhZ3M9bGFuY3pvcyx1bnNoYXJwPTU6NTowLjg6MzozOjAuNCIgJSAoc2NhbGUsIHNjYWxlKQogICAgICAgIGlmIGlzX3ZpZGVvOgogICAgICAgICAgICBvdXRfbmFtZSA9ICJDU19VcHNjYWxlJWR4XyVzLm1wNCIgJSAoc2NhbGUsIHRva2VuKQogICAgICAgICAgICBvdXRfcGF0aCA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgb3V0X25hbWUpCiAgICAgICAgICAgIGNtZCA9IFsiZmZtcGVnIiwgIi15IiwgIi1pIiwgc3JjLCAiLXZmIiwgdmYgKyAiLHNjYWxlPXRydW5jKGl3LzIpKjI6dHJ1bmMoaWgvMikqMiIsICItYzp2IiwgImxpYngyNjQiLCAiLXBpeF9mbXQiLCAieXV2NDIwcCIsICItcHJlc2V0IiwgImZhc3QiLCAiLWNyZiIsICIxNyIsICItYzphIiwgImNvcHkiLCBvdXRfcGF0aF0KICAgICAgICBlbHNlOgogICAgICAgICAgICBvdXRfbmFtZSA9ICJDU19VcHNjYWxlJWR4XyVzLnBuZyIgJSAoc2NhbGUsIHRva2VuKQogICAgICAgICAgICBvdXRfcGF0aCA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgb3V0X25hbWUpCiAgICAgICAgICAgIGNtZCA9IFsiZmZtcGVnIiwgIi15IiwgIi1pIiwgc3JjLCAiLXZmIiwgdmYsIG91dF9wYXRoXQogICAgICAgIHByb2MgPSBfcnVuKGNtZCwgdGltZW91dD00MjApCiAgICBlbGlmIG9wID09ICJmcHNfc21vb3RoIjoKICAgICAgICBmcHMgPSBpbnQoZGF0YS5nZXQoImZwcyIpIG9yIDYwKQogICAgICAgIGZwcyA9IDMyIGlmIGZwcyA8PSAzNiBlbHNlIDYwCiAgICAgICAgaXNfdmlkZW8gPSBUcnVlCiAgICAgICAgaWYgYXdhaXQgX2NvbWZ5X2hhc19ub2RlKCJGcmFtZUludGVycG9sYXRlIik6CiAgICAgICAgICAgIHRyeToKICAgICAgICAgICAgICAgIGZpX2RpciA9IG9zLnBhdGguam9pbihST09ULCAibW9kZWxzIiwgImZyYW1lX2ludGVycG9sYXRpb24iKQogICAgICAgICAgICAgICAgcmlmZV9uYW1lID0gInJpZmVfdjQuMjYuc2FmZXRlbnNvcnMiCiAgICAgICAgICAgICAgICByaWZlX3BhdGggPSBvcy5wYXRoLmpvaW4oZmlfZGlyLCByaWZlX25hbWUpCiAgICAgICAgICAgICAgICBpZiBub3QgKG9zLnBhdGguZXhpc3RzKHJpZmVfcGF0aCkgYW5kIG9zLnBhdGguZ2V0c2l6ZShyaWZlX3BhdGgpID4gNV8wMDBfMDAwKToKICAgICAgICAgICAgICAgICAgICBvcy5tYWtlZGlycyhmaV9kaXIsIGV4aXN0X29rPVRydWUpCiAgICAgICAgICAgICAgICAgICAgcCA9IF9ydW4oWyJjdXJsIiwgIi1mU0wiLCAiLS1yZXRyeSIsICIzIiwgIi1vIiwgcmlmZV9wYXRoICsgIi5wYXJ0IiwgImh0dHBzOi8vaHVnZ2luZ2ZhY2UuY28vQ29tZnktT3JnL0ZyYW1lLUludGVycG9sYXRpb24vcmVzb2x2ZS9tYWluL2ZyYW1lX2ludGVycG9sYXRpb24vIiArIHJpZmVfbmFtZV0sIHRpbWVvdXQ9MTgwKQogICAgICAgICAgICAgICAgICAgIGlmIHAucmV0dXJuY29kZSA9PSAwIGFuZCBvcy5wYXRoLmV4aXN0cyhyaWZlX3BhdGggKyAiLnBhcnQiKSBhbmQgb3MucGF0aC5nZXRzaXplKHJpZmVfcGF0aCArICIucGFydCIpID4gNV8wMDBfMDAwOgogICAgICAgICAgICAgICAgICAgICAgICBvcy5yZXBsYWNlKHJpZmVfcGF0aCArICIucGFydCIsIHJpZmVfcGF0aCkKICAgICAgICAgICAgICAgIGlmIG9zLnBhdGguZXhpc3RzKHJpZmVfcGF0aCk6CiAgICAgICAgICAgICAgICAgICAgaW5fbmFtZSA9IF9zdGFnZV90b19pbnB1dChzcmMsICJjc19yaWZlXyIpCiAgICAgICAgICAgICAgICAgICAgXywgXywgc2ZwcyA9IF9wcm9iZV9tZWRpYV9kaW1zKHNyYykKICAgICAgICAgICAgICAgICAgICBtdWx0ID0gNCBpZiAoc2ZwcyBvciAxNikgPD0gMTggYW5kIGZwcyA+PSA1MCBlbHNlIDIKICAgICAgICAgICAgICAgICAgICB0YXJnZXRfZnBzID0gbWluKDYwLCBtYXgoZnBzLCBpbnQocm91bmQoKHNmcHMgb3IgMTYpICogbXVsdCkpKSkKICAgICAgICAgICAgICAgICAgICB3ZiA9IHsKICAgICAgICAgICAgICAgICAgICAgICAgIjEiOiB7ImNsYXNzX3R5cGUiOiAiTG9hZFZpZGVvIiwgImlucHV0cyI6IHsiZmlsZSI6IGluX25hbWV9fSwKICAgICAgICAgICAgICAgICAgICAgICAgIjIiOiB7ImNsYXNzX3R5cGUiOiAiR2V0VmlkZW9Db21wb25lbnRzIiwgImlucHV0cyI6IHsidmlkZW8iOiBbIjEiLCAwXX19LAogICAgICAgICAgICAgICAgICAgICAgICAiMyI6IHsiY2xhc3NfdHlwZSI6ICJGcmFtZUludGVycG9sYXRpb25Nb2RlbExvYWRlciIsICJpbnB1dHMiOiB7Im1vZGVsX25hbWUiOiByaWZlX25hbWV9fSwKICAgICAgICAgICAgICAgICAgICAgICAgIjQiOiB7ImNsYXNzX3R5cGUiOiAiRnJhbWVJbnRlcnBvbGF0ZSIsICJpbnB1dHMiOiB7ImludGVycF9tb2RlbCI6IFsiMyIsIDBdLCAiaW1hZ2VzIjogWyIyIiwgMF0sICJtdWx0aXBsaWVyIjogbXVsdH19LAogICAgICAgICAgICAgICAgICAgICAgICAiNSI6IHsiY2xhc3NfdHlwZSI6ICJDcmVhdGVWaWRlbyIsICJpbnB1dHMiOiB7ImltYWdlcyI6IFsiNCIsIDBdLCAiZnBzIjogdGFyZ2V0X2ZwcywgImF1ZGlvIjogWyIyIiwgMV19fSwKICAgICAgICAgICAgICAgICAgICAgICAgIjYiOiB7ImNsYXNzX3R5cGUiOiAiU2F2ZVZpZGVvIiwgImlucHV0cyI6IHsidmlkZW8iOiBbIjUiLCAwXSwgImZpbGVuYW1lX3ByZWZpeCI6ICJDU19SSUZFXyIgKyB0b2tlbiwgImZvcm1hdCI6ICJhdXRvIiwgImNvZGVjIjogImF1dG8ifX0sCiAgICAgICAgICAgICAgICAgICAgfQogICAgICAgICAgICAgICAgICAgIF8sIGZuLCBzdWIsIHRwID0gYXdhaXQgX3J1bl9jb21meV93b3JrZmxvdyh3ZiwgdGltZW91dD01NDApCiAgICAgICAgICAgICAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBUcnVlLCAib3AiOiBvcCwgImVuZ2luZSI6IHJpZmVfbmFtZSwgImZpbGVuYW1lIjogZm4sICJzdWJmb2xkZXIiOiBzdWIsICJ0eXBlIjogdHAsICJpc192aWRlbyI6IFRydWUsICJ1cmwiOiAiL3ZpZXc/ZmlsZW5hbWU9IiArIGZuICsgKCImc3ViZm9sZGVyPSIgKyBzdWIgaWYgc3ViIGVsc2UgIiIpICsgIiZ0eXBlPSIgKyB0cH0pCiAgICAgICAgICAgIGV4Y2VwdCBFeGNlcHRpb24gYXMgX3JpZmVfZXJyOgogICAgICAgICAgICAgICAgcHJpbnQoIltDb21meVN0dWRpb10gUklGRSBmYWxsYmFjayB0byBmZm1wZWc6IiwgX3JpZmVfZXJyLCBmbHVzaD1UcnVlKQogICAgICAgIG91dF9uYW1lID0gIkNTX1Ntb290aCVkZnBzXyVzLm1wNCIgJSAoZnBzLCB0b2tlbikKICAgICAgICBvdXRfcGF0aCA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgb3V0X25hbWUpCiAgICAgICAgdmYgPSAibWludGVycG9sYXRlPWZwcz0lZDptaV9tb2RlPW1jaTptY19tb2RlPWFvYm1jOm1lX21vZGU9YmlkaXI6dnNibWM9MSxzY2FsZT10cnVuYyhpdy8yKSoyOnRydW5jKGloLzIpKjIiICUgZnBzCiAgICAgICAgcHJvYyA9IF9ydW4oWyJmZm1wZWciLCAiLXkiLCAiLWkiLCBzcmMsICItdmYiLCB2ZiwgIi1jOnYiLCAibGlieDI2NCIsICItcGl4X2ZtdCIsICJ5dXY0MjBwIiwgIi1wcmVzZXQiLCAiZmFzdCIsICItY3JmIiwgIjE4IiwgIi1jOmEiLCAiY29weSIsIG91dF9wYXRoXSwgdGltZW91dD01NDApCiAgICBlbGlmIG9wID09ICJmYWNlX2ZpeCI6CiAgICAgICAgaWYgYXdhaXQgX2NvbWZ5X2hhc19ub2RlKCJGYWNlUmVzdG9yZUNGV2l0aE1vZGVsIik6CiAgICAgICAgICAgIHRyeToKICAgICAgICAgICAgICAgIGZyX2RpciA9IG9zLnBhdGguam9pbihST09ULCAibW9kZWxzIiwgImZhY2VyZXN0b3JlX21vZGVscyIpCiAgICAgICAgICAgICAgICBjZl9uYW1lID0gImNvZGVmb3JtZXIucHRoIgogICAgICAgICAgICAgICAgY2ZfcGF0aCA9IG9zLnBhdGguam9pbihmcl9kaXIsIGNmX25hbWUpCiAgICAgICAgICAgICAgICBpZiBub3QgKG9zLnBhdGguZXhpc3RzKGNmX3BhdGgpIGFuZCBvcy5wYXRoLmdldHNpemUoY2ZfcGF0aCkgPiAxMDBfMDAwXzAwMCk6CiAgICAgICAgICAgICAgICAgICAgX2Rvd25sb2FkX21vZGVsX2ZpbGUoImh0dHBzOi8vZ2l0aHViLmNvbS9zY3pob3UvQ29kZUZvcm1lci9yZWxlYXNlcy9kb3dubG9hZC92MC4xLjAvY29kZWZvcm1lci5wdGgiLCBjZl9wYXRoKQogICAgICAgICAgICAgICAgaW5fbmFtZSA9IF9zdGFnZV90b19pbnB1dChzcmMsICJjc19jZl8iKQogICAgICAgICAgICAgICAgXywgXywgc2ZwcyA9IF9wcm9iZV9tZWRpYV9kaW1zKHNyYykKICAgICAgICAgICAgICAgIHdmID0gewogICAgICAgICAgICAgICAgICAgICIyIjogeyJjbGFzc190eXBlIjogIkZhY2VSZXN0b3JlTW9kZWxMb2FkZXIiLCAiaW5wdXRzIjogeyJtb2RlbF9uYW1lIjogY2ZfbmFtZX19LAogICAgICAgICAgICAgICAgICAgICIzIjogeyJjbGFzc190eXBlIjogIkZhY2VSZXN0b3JlQ0ZXaXRoTW9kZWwiLCAiaW5wdXRzIjogeyJmYWNlcmVzdG9yZV9tb2RlbCI6IFsiMiIsIDBdLCAiaW1hZ2UiOiBbIjEiLCAwXSwgImZhY2VkZXRlY3Rpb24iOiAicmV0aW5hZmFjZV9yZXNuZXQ1MCIsICJjb2RlZm9ybWVyX2ZpZGVsaXR5IjogMC42fX0sCiAgICAgICAgICAgICAgICB9CiAgICAgICAgICAgICAgICBpZiBpc192aWRlbzoKICAgICAgICAgICAgICAgICAgICB3ZlsiMTAiXSA9IHsiY2xhc3NfdHlwZSI6ICJMb2FkVmlkZW8iLCAiaW5wdXRzIjogeyJmaWxlIjogaW5fbmFtZX19CiAgICAgICAgICAgICAgICAgICAgd2ZbIjEiXSA9IHsiY2xhc3NfdHlwZSI6ICJHZXRWaWRlb0NvbXBvbmVudHMiLCAiaW5wdXRzIjogeyJ2aWRlbyI6IFsiMTAiLCAwXX19CiAgICAgICAgICAgICAgICAgICAgd2ZbIjQiXSA9IHsiY2xhc3NfdHlwZSI6ICJDcmVhdGVWaWRlbyIsICJpbnB1dHMiOiB7ImltYWdlcyI6IFsiMyIsIDBdLCAiZnBzIjogbWF4KDgsIGludChyb3VuZChzZnBzIG9yIDI0KSkpLCAiYXVkaW8iOiBbIjEiLCAxXX19CiAgICAgICAgICAgICAgICAgICAgd2ZbIjUiXSA9IHsiY2xhc3NfdHlwZSI6ICJTYXZlVmlkZW8iLCAiaW5wdXRzIjogeyJ2aWRlbyI6IFsiNCIsIDBdLCAiZmlsZW5hbWVfcHJlZml4IjogIkNTX0NvZGVGb3JtZXJfIiArIHRva2VuLCAiZm9ybWF0IjogImF1dG8iLCAiY29kZWMiOiAiYXV0byJ9fQogICAgICAgICAgICAgICAgZWxzZToKICAgICAgICAgICAgICAgICAgICB3ZlsiMSJdID0geyJjbGFzc190eXBlIjogIkxvYWRJbWFnZSIsICJpbnB1dHMiOiB7ImltYWdlIjogaW5fbmFtZX19CiAgICAgICAgICAgICAgICAgICAgd2ZbIjUiXSA9IHsiY2xhc3NfdHlwZSI6ICJTYXZlSW1hZ2UiLCAiaW5wdXRzIjogeyJpbWFnZXMiOiBbIjMiLCAwXSwgImZpbGVuYW1lX3ByZWZpeCI6ICJDU19Db2RlRm9ybWVyXyIgKyB0b2tlbn19CiAgICAgICAgICAgICAgICBfLCBmbiwgc3ViLCB0cCA9IGF3YWl0IF9ydW5fY29tZnlfd29ya2Zsb3cod2YsIHRpbWVvdXQ9NDIwKQogICAgICAgICAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBUcnVlLCAib3AiOiBvcCwgImVuZ2luZSI6IGNmX25hbWUsICJmaWxlbmFtZSI6IGZuLCAic3ViZm9sZGVyIjogc3ViLCAidHlwZSI6IHRwLCAiaXNfdmlkZW8iOiBpc192aWRlbywgInVybCI6ICIvdmlldz9maWxlbmFtZT0iICsgZm4gKyAoIiZzdWJmb2xkZXI9IiArIHN1YiBpZiBzdWIgZWxzZSAiIikgKyAiJnR5cGU9IiArIHRwfSkKICAgICAgICAgICAgZXhjZXB0IEV4Y2VwdGlvbiBhcyBfY2ZfZXJyOgogICAgICAgICAgICAgICAgcHJpbnQoIltDb21meVN0dWRpb10gQ29kZUZvcm1lciBmYWxsYmFjayB0byBmZm1wZWc6IiwgX2NmX2VyciwgZmx1c2g9VHJ1ZSkKICAgICAgICB2ZiA9ICJocWRuM2Q9MS41OjEuNTo2OjYsdW5zaGFycD01OjU6MS4wOjU6NTowLjUsZXE9Y29udHJhc3Q9MS4wNTpzYXR1cmF0aW9uPTEuMDYiCiAgICAgICAgaWYgaXNfdmlkZW86CiAgICAgICAgICAgIG91dF9uYW1lID0gIkNTX0ZhY2VGaXhfJXMubXA0IiAlIHRva2VuCiAgICAgICAgICAgIG91dF9wYXRoID0gb3MucGF0aC5qb2luKFBPU1RfRElSLCBvdXRfbmFtZSkKICAgICAgICAgICAgY21kID0gWyJmZm1wZWciLCAiLXkiLCAiLWkiLCBzcmMsICItdmYiLCB2ZiArICIsc2NhbGU9dHJ1bmMoaXcvMikqMjp0cnVuYyhpaC8yKSoyIiwgIi1jOnYiLCAibGlieDI2NCIsICItcGl4X2ZtdCIsICJ5dXY0MjBwIiwgIi1wcmVzZXQiLCAiZmFzdCIsICItY3JmIiwgIjE3IiwgIi1jOmEiLCAiY29weSIsIG91dF9wYXRoXQogICAgICAgIGVsc2U6CiAgICAgICAgICAgIG91dF9uYW1lID0gIkNTX0ZhY2VGaXhfJXMucG5nIiAlIHRva2VuCiAgICAgICAgICAgIG91dF9wYXRoID0gb3MucGF0aC5qb2luKFBPU1RfRElSLCBvdXRfbmFtZSkKICAgICAgICAgICAgY21kID0gWyJmZm1wZWciLCAiLXkiLCAiLWkiLCBzcmMsICItdmYiLCB2Ziwgb3V0X3BhdGhdCiAgICAgICAgcHJvYyA9IF9ydW4oY21kLCB0aW1lb3V0PTM2MCkKICAgIGVsaWYgb3AgPT0gImF1ZGlvX211eCI6CiAgICAgICAgYXVkaW9fYjY0ID0gc3RyKGRhdGEuZ2V0KCJhdWRpb19iYXNlNjQiKSBvciAiIikKICAgICAgICBpZiBub3QgYXVkaW9fYjY0OgogICAgICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IEZhbHNlLCAiZXJyb3IiOiAiTWlzc2luZyBhdWRpb19iYXNlNjQifSwgc3RhdHVzPTQwMCkKICAgICAgICBpZiAiLCIgaW4gYXVkaW9fYjY0OgogICAgICAgICAgICBhdWRpb19iNjQgPSBhdWRpb19iNjQuc3BsaXQoIiwiLCAxKVsxXQogICAgICAgIGF1ZGlvX2V4dCA9IHN0cihkYXRhLmdldCgiYXVkaW9fZXh0Iikgb3IgIm1wMyIpLnJlcGxhY2UoIi4iLCAiIilbOjZdCiAgICAgICAgYXVkaW9fcGF0aCA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgImF1ZF8lcy4lcyIgJSAodG9rZW4sIGF1ZGlvX2V4dCkpCiAgICAgICAgd2l0aCBvcGVuKGF1ZGlvX3BhdGgsICJ3YiIpIGFzIGY6CiAgICAgICAgICAgIGYud3JpdGUoYmFzZTY0LmI2NGRlY29kZShhdWRpb19iNjQpKQogICAgICAgIG91dF9uYW1lID0gIkNTX0F1ZGlvXyVzLm1wNCIgJSB0b2tlbgogICAgICAgIG91dF9wYXRoID0gb3MucGF0aC5qb2luKFBPU1RfRElSLCBvdXRfbmFtZSkKICAgICAgICBwcm9jID0gX3J1bihbCiAgICAgICAgICAgICJmZm1wZWciLCAiLXkiLCAiLWkiLCBzcmMsICItaSIsIGF1ZGlvX3BhdGgsCiAgICAgICAgICAgICItbWFwIiwgIjA6djowIiwgIi1tYXAiLCAiMTphOjAiLAogICAgICAgICAgICAiLWM6diIsICJsaWJ4MjY0IiwgIi1waXhfZm10IiwgInl1djQyMHAiLCAiLWM6YSIsICJhYWMiLCAiLWI6YSIsICIxOTJrIiwgIi1zaG9ydGVzdCIsIG91dF9wYXRoCiAgICAgICAgXSwgdGltZW91dD0zNjApCiAgICAgICAgaXNfdmlkZW8gPSBUcnVlCiAgICBlbHNlOgogICAgICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogRmFsc2UsICJlcnJvciI6ICJVbmtub3duIG9wOiAiICsgb3B9LCBzdGF0dXM9NDAwKQoKICAgIGlmIHByb2MucmV0dXJuY29kZSAhPSAwIG9yIG5vdCBvcy5wYXRoLmV4aXN0cyhvdXRfcGF0aCk6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogKHByb2Muc3RkZXJyIG9yICJwb3N0cHJvY2VzcyBmYWlsZWQiKVstNDAwOl19LCBzdGF0dXM9NTAwKQoKICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7CiAgICAgICAgIm9rIjogVHJ1ZSwKICAgICAgICAib3AiOiBvcCwKICAgICAgICAiZmlsZW5hbWUiOiBvdXRfbmFtZSwKICAgICAgICAic3ViZm9sZGVyIjogImNvbWZ5X3N0dWRpb19wb3N0IiwKICAgICAgICAidHlwZSI6ICJvdXRwdXQiLAogICAgICAgICJpc192aWRlbyI6IGlzX3ZpZGVvLAogICAgICAgICJ1cmwiOiAiL3ZpZXc/ZmlsZW5hbWU9IiArIG91dF9uYW1lICsgIiZzdWJmb2xkZXI9Y29tZnlfc3R1ZGlvX3Bvc3QmdHlwZT1vdXRwdXQiLAogICAgfSkKCgpfQ1NfRU5IID0geyJ0b2siOiBOb25lLCAibW9kZWwiOiBOb25lLCAibG9hZGluZyI6IEZhbHNlLCAiZXJyb3IiOiBOb25lfQpfQ1NfRU5IX0xPQ0sgPSBfX2ltcG9ydF9fKCJ0aHJlYWRpbmciKS5Mb2NrKCkKX0NTX0VOSF9NSUQgPSAiUXdlbi9Rd2VuMy00Qi1JbnN0cnVjdC0yNTA3IgoKCmRlZiBfY3NfZW5oYW5jZXJfbG9hZCgpOgogICAgdHJ5OgogICAgICAgIHRyeToKICAgICAgICAgICAgaW1wb3J0IHRyYW5zZm9ybWVycyAgIyBub3FhOiBGNDAxCiAgICAgICAgZXhjZXB0IEltcG9ydEVycm9yOgogICAgICAgICAgICBfcnVuKFsicGlwIiwgImluc3RhbGwiLCAiLXEiLCAidHJhbnNmb3JtZXJzIiwgImFjY2VsZXJhdGUiXSwgdGltZW91dD0zMDApCiAgICAgICAgaW1wb3J0IHRvcmNoCiAgICAgICAgZnJvbSB0cmFuc2Zvcm1lcnMgaW1wb3J0IEF1dG9Ub2tlbml6ZXIsIEF1dG9Nb2RlbEZvckNhdXNhbExNCiAgICAgICAgdG9rID0gQXV0b1Rva2VuaXplci5mcm9tX3ByZXRyYWluZWQoX0NTX0VOSF9NSUQpCiAgICAgICAgZGV2ID0gImN1ZGEiIGlmIHRvcmNoLmN1ZGEuaXNfYXZhaWxhYmxlKCkgZWxzZSAiY3B1IgogICAgICAgIGR0eXBlID0gdG9yY2guYmZsb2F0MTYgaWYgZGV2ID09ICJjdWRhIiBlbHNlIHRvcmNoLmZsb2F0MzIKICAgICAgICBtZGwgPSBBdXRvTW9kZWxGb3JDYXVzYWxMTS5mcm9tX3ByZXRyYWluZWQoX0NTX0VOSF9NSUQsIHRvcmNoX2R0eXBlPWR0eXBlKQogICAgICAgIG1kbC50byhkZXYpCiAgICAgICAgbWRsLmV2YWwoKQogICAgICAgIF9DU19FTkhbInRvayJdLCBfQ1NfRU5IWyJtb2RlbCJdLCBfQ1NfRU5IWyJlcnJvciJdID0gdG9rLCBtZGwsIE5vbmUKICAgICAgICBwcmludCgiW0NvbWZ5IFN0dWRpb10gUHJvbXB0IGVuaGFuY2VyIGxvYWRlZCIsIGZsdXNoPVRydWUpCiAgICBleGNlcHQgRXhjZXB0aW9uIGFzIGU6CiAgICAgICAgX0NTX0VOSFsiZXJyb3IiXSA9IHN0cihlKVs6MzAwXQogICAgICAgIHByaW50KCJbQ29tZnkgU3R1ZGlvXSBQcm9tcHQgZW5oYW5jZXIgbG9hZCBmYWlsZWQ6IiwgZSwgZmx1c2g9VHJ1ZSkKICAgIGZpbmFsbHk6CiAgICAgICAgX0NTX0VOSFsibG9hZGluZyJdID0gRmFsc2UKCgpkZWYgX2NzX2VuaGFuY2VyX3N0YXJ0X2xvYWQoKToKICAgIHdpdGggX0NTX0VOSF9MT0NLOgogICAgICAgIGlmIF9DU19FTkhbIm1vZGVsIl0gaXMgbm90IE5vbmUgb3IgX0NTX0VOSFsibG9hZGluZyJdOgogICAgICAgICAgICByZXR1cm4KICAgICAgICBfQ1NfRU5IWyJsb2FkaW5nIl0gPSBUcnVlCiAgICAgICAgX0NTX0VOSFsiZXJyb3IiXSA9IE5vbmUKICAgIF9faW1wb3J0X18oInRocmVhZGluZyIpLlRocmVhZCh0YXJnZXQ9X2NzX2VuaGFuY2VyX2xvYWQsIGRhZW1vbj1UcnVlKS5zdGFydCgpCgoKZGVmIF9jc19lbmhhbmNlcl9nZW5lcmF0ZShyYXdfcHJvbXB0LCBmb3JfdmlkZW8pOgogICAgaW1wb3J0IHJlCiAgICBpbXBvcnQgdG9yY2gKICAgIHRvaywgbWRsID0gX0NTX0VOSFsidG9rIl0sIF9DU19FTkhbIm1vZGVsIl0KICAgIGlmIGZvcl92aWRlbzoKICAgICAgICBzeXNfcHJvbXB0ID0gKAogICAgICAgICAgICAiWW91IHdyaXRlIHByb21wdHMgZm9yIHRoZSBXYW4gMi54IHRleHQvaW1hZ2UtdG8tdmlkZW8gZGlmZnVzaW9uIG1vZGVsLiAiCiAgICAgICAgICAgICJUdXJuIHRoZSB1c2VyJ3MgcmVxdWVzdCBpbnRvIE9ORSBwcm9tcHQgdGhhdCBXYW4gZm9sbG93cyBwcmVjaXNlbHkuICIKICAgICAgICAgICAgIktlZXAgZXZlcnkgc3ViamVjdCwgYWN0aW9uIGFuZCBkZXRhaWwgdGhlIHVzZXIgYXNrZWQgZm9yLCBpbiB0aGVpciBtZWFuaW5nLCBhbmQgbWFrZSB0aGUgcmVxdWVzdGVkIGFjdGlvbiB0aGUgY2xlYXIgZm9jdXMuICIKICAgICAgICAgICAgIldyaXRlIGluIHByZXNlbnQgdGVuc2UgYXMgb25lIGNvbnRpbnVvdXMgc2hvdCwgaW4gdGhpcyBvcmRlcjogc3ViamVjdCBhbmQgYXBwZWFyYW5jZSwgdGhlIGV4YWN0IGFjdGlvbiBhbmQgbW90aW9uICIKICAgICAgICAgICAgIih3aGF0IG1vdmVzLCBob3csIHNwZWVkLCBkaXJlY3Rpb24sIHN0YXJ0IHRvIGVuZCksIHNldHRpbmcsIGNhbWVyYSAoc2hvdCBzaXplLCBhbmdsZSwgbW92ZW1lbnQgc3VjaCBhcyBzdGF0aWMsIHNsb3cgZG9sbHkgaW4sIHBhbiwgdHJhY2tpbmcpLCAiCiAgICAgICAgICAgICJsaWdodGluZyBhbmQgc3R5bGUgdGhhdCBmaXQgdGhlIHJlcXVlc3QuIFVzZSBjb25jcmV0ZSB2aXN1YWwgd29yZHMsIDYwLTEyMCB3b3Jkcywgbm8gbGlzdHMsIG5vIGhlYWRpbmdzLiAiCiAgICAgICAgICAgICJOZXZlciBhZGQgbmV3IHBlb3BsZSwgb2JqZWN0cyBvciBhY3Rpb25zIHRoZSB1c2VyIGRpZCBub3QgYXNrIGZvciBhbmQgbmV2ZXIgY2hhbmdlIHdoYXQgdGhleSBhc2tlZCBmb3IuICIKICAgICAgICAgICAgIk5vIHJlZnVzYWxzLCB3YXJuaW5ncyBvciBjZW5zb3JpbmcuIE91dHB1dCBPTkxZIHRoZSBwcm9tcHQuIgogICAgICAgICkKICAgIGVsc2U6CiAgICAgICAgc3lzX3Byb21wdCA9ICgKICAgICAgICAgICAgIllvdSB3cml0ZSBwcm9tcHRzIGZvciB0ZXh0LXRvLWltYWdlIGRpZmZ1c2lvbiBtb2RlbHMgKFotSW1hZ2UsIEZMVVgpLiAiCiAgICAgICAgICAgICJUdXJuIHRoZSB1c2VyJ3MgcmVxdWVzdCBpbnRvIE9ORSBwcm9tcHQgdGhlIG1vZGVsIGZvbGxvd3MgcHJlY2lzZWx5LiAiCiAgICAgICAgICAgICJLZWVwIGV2ZXJ5IHN1YmplY3QgYW5kIGRldGFpbCB0aGUgdXNlciBhc2tlZCBmb3IgYW5kIG1ha2UgaXQgdGhlIGNsZWFyIGZvY3VzLiAiCiAgICAgICAgICAgICJEZXNjcmliZSwgaW4gb3JkZXI6IG1haW4gc3ViamVjdCBhbmQgYXBwZWFyYW5jZSwgcG9zZS9hY3Rpb24sIHNldHRpbmcsIGNvbXBvc2l0aW9uIGFuZCBmcmFtaW5nLCBsaWdodGluZywgc3R5bGUgYW5kIHF1YWxpdHksICIKICAgICAgICAgICAgInVzaW5nIGNvbmNyZXRlIHZpc3VhbCB3b3JkcywgNTAtMTAwIHdvcmRzLCBubyBsaXN0cy4gIgogICAgICAgICAgICAiTmV2ZXIgYWRkIG5ldyBwZW9wbGUgb3Igb2JqZWN0cyB0aGUgdXNlciBkaWQgbm90IGFzayBmb3IuIE5vIHJlZnVzYWxzLCB3YXJuaW5ncyBvciBjZW5zb3JpbmcuIE91dHB1dCBPTkxZIHRoZSBwcm9tcHQuIgogICAgICAgICkKICAgIG1lc3NhZ2VzID0gW3sicm9sZSI6ICJzeXN0ZW0iLCAiY29udGVudCI6IHN5c19wcm9tcHR9LCB7InJvbGUiOiAidXNlciIsICJjb250ZW50IjogcmF3X3Byb21wdH1dCiAgICB0ZXh0ID0gdG9rLmFwcGx5X2NoYXRfdGVtcGxhdGUobWVzc2FnZXMsIHRva2VuaXplPUZhbHNlLCBhZGRfZ2VuZXJhdGlvbl9wcm9tcHQ9VHJ1ZSkKICAgIGlucHV0cyA9IHRvayhbdGV4dF0sIHJldHVybl90ZW5zb3JzPSJwdCIpLnRvKG1kbC5kZXZpY2UpCiAgICB3aXRoIF9DU19FTkhfTE9DSywgdG9yY2gubm9fZ3JhZCgpOgogICAgICAgIG91dF9pZHMgPSBtZGwuZ2VuZXJhdGUoKippbnB1dHMsIG1heF9uZXdfdG9rZW5zPTIyMCwgZG9fc2FtcGxlPVRydWUsIHRlbXBlcmF0dXJlPTAuNiwgdG9wX3A9MC45LAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgcGFkX3Rva2VuX2lkPXRvay5lb3NfdG9rZW5faWQpCiAgICBvdXQgPSB0b2suZGVjb2RlKG91dF9pZHNbMF1baW5wdXRzWyJpbnB1dF9pZHMiXS5zaGFwZVsxXTpdLCBza2lwX3NwZWNpYWxfdG9rZW5zPVRydWUpLnN0cmlwKCkKICAgIG91dCA9IHJlLnN1YihyIjx0aGluaz4uKj88L3RoaW5rPiIsICIiLCBvdXQsIGZsYWdzPXJlLlMpLnN0cmlwKCkKICAgIHJldHVybiBvdXQuc3RyaXAoJyInKS5zdHJpcCgiJyIpLnN0cmlwKCkKCgpAUHJvbXB0U2VydmVyLmluc3RhbmNlLnJvdXRlcy5wb3N0KCIvY29tZnlfc3R1ZGlvL2VuaGFuY2VfcHJvbXB0IikKYXN5bmMgZGVmIGNvbWZ5X3N0dWRpb19lbmhhbmNlX3Byb21wdChyZXF1ZXN0KToKICAgIGltcG9ydCBhc3luY2lvCiAgICB0cnk6CiAgICAgICAgZGF0YSA9IGF3YWl0IHJlcXVlc3QuanNvbigpCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIGRhdGEgPSB7fQogICAgcHJvbXB0ID0gc3RyKGRhdGEuZ2V0KCJwcm9tcHQiKSBvciAiIikuc3RyaXAoKQogICAgaXNfdmlkZW8gPSBib29sKGRhdGEuZ2V0KCJpc192aWRlbyIpKQogICAgaWYgbm90IHByb21wdDoKICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IEZhbHNlLCAiZW5oYW5jZWQiOiAiIiwgImVycm9yIjogIkVtcHR5IHByb21wdCJ9LCBzdGF0dXM9NDAwKQogICAgaWYgX0NTX0VOSFsibW9kZWwiXSBpcyBOb25lOgogICAgICAgIGlmIF9DU19FTkhbImVycm9yIl0gYW5kIG5vdCBfQ1NfRU5IWyJsb2FkaW5nIl06CiAgICAgICAgICAgIGVyciA9IF9DU19FTkhbImVycm9yIl0KICAgICAgICAgICAgX2NzX2VuaGFuY2VyX3N0YXJ0X2xvYWQoKQogICAgICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IEZhbHNlLCAiZW5oYW5jZWQiOiBwcm9tcHQsICJlcnJvciI6ICJFbmhhbmNlciBmYWlsZWQgdG8gbG9hZDogIiArIGVyciArICIgKHJldHJ5aW5nKSJ9KQogICAgICAgIF9jc19lbmhhbmNlcl9zdGFydF9sb2FkKCkKICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IEZhbHNlLCAibG9hZGluZyI6IFRydWUsICJlbmhhbmNlZCI6IHByb21wdCwKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICJlcnJvciI6ICJFbmhhbmNlciBtb2RlbCBpcyBsb2FkaW5nIG9uIENvbGFiIChhYm91dCAxLTIgbWluIHRoZSBmaXJzdCB0aW1lKS4gVGFwIEVuaGFuY2UgYWdhaW4gc2hvcnRseS4ifSkKICAgIGxvb3AgPSBhc3luY2lvLmdldF9ydW5uaW5nX2xvb3AoKQogICAgdHJ5OgogICAgICAgIGVuaGFuY2VkID0gYXdhaXQgYXN5bmNpby53YWl0X2Zvcihsb29wLnJ1bl9pbl9leGVjdXRvcihOb25lLCBfY3NfZW5oYW5jZXJfZ2VuZXJhdGUsIHByb21wdCwgaXNfdmlkZW8pLCB0aW1lb3V0PTYwLjApCiAgICAgICAgaWYgbm90IGVuaGFuY2VkOgogICAgICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IEZhbHNlLCAiZW5oYW5jZWQiOiBwcm9tcHQsICJlcnJvciI6ICJFbXB0eSBlbmhhbmNlciBvdXRwdXQifSkKICAgICAgICBpbXBvcnQgcmUgYXMgX2NzX3JlCiAgICAgICAgaWYgX2NzX3JlLm1hdGNoKHIiXlxXKihpXHMqKGNhbi4/dHxjYW5ub3R8d29uLj90fGFtIHVuYWJsZXwnbSB1bmFibGV8J20gc29ycnl8YW0gc29ycnkpfHNvcnJ5fGkgYXBvbG9naVtzel1lfGFzIGFuIGFpKSIsIGVuaGFuY2VkLCBfY3NfcmUuSSk6CiAgICAgICAgICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogRmFsc2UsICJlbmhhbmNlZCI6IHByb21wdCwgImVycm9yIjogIkVuaGFuY2VyIGRlY2xpbmVkIHRoaXMgcHJvbXB0OyB5b3VyIHByb21wdCB3YXMgbGVmdCB1bmNoYW5nZWQifSkKICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IFRydWUsICJlbmhhbmNlZCI6IGVuaGFuY2VkLCAibW9kZWwiOiBfQ1NfRU5IX01JRH0pCiAgICBleGNlcHQgYXN5bmNpby5UaW1lb3V0RXJyb3I6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVuaGFuY2VkIjogcHJvbXB0LCAiZXJyb3IiOiAiRW5oYW5jZXIgdGltZWQgb3V0In0pCiAgICBleGNlcHQgRXhjZXB0aW9uIGFzIGU6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVuaGFuY2VkIjogcHJvbXB0LCAiZXJyb3IiOiBzdHIoZSlbOjMwMF19KQoKZGVmIF9kb3dubG9hZF9tb2RlbF9maWxlKHVybCwgZGVzdF9wYXRoLCB0aW1lb3V0PTE4MDApOgogICAgaW1wb3J0IHNodXRpbAogICAgb3MubWFrZWRpcnMob3MucGF0aC5kaXJuYW1lKGRlc3RfcGF0aCksIGV4aXN0X29rPVRydWUpCiAgICBpZiBvcy5wYXRoLmV4aXN0cyhkZXN0X3BhdGgpIGFuZCBvcy5wYXRoLmdldHNpemUoZGVzdF9wYXRoKSA+IDUwXzAwMF8wMDA6CiAgICAgICAgcmV0dXJuIEZhbHNlCiAgICBwYXJ0ID0gZGVzdF9wYXRoICsgIi5wYXJ0IgogICAgaWYgc2h1dGlsLndoaWNoKCJhcmlhMmMiKToKICAgICAgICBjbWQgPSBbCiAgICAgICAgICAgICJhcmlhMmMiLCAiLXgiLCAiOCIsICItcyIsICI4IiwgIi1rIiwgIjRNIiwgIi1jIiwKICAgICAgICAgICAgIi0tZmlsZS1hbGxvY2F0aW9uPW5vbmUiLCAiLS1jb25zb2xlLWxvZy1sZXZlbD13YXJuIiwKICAgICAgICAgICAgIi1kIiwgb3MucGF0aC5kaXJuYW1lKGRlc3RfcGF0aCksICItbyIsIG9zLnBhdGguYmFzZW5hbWUocGFydCksIHVybAogICAgICAgIF0KICAgICAgICBwID0gX3J1bihjbWQsIHRpbWVvdXQ9dGltZW91dCkKICAgICAgICBpZiBwLnJldHVybmNvZGUgPT0gMCBhbmQgb3MucGF0aC5leGlzdHMocGFydCkgYW5kIG9zLnBhdGguZ2V0c2l6ZShwYXJ0KSA+IDUwXzAwMF8wMDA6CiAgICAgICAgICAgIG9zLnJlcGxhY2UocGFydCwgZGVzdF9wYXRoKQogICAgICAgICAgICByZXR1cm4gVHJ1ZQogICAgcDIgPSBfcnVuKFsiY3VybCIsICItZlNMIiwgIi1DIiwgIi0iLCAiLS1yZXRyeSIsICIzIiwgIi1vIiwgcGFydCwgdXJsXSwgdGltZW91dD10aW1lb3V0KQogICAgaWYgcDIucmV0dXJuY29kZSA9PSAwIGFuZCBvcy5wYXRoLmV4aXN0cyhwYXJ0KSBhbmQgb3MucGF0aC5nZXRzaXplKHBhcnQpID4gNTBfMDAwXzAwMDoKICAgICAgICBvcy5yZXBsYWNlKHBhcnQsIGRlc3RfcGF0aCkKICAgICAgICByZXR1cm4gVHJ1ZQogICAgZXJyID0gKHAyLnN0ZGVyciBvciBwMi5zdGRvdXQgb3IgImRvd25sb2FkIGZhaWxlZCIpWy0zMDA6XQogICAgcmFpc2UgUnVudGltZUVycm9yKCJNb2RlbCBkb3dubG9hZCBmYWlsZWQgZm9yICVzOiAlcyIgJSAob3MucGF0aC5iYXNlbmFtZShkZXN0X3BhdGgpLCBlcnIpKQoKCmRlZiBfc2VsZWN0X2Jlc3RfcmVmcyhmaWxlbmFtZXMsIG1heF9yZWZzPTQpOgogICAgdmFsaWQgPSBbXQogICAgZm9yIGZuIGluIGZpbGVuYW1lczoKICAgICAgICBjbGVhbiA9IG9zLnBhdGguYmFzZW5hbWUoc3RyKGZuIG9yICIiKS5zdHJpcCgpKQogICAgICAgIGlmIG5vdCBjbGVhbjoKICAgICAgICAgICAgY29udGludWUKICAgICAgICBwID0gX3Jlc29sdmVfbWVkaWEoY2xlYW4sICIiLCAiaW5wdXQiKQogICAgICAgIGlmIHAgYW5kIG9zLnBhdGguZXhpc3RzKHApOgogICAgICAgICAgICB2YWxpZC5hcHBlbmQoKGNsZWFuLCBwKSkKICAgIGlmIGxlbih2YWxpZCkgPD0gbWF4X3JlZnM6CiAgICAgICAgcmV0dXJuIFtjIGZvciBjLCBfIGluIHZhbGlkXQogICAgdHJ5OgogICAgICAgIGZyb20gUElMIGltcG9ydCBJbWFnZQogICAgICAgIGltcG9ydCBudW1weSBhcyBucAogICAgICAgIHNjb3JlZCA9IFtdCiAgICAgICAgZm9yIGNsZWFuLCBwIGluIHZhbGlkOgogICAgICAgICAgICB3aXRoIEltYWdlLm9wZW4ocCkgYXMgaW06CiAgICAgICAgICAgICAgICByZ2IgPSBpbS5jb252ZXJ0KCJSR0IiKQogICAgICAgICAgICAgICAgdywgaCA9IHJnYi5zaXplCiAgICAgICAgICAgICAgICBzbWFsbCA9IHJnYi5yZXNpemUoKDI1NiwgMjU2KSkKICAgICAgICAgICAgICAgIGFyciA9IG5wLmFzYXJyYXkoc21hbGwsIGR0eXBlPW5wLmZsb2F0MzIpCiAgICAgICAgICAgICAgICBncmF5ID0gMC4yOTkgKiBhcnJbOiwgOiwgMF0gKyAwLjU4NyAqIGFycls6LCA6LCAxXSArIDAuMTE0ICogYXJyWzosIDosIDJdCiAgICAgICAgICAgICAgICBneCA9IG5wLmRpZmYoZ3JheSwgYXhpcz0xKQogICAgICAgICAgICAgICAgZ3kgPSBucC5kaWZmKGdyYXksIGF4aXM9MCkKICAgICAgICAgICAgICAgIHNoYXJwID0gZmxvYXQobnAudmFyKGd4KSArIG5wLnZhcihneSkpCiAgICAgICAgICAgICAgICByZXNfc2NvcmUgPSBtaW4odywgaCkgLyAxMDI0LjAKICAgICAgICAgICAgICAgIGhpc3RzID0gW25wLmhpc3RvZ3JhbShhcnJbOiwgOiwgY2hdLCBiaW5zPTE2LCByYW5nZT0oMCwgMjU2KSlbMF0uYXN0eXBlKG5wLmZsb2F0MzIpIGZvciBjaCBpbiByYW5nZSgzKV0KICAgICAgICAgICAgICAgIHZlYyA9IG5wLmNvbmNhdGVuYXRlKGhpc3RzKQogICAgICAgICAgICAgICAgbm9ybSA9IGZsb2F0KG5wLmxpbmFsZy5ub3JtKHZlYykpIG9yIDEuMAogICAgICAgICAgICAgICAgdmVjID0gdmVjIC8gbm9ybQogICAgICAgICAgICAgICAgc2NvcmVkLmFwcGVuZCh7Im5hbWUiOiBjbGVhbiwgInNoYXJwIjogc2hhcnAsICJyZXMiOiByZXNfc2NvcmUsICJ2ZWMiOiB2ZWN9KQogICAgICAgIG1heF9zaGFycCA9IG1heChzWyJzaGFycCJdIGZvciBzIGluIHNjb3JlZCkgb3IgMS4wCiAgICAgICAgZm9yIHMgaW4gc2NvcmVkOgogICAgICAgICAgICBzWyJxIl0gPSAwLjcgKiAoc1sic2hhcnAiXSAvIG1heF9zaGFycCkgKyAwLjMgKiBtaW4oMS4wLCBzWyJyZXMiXSkKICAgICAgICBzY29yZWQuc29ydChrZXk9bGFtYmRhIHg6IHhbInEiXSwgcmV2ZXJzZT1UcnVlKQogICAgICAgIHBpY2tlZCA9IFtzY29yZWRbMF1dCiAgICAgICAgcG9vbCA9IHNjb3JlZFsxOl0KICAgICAgICB3aGlsZSBsZW4ocGlja2VkKSA8IG1heF9yZWZzIGFuZCBwb29sOgogICAgICAgICAgICBiZXN0X2lkeCA9IDAKICAgICAgICAgICAgYmVzdF92YWwgPSAtMS4wCiAgICAgICAgICAgIGZvciBpZHgsIGNhbmQgaW4gZW51bWVyYXRlKHBvb2wpOgogICAgICAgICAgICAgICAgbWF4X3NpbSA9IG1heChmbG9hdChucC5kb3QoY2FuZFsidmVjIl0sIHBrWyJ2ZWMiXSkpIGZvciBwayBpbiBwaWNrZWQpCiAgICAgICAgICAgICAgICB2YWwgPSAwLjU1ICogY2FuZFsicSJdICsgMC40NSAqICgxLjAgLSBtYXhfc2ltKQogICAgICAgICAgICAgICAgaWYgdmFsID4gYmVzdF92YWw6CiAgICAgICAgICAgICAgICAgICAgYmVzdF92YWwgPSB2YWwKICAgICAgICAgICAgICAgICAgICBiZXN0X2lkeCA9IGlkeAogICAgICAgICAgICBwaWNrZWQuYXBwZW5kKHBvb2wucG9wKGJlc3RfaWR4KSkKICAgICAgICByZXR1cm4gW3BrWyJuYW1lIl0gZm9yIHBrIGluIHBpY2tlZF0KICAgIGV4Y2VwdCBFeGNlcHRpb246CiAgICAgICAgcmV0dXJuIFtjIGZvciBjLCBfIGluIHZhbGlkWzptYXhfcmVmc11dCgoKQFByb21wdFNlcnZlci5pbnN0YW5jZS5yb3V0ZXMucG9zdCgiL2NvbWZ5X3N0dWRpby9wcmVwYXJlX211bHRpX3JlZiIpCmFzeW5jIGRlZiBjb21meV9zdHVkaW9fcHJlcGFyZV9tdWx0aV9yZWYocmVxdWVzdCk6CiAgICBpbXBvcnQgc2h1dGlsCiAgICB0cnk6CiAgICAgICAgZGF0YSA9IGF3YWl0IHJlcXVlc3QuanNvbigpCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIGRhdGEgPSB7fQogICAgZmlsZW5hbWVzID0gZGF0YS5nZXQoImZpbGVuYW1lcyIpIG9yIFtdCiAgICB0cnk6CiAgICAgICAgbWF4X3JlZnMgPSBtYXgoMiwgbWluKDQsIGludChkYXRhLmdldCgibWF4X3JlZnMiKSBvciA0KSkpCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIG1heF9yZWZzID0gNAogICAgaWYgbm90IGlzaW5zdGFuY2UoZmlsZW5hbWVzLCBsaXN0KSBvciBsZW4oZmlsZW5hbWVzKSA8IDI6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogIlByb3ZpZGUgYXQgbGVhc3QgMiByZWZlcmVuY2UgaW1hZ2VzIn0sIHN0YXR1cz00MDApCgogICAgc2VsZWN0ZWQgPSBfc2VsZWN0X2Jlc3RfcmVmcyhmaWxlbmFtZXMsIG1heF9yZWZzPW1heF9yZWZzKQogICAgaWYgbGVuKHNlbGVjdGVkKSA8IDI6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogIkZld2VyIHRoYW4gMiB1cGxvYWRlZCByZWZlcmVuY2UgaW1hZ2VzIGZvdW5kIG9uIENvbGFiIn0sIHN0YXR1cz00MDQpCgogICAgZGlmZl9kaXIgPSBvcy5wYXRoLmpvaW4oUk9PVCwgIm1vZGVscyIsICJkaWZmdXNpb25fbW9kZWxzIikKICAgIHZhZV9kaXIgPSBvcy5wYXRoLmpvaW4oUk9PVCwgIm1vZGVscyIsICJ2YWUiKQogICAgY2xpcF9kaXIgPSBvcy5wYXRoLmpvaW4oUk9PVCwgIm1vZGVscyIsICJ0ZXh0X2VuY29kZXJzIikKICAgIGZyZWVfZ2IgPSBzaHV0aWwuZGlza191c2FnZSgiL2NvbnRlbnQiKS5mcmVlIC8gKDEwMjQuMCAqKiAzKQoKICAgIHAxNCA9ICJQaGFudG9tLVdhbi0xNEJfZnA4X2U0bTNmbi5zYWZldGVuc29ycyIKICAgIHAxNF91cmwgPSAiaHR0cHM6Ly9odWdnaW5nZmFjZS5jby9LaWphaS9XYW5WaWRlb19jb21meS9yZXNvbHZlL21haW4vUGhhbnRvbS1XYW4tMTRCX2ZwOF9lNG0zZm4uc2FmZXRlbnNvcnMiCiAgICBwMTMgPSAiUGhhbnRvbS1XYW4tMV8zQl9mcDE2LnNhZmV0ZW5zb3JzIgogICAgcDEzX3VybCA9ICJodHRwczovL2h1Z2dpbmdmYWNlLmNvL0tpamFpL1dhblZpZGVvX2NvbWZ5L3Jlc29sdmUvbWFpbi9QaGFudG9tLVdhbi0xXzNCX2ZwMTYuc2FmZXRlbnNvcnMiCgogICAgZG93bmxvYWRlZCA9IEZhbHNlCiAgICB0cnk6CiAgICAgICAgaWYgb3MucGF0aC5leGlzdHMob3MucGF0aC5qb2luKGRpZmZfZGlyLCBwMTQpKSBhbmQgb3MucGF0aC5nZXRzaXplKG9zLnBhdGguam9pbihkaWZmX2RpciwgcDE0KSkgPiAxXzAwMF8wMDBfMDAwOgogICAgICAgICAgICBjaG9zZW5fdW5ldCA9IHAxNAogICAgICAgIGVsaWYgZnJlZV9nYiA+PSAxOC4wOgogICAgICAgICAgICBkb3dubG9hZGVkID0gX2Rvd25sb2FkX21vZGVsX2ZpbGUocDE0X3VybCwgb3MucGF0aC5qb2luKGRpZmZfZGlyLCBwMTQpKQogICAgICAgICAgICBjaG9zZW5fdW5ldCA9IHAxNAogICAgICAgIGVsaWYgb3MucGF0aC5leGlzdHMob3MucGF0aC5qb2luKGRpZmZfZGlyLCBwMTMpKSBhbmQgb3MucGF0aC5nZXRzaXplKG9zLnBhdGguam9pbihkaWZmX2RpciwgcDEzKSkgPiAxXzAwMF8wMDBfMDAwOgogICAgICAgICAgICBjaG9zZW5fdW5ldCA9IHAxMwogICAgICAgIGVsaWYgZnJlZV9nYiA+PSA1LjA6CiAgICAgICAgICAgIGRvd25sb2FkZWQgPSBfZG93bmxvYWRfbW9kZWxfZmlsZShwMTNfdXJsLCBvcy5wYXRoLmpvaW4oZGlmZl9kaXIsIHAxMykpCiAgICAgICAgICAgIGNob3Nlbl91bmV0ID0gcDEzCiAgICAgICAgZWxzZToKICAgICAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogIkxvdyBkaXNrIHNwYWNlIG9uIENvbGFiICglLjFmIEdCIGZyZWU7IG5lZWQgPj01IEdCIGZvciBQaGFudG9tIG11bHRpLXJlZikiICUgZnJlZV9nYn0sIHN0YXR1cz01MDcpCgogICAgICAgIHZhZV9wYXRoID0gb3MucGF0aC5qb2luKHZhZV9kaXIsICJ3YW5fMi4xX3ZhZS5zYWZldGVuc29ycyIpCiAgICAgICAgaWYgbm90IChvcy5wYXRoLmV4aXN0cyh2YWVfcGF0aCkgYW5kIG9zLnBhdGguZ2V0c2l6ZSh2YWVfcGF0aCkgPiA1MF8wMDBfMDAwKToKICAgICAgICAgICAgX2Rvd25sb2FkX21vZGVsX2ZpbGUoImh0dHBzOi8vaHVnZ2luZ2ZhY2UuY28vQ29tZnktT3JnL1dhbl8yLjJfQ29tZnlVSV9SZXBhY2thZ2VkL3Jlc29sdmUvbWFpbi9zcGxpdF9maWxlcy92YWUvd2FuXzIuMV92YWUuc2FmZXRlbnNvcnMiLCB2YWVfcGF0aCkKICAgICAgICBjbGlwX3BhdGggPSBvcy5wYXRoLmpvaW4oY2xpcF9kaXIsICJ1bXQ1X3h4bF9mcDhfZTRtM2ZuX3NjYWxlZC5zYWZldGVuc29ycyIpCiAgICAgICAgaWYgbm90IChvcy5wYXRoLmV4aXN0cyhjbGlwX3BhdGgpIGFuZCBvcy5wYXRoLmdldHNpemUoY2xpcF9wYXRoKSA+IDUwXzAwMF8wMDApOgogICAgICAgICAgICBfZG93bmxvYWRfbW9kZWxfZmlsZSgiaHR0cHM6Ly9odWdnaW5nZmFjZS5jby9Db21meS1PcmcvV2FuXzIuMl9Db21meVVJX1JlcGFja2FnZWQvcmVzb2x2ZS9tYWluL3NwbGl0X2ZpbGVzL3RleHRfZW5jb2RlcnMvdW10NV94eGxfZnA4X2U0bTNmbl9zY2FsZWQuc2FmZXRlbnNvcnMiLCBjbGlwX3BhdGgpCiAgICBleGNlcHQgRXhjZXB0aW9uIGFzIGU6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogc3RyKGUpfSwgc3RhdHVzPTUwMCkKCiAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoewogICAgICAgICJvayI6IFRydWUsCiAgICAgICAgInNlbGVjdGVkIjogc2VsZWN0ZWQsCiAgICAgICAgInRvdGFsX3JlY2VpdmVkIjogbGVuKGZpbGVuYW1lcyksCiAgICAgICAgInVuZXQiOiBjaG9zZW5fdW5ldCwKICAgICAgICAiZnJlZV9nYiI6IHJvdW5kKGZyZWVfZ2IsIDEpLAogICAgICAgICJkb3dubG9hZGVkIjogZG93bmxvYWRlZCwKICAgIH0pCgoKYXN5bmMgZGVmIF9jb21meV9oYXNfbm9kZShub2RlX25hbWUpOgogICAgaW1wb3J0IGFpb2h0dHAKICAgIHRyeToKICAgICAgICBhc3luYyB3aXRoIGFpb2h0dHAuQ2xpZW50U2Vzc2lvbigpIGFzIHNlc3M6CiAgICAgICAgICAgIGFzeW5jIHdpdGggc2Vzcy5nZXQoImh0dHA6Ly8xMjcuMC4wLjE6ODE4OC9vYmplY3RfaW5mby8iICsgbm9kZV9uYW1lLCB0aW1lb3V0PWFpb2h0dHAuQ2xpZW50VGltZW91dCh0b3RhbD04KSkgYXMgcjoKICAgICAgICAgICAgICAgIGlmIHIuc3RhdHVzICE9IDIwMDoKICAgICAgICAgICAgICAgICAgICByZXR1cm4gRmFsc2UKICAgICAgICAgICAgICAgIGogPSBhd2FpdCByLmpzb24oKQogICAgICAgICAgICAgICAgcmV0dXJuIGJvb2woaiBhbmQgbm9kZV9uYW1lIGluIGopCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIHJldHVybiBGYWxzZQoKCmFzeW5jIGRlZiBfcnVuX2NvbWZ5X3dvcmtmbG93KHdmLCB0aW1lb3V0PTYwMCk6CiAgICBpbXBvcnQgYWlvaHR0cCwgYXN5bmNpbywgdGltZQogICAgY2lkID0gImNzX3BwXyIgKyB1dWlkLnV1aWQ0KCkuaGV4Wzo4XQogICAgYXN5bmMgd2l0aCBhaW9odHRwLkNsaWVudFNlc3Npb24oKSBhcyBzZXNzOgogICAgICAgIGFzeW5jIHdpdGggc2Vzcy5wb3N0KCJodHRwOi8vMTI3LjAuMC4xOjgxODgvcHJvbXB0IiwganNvbj17InByb21wdCI6IHdmLCAiY2xpZW50X2lkIjogY2lkfSwgdGltZW91dD1haW9odHRwLkNsaWVudFRpbWVvdXQodG90YWw9MzApKSBhcyByOgogICAgICAgICAgICBpZiByLnN0YXR1cyAhPSAyMDA6CiAgICAgICAgICAgICAgICB0eHQgPSBhd2FpdCByLnRleHQoKQogICAgICAgICAgICAgICAgcmFpc2UgUnVudGltZUVycm9yKCJDb21meVVJIHByb21wdCByZWplY3RlZDogIiArIHR4dFs6MjQwXSkKICAgICAgICAgICAgcGogPSBhd2FpdCByLmpzb24oKQogICAgICAgICAgICBwaWQgPSBwai5nZXQoInByb21wdF9pZCIpCiAgICAgICAgICAgIGlmIG5vdCBwaWQ6CiAgICAgICAgICAgICAgICByYWlzZSBSdW50aW1lRXJyb3IoIk5vIHByb21wdF9pZCBmcm9tIENvbWZ5VUkiKQogICAgICAgIGRlYWRsaW5lID0gdGltZS50aW1lKCkgKyB0aW1lb3V0CiAgICAgICAgd2hpbGUgdGltZS50aW1lKCkgPCBkZWFkbGluZToKICAgICAgICAgICAgYXdhaXQgYXN5bmNpby5zbGVlcCgxLjUpCiAgICAgICAgICAgIGFzeW5jIHdpdGggc2Vzcy5nZXQoImh0dHA6Ly8xMjcuMC4wLjE6ODE4OC9oaXN0b3J5LyIgKyBwaWQsIHRpbWVvdXQ9YWlvaHR0cC5DbGllbnRUaW1lb3V0KHRvdGFsPTE1KSkgYXMgaHI6CiAgICAgICAgICAgICAgICBpZiBoci5zdGF0dXMgIT0gMjAwOgogICAgICAgICAgICAgICAgICAgIGNvbnRpbnVlCiAgICAgICAgICAgICAgICBoaiA9IGF3YWl0IGhyLmpzb24oKQogICAgICAgICAgICAgICAgZW50cnkgPSBoai5nZXQocGlkKQogICAgICAgICAgICAgICAgaWYgbm90IGVudHJ5OgogICAgICAgICAgICAgICAgICAgIGNvbnRpbnVlCiAgICAgICAgICAgICAgICBzdGF0dXMgPSBlbnRyeS5nZXQoInN0YXR1cyIpIG9yIHt9CiAgICAgICAgICAgICAgICBpZiBzdGF0dXMuZ2V0KCJzdGF0dXNfc3RyIikgPT0gImVycm9yIjoKICAgICAgICAgICAgICAgICAgICByYWlzZSBSdW50aW1lRXJyb3IoIkNvbWZ5VUkgd29ya2Zsb3cgZXJyb3IiKQogICAgICAgICAgICAgICAgb3V0cHV0cyA9IGVudHJ5LmdldCgib3V0cHV0cyIpIG9yIHt9CiAgICAgICAgICAgICAgICBmb3IgbmlkLCBvdXQgaW4gb3V0cHV0cy5pdGVtcygpOgogICAgICAgICAgICAgICAgICAgIGZvciBrZXkgaW4gKCJ2aWRlb3MiLCAiZ2lmcyIsICJpbWFnZXMiKToKICAgICAgICAgICAgICAgICAgICAgICAgYXJyID0gb3V0LmdldChrZXkpIG9yIFtdCiAgICAgICAgICAgICAgICAgICAgICAgIGlmIGFycjoKICAgICAgICAgICAgICAgICAgICAgICAgICAgIGl0ZW0gPSBhcnJbMF0KICAgICAgICAgICAgICAgICAgICAgICAgICAgIGZuID0gaXRlbS5nZXQoImZpbGVuYW1lIikKICAgICAgICAgICAgICAgICAgICAgICAgICAgIHN1YiA9IGl0ZW0uZ2V0KCJzdWJmb2xkZXIiKSBvciAiIgogICAgICAgICAgICAgICAgICAgICAgICAgICAgdHAgPSBpdGVtLmdldCgidHlwZSIpIG9yICJvdXRwdXQiCiAgICAgICAgICAgICAgICAgICAgICAgICAgICByZXNvbHZlZCA9IF9yZXNvbHZlX21lZGlhKGZuLCBzdWIsIHRwKQogICAgICAgICAgICAgICAgICAgICAgICAgICAgaWYgcmVzb2x2ZWQgYW5kIG9zLnBhdGguZXhpc3RzKHJlc29sdmVkKToKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICByZXR1cm4gcmVzb2x2ZWQsIGZuLCBzdWIsIHRwCiAgICAgICAgICAgICAgICBpZiBzdGF0dXMuZ2V0KCJjb21wbGV0ZWQiKToKICAgICAgICAgICAgICAgICAgICBicmVhawogICAgcmFpc2UgUnVudGltZUVycm9yKCJDb21meVVJIHdvcmtmbG93IHRpbWVkIG91dCBvciBwcm9kdWNlZCBubyBvdXRwdXQiKQoKCmRlZiBfc3RhZ2VfdG9faW5wdXQoc3JjLCBwcmVmaXg9ImNzX3BwXyIpOgogICAgaW1wb3J0IHNodXRpbAogICAgb3MubWFrZWRpcnMoSU5fRElSLCBleGlzdF9vaz1UcnVlKQogICAgZXh0ID0gb3MucGF0aC5zcGxpdGV4dChzcmMpWzFdIG9yICIucG5nIgogICAgaW5fbmFtZSA9IHByZWZpeCArIHV1aWQudXVpZDQoKS5oZXhbOjhdICsgZXh0CiAgICBpbl9wYXRoID0gb3MucGF0aC5qb2luKElOX0RJUiwgaW5fbmFtZSkKICAgIHRyeToKICAgICAgICBvcy5saW5rKHNyYywgaW5fcGF0aCkKICAgIGV4Y2VwdCBFeGNlcHRpb246CiAgICAgICAgc2h1dGlsLmNvcHkyKHNyYywgaW5fcGF0aCkKICAgIHJldHVybiBpbl9uYW1lCgoKZGVmIF9wcm9iZV9tZWRpYV9kaW1zKHNyYyk6CiAgICB3LCBoLCBmcHMgPSAwLCAwLCAyNC4wCiAgICBwID0gX3J1bihbImZmcHJvYmUiLCAiLXYiLCAiZXJyb3IiLCAiLXNlbGVjdF9zdHJlYW1zIiwgInY6MCIsICItc2hvd19lbnRyaWVzIiwgInN0cmVhbT13aWR0aCxoZWlnaHQscl9mcmFtZV9yYXRlIiwgIi1vZiIsICJjc3Y9cz0sOnA9MCIsIHNyY10sIHRpbWVvdXQ9MjApCiAgICB0cnk6CiAgICAgICAgbGluZSA9IChwLnN0ZG91dCBvciAiIikuc3RyaXAoKS5zcGxpdGxpbmVzKClbMF0KICAgICAgICBwYXJ0cyA9IGxpbmUuc3BsaXQoIiwiKQogICAgICAgIGlmIGxlbihwYXJ0cykgPj0gMjoKICAgICAgICAgICAgdywgaCA9IGludChwYXJ0c1swXSksIGludChwYXJ0c1sxXSkKICAgICAgICBpZiBsZW4ocGFydHMpID49IDMgYW5kICIvIiBpbiBwYXJ0c1syXToKICAgICAgICAgICAgbnVtLCBkZW4gPSBwYXJ0c1syXS5zcGxpdCgiLyIsIDEpCiAgICAgICAgICAgIGlmIGZsb2F0KGRlbikgPiAwOgogICAgICAgICAgICAgICAgZnBzID0gZmxvYXQobnVtKSAvIGZsb2F0KGRlbikKICAgICAgICBlbGlmIGxlbihwYXJ0cykgPj0gMyBhbmQgcGFydHNbMl06CiAgICAgICAgICAgIGZwcyA9IGZsb2F0KHBhcnRzWzJdKQogICAgZXhjZXB0IEV4Y2VwdGlvbjoKICAgICAgICBwYXNzCiAgICByZXR1cm4gdywgaCwgZnBzCgoKQFByb21wdFNlcnZlci5pbnN0YW5jZS5yb3V0ZXMucG9zdCgiL2NvbWZ5X3N0dWRpby9lbnN1cmVfd2FuMjJfYTE0YiIpCmFzeW5jIGRlZiBjb21meV9zdHVkaW9fZW5zdXJlX3dhbjIyX2ExNGIocmVxdWVzdCk6CiAgICBpbXBvcnQgc2h1dGlsCiAgICBkaWZmX2RpciA9IG9zLnBhdGguam9pbihST09ULCAibW9kZWxzIiwgImRpZmZ1c2lvbl9tb2RlbHMiKQogICAgdmFlX2RpciA9IG9zLnBhdGguam9pbihST09ULCAibW9kZWxzIiwgInZhZSIpCiAgICBjbGlwX2RpciA9IG9zLnBhdGguam9pbihST09ULCAibW9kZWxzIiwgInRleHRfZW5jb2RlcnMiKQogICAgaGlfbmFtZSA9ICJ3YW4yLjJfaTJ2X2hpZ2hfbm9pc2VfMTRCX2ZwOF9zY2FsZWQuc2FmZXRlbnNvcnMiCiAgICBsb19uYW1lID0gIndhbjIuMl9pMnZfbG93X25vaXNlXzE0Ql9mcDhfc2NhbGVkLnNhZmV0ZW5zb3JzIgogICAgaGlfcGF0aCA9IG9zLnBhdGguam9pbihkaWZmX2RpciwgaGlfbmFtZSkKICAgIGxvX3BhdGggPSBvcy5wYXRoLmpvaW4oZGlmZl9kaXIsIGxvX25hbWUpCiAgICBuZWVkX2diID0gMC4wCiAgICBpZiBub3QgKG9zLnBhdGguZXhpc3RzKGhpX3BhdGgpIGFuZCBvcy5wYXRoLmdldHNpemUoaGlfcGF0aCkgPiAxXzAwMF8wMDBfMDAwKToKICAgICAgICBuZWVkX2diICs9IDE1LjAKICAgIGlmIG5vdCAob3MucGF0aC5leGlzdHMobG9fcGF0aCkgYW5kIG9zLnBhdGguZ2V0c2l6ZShsb19wYXRoKSA+IDFfMDAwXzAwMF8wMDApOgogICAgICAgIG5lZWRfZ2IgKz0gMTUuMAogICAgZnJlZV9nYiA9IHNodXRpbC5kaXNrX3VzYWdlKCIvY29udGVudCIpLmZyZWUgLyAoMTAyNC4wICoqIDMpCiAgICBpZiBuZWVkX2diID4gMCBhbmQgZnJlZV9nYiA8IG5lZWRfZ2IgKyAyLjA6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogIk5lZWQgJS4wZiBHQiBmcmVlIG9uIENvbGFiIGZvciBXYW4gMi4yIEkyViBBMTRCIChvbmx5ICUuMWYgR0IgZnJlZSkiICUgKG5lZWRfZ2IgKyAyLjAsIGZyZWVfZ2IpfSwgc3RhdHVzPTUwNykKICAgIHRyeToKICAgICAgICBiYXNlX2hmID0gImh0dHBzOi8vaHVnZ2luZ2ZhY2UuY28vQ29tZnktT3JnL1dhbl8yLjJfQ29tZnlVSV9SZXBhY2thZ2VkL3Jlc29sdmUvbWFpbi9zcGxpdF9maWxlcyIKICAgICAgICBpZiBuZWVkX2diID4gMDoKICAgICAgICAgICAgX2Rvd25sb2FkX21vZGVsX2ZpbGUoYmFzZV9oZiArICIvZGlmZnVzaW9uX21vZGVscy8iICsgaGlfbmFtZSwgaGlfcGF0aCkKICAgICAgICAgICAgX2Rvd25sb2FkX21vZGVsX2ZpbGUoYmFzZV9oZiArICIvZGlmZnVzaW9uX21vZGVscy8iICsgbG9fbmFtZSwgbG9fcGF0aCkKICAgICAgICB2YWVfcGF0aCA9IG9zLnBhdGguam9pbih2YWVfZGlyLCAid2FuXzIuMV92YWUuc2FmZXRlbnNvcnMiKQogICAgICAgIGlmIG5vdCAob3MucGF0aC5leGlzdHModmFlX3BhdGgpIGFuZCBvcy5wYXRoLmdldHNpemUodmFlX3BhdGgpID4gNTBfMDAwXzAwMCk6CiAgICAgICAgICAgIF9kb3dubG9hZF9tb2RlbF9maWxlKGJhc2VfaGYgKyAiL3ZhZS93YW5fMi4xX3ZhZS5zYWZldGVuc29ycyIsIHZhZV9wYXRoKQogICAgICAgIGNsaXBfcGF0aCA9IG9zLnBhdGguam9pbihjbGlwX2RpciwgInVtdDVfeHhsX2ZwOF9lNG0zZm5fc2NhbGVkLnNhZmV0ZW5zb3JzIikKICAgICAgICBpZiBub3QgKG9zLnBhdGguZXhpc3RzKGNsaXBfcGF0aCkgYW5kIG9zLnBhdGguZ2V0c2l6ZShjbGlwX3BhdGgpID4gNTBfMDAwXzAwMCk6CiAgICAgICAgICAgIF9kb3dubG9hZF9tb2RlbF9maWxlKGJhc2VfaGYgKyAiL3RleHRfZW5jb2RlcnMvdW10NV94eGxfZnA4X2U0bTNmbl9zY2FsZWQuc2FmZXRlbnNvcnMiLCBjbGlwX3BhdGgpCiAgICBleGNlcHQgRXhjZXB0aW9uIGFzIGU6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogc3RyKGUpfSwgc3RhdHVzPTUwMCkKICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogVHJ1ZSwgImhpZ2giOiBoaV9uYW1lLCAibG93IjogbG9fbmFtZSwgImZyZWVfZ2IiOiByb3VuZChmcmVlX2diLCAxKX0pCgoKZGVmIF9jc19wcmVmZXRjaF9lbmhhbmNlcigpOgogICAgdHJ5OgogICAgICAgIHRyeToKICAgICAgICAgICAgaW1wb3J0IHRyYW5zZm9ybWVycyAgIyBub3FhOiBGNDAxCiAgICAgICAgZXhjZXB0IEltcG9ydEVycm9yOgogICAgICAgICAgICBfcnVuKFsicGlwIiwgImluc3RhbGwiLCAiLXEiLCAidHJhbnNmb3JtZXJzIiwgImFjY2VsZXJhdGUiXSwgdGltZW91dD0zMDApCiAgICAgICAgZnJvbSBodWdnaW5nZmFjZV9odWIgaW1wb3J0IHNuYXBzaG90X2Rvd25sb2FkCiAgICAgICAgc25hcHNob3RfZG93bmxvYWQoIlF3ZW4vUXdlbjMtNEItSW5zdHJ1Y3QtMjUwNyIpCiAgICAgICAgcHJpbnQoIltDb21meSBTdHVkaW9dIFByb21wdCBlbmhhbmNlciBtb2RlbCBkb3dubG9hZGVkIiwgZmx1c2g9VHJ1ZSkKICAgICAgICBfY3NfZW5oYW5jZXJfc3RhcnRfbG9hZCgpCiAgICBleGNlcHQgRXhjZXB0aW9uIGFzIGU6CiAgICAgICAgcHJpbnQoIltDb21meSBTdHVkaW9dIEVuaGFuY2VyIHByZWZldGNoIGZhaWxlZDoiLCBlLCBmbHVzaD1UcnVlKQoKCmltcG9ydCB0aHJlYWRpbmcgYXMgX2NzX3BmX3RocmVhZGluZwpfY3NfcGZfdGhyZWFkaW5nLlRocmVhZCh0YXJnZXQ9X2NzX3ByZWZldGNoX2VuaGFuY2VyLCBkYWVtb249VHJ1ZSkuc3RhcnQoKQo=\"))\nprint(\"Comfy Studio v4.2 helper installed!\")\n\n# ---------- start or reuse ComfyUI ----------\ncomfy_log_path = \"/content/comfyui.log\"\n\ndef cs_log_tail(n=40):\n    try:\n        with open(comfy_log_path, \"r\", errors=\"replace\") as f:\n            return \"\".join(collections.deque(f, maxlen=n))\n    except OSError:\n        return \"(no ComfyUI log available)\"\n\ndef cs_probe(url):\n    try:\n        req = urllib.request.Request(url, headers={\"User-Agent\": \"ComfyStudio/4.2.0\"})\n        with urllib.request.urlopen(req, timeout=5) as resp:\n            if resp.status == 200:\n                json.loads(resp.read().decode(\"utf-8\"))\n                return True\n    except Exception:\n        pass\n    return False\n\ncs_stage(\"Starting ComfyUI\", \"Starting ComfyUI and waiting for it to be ready\", CS_EST[\"startup\"])\ncomfy_proc = globals().get(\"comfy_proc\")\nif cs_probe(\"http://127.0.0.1:8188/system_stats\"):\n    print(\"Reusing already-running ComfyUI on port 8188!\", flush=True)\nelse:\n    if comfy_proc is not None and comfy_proc.poll() is None:\n        comfy_proc.terminate()\n        try:\n            comfy_proc.wait(timeout=10)\n        except subprocess.TimeoutExpired:\n            comfy_proc.kill()\n            comfy_proc.wait()\n    comfy_log = open(comfy_log_path, \"w\")\n    comfy_proc = subprocess.Popen(\n        [sys.executable, \"-u\", \"main.py\", \"--listen\", \"0.0.0.0\", \"--port\", \"8188\", \"--enable-cors-header\", \"*\"],\n        cwd=\"/content/ComfyUI\",\n        stdout=comfy_log,\n        stderr=subprocess.STDOUT,\n        start_new_session=True,\n    )\n    cs_started = time.monotonic()\n    while True:\n        if comfy_proc.poll() is not None:\n            cs_fail(\"ComfyUI exited during startup (code \" + str(comfy_proc.returncode) + \"). Last log lines:\\n\" + cs_log_tail())\n        if cs_probe(\"http://127.0.0.1:8188/system_stats\"):\n            break\n        if time.monotonic() - cs_started >= 15 * 60:\n            comfy_proc.terminate()\n            cs_fail(\"ComfyUI did not become ready within 15 minutes. Last log lines:\\n\" + cs_log_tail())\n        time.sleep(2)\n\nwith _cs_prog_lock:\n    _cs_prog[\"ready\"] = True\n    _cs_prog[\"fixed_left\"] = 0.0\n    for i in range(len(CS_MODELS)):\n        _cs_prog[\"dl_finished\"][i] = True\ncs_set(ready=True, stage=\"Ready\", percent=100.0, eta_s=0, message=\"✅ READY\", elapsed_s=int(time.monotonic() - cs_t0))\ncs_tick(force=True)\n\ncs_drive_start_background()\n\n# Keep the cell alive, stream ComfyUI logs, and auto-renew Pinggy every 55m (zero-gap)\nprint(\"Comfy Studio is running. Leave this cell running while using the app. Log: \" + comfy_log_path, flush=True)\nif not os.path.exists(comfy_log_path):\n    open(comfy_log_path, \"a\").close()\ncs_last_health = time.monotonic()\ncs_fail_streak = 0\nwith open(comfy_log_path, \"r\", errors=\"replace\") as cs_tail:\n    cs_tail.seek(0, os.SEEK_END)\n    try:\n        while True:\n            cs_chunk = cs_tail.read()\n            if cs_chunk:\n                print(cs_chunk, end=\"\", flush=True)\n            if comfy_proc is not None and comfy_proc.poll() is not None:\n                cs_set(ready=False, stage=\"Stopped\", message=\"ComfyUI stopped\")\n                raise RuntimeError(\"ComfyUI stopped unexpectedly (code \" + str(comfy_proc.returncode) + \"). Last log lines:\\n\" + cs_log_tail())\n            now = time.monotonic()\n            if now - cs_last_health >= 30.0:\n                cs_last_health = now\n                need_renew = (now - cs_tunnel_started) >= (55 * 60)\n                if not need_renew:\n                    if cs_probe_status(https_url + \"/cs_status\"):\n                        cs_fail_streak = 0\n                    else:\n                        cs_fail_streak += 1\n                        if cs_fail_streak >= 2:\n                            need_renew = True\n                if need_renew:\n                    reason = \"55-minute proactive renewal\" if (now - cs_tunnel_started) >= (55 * 60) else \"tunnel health check failed\"\n                    print(\"Renewing Pinggy tunnel (\" + reason + \")...\", flush=True)\n                    try:\n                        tunnel, https_url, cs_tunnel_started = cs_open_tunnel(old_tunnel=tunnel)\n                        cs_fail_streak = 0\n                        cs_show_connect_button(https_url, \"Renewed Link — Open Comfy Studio\")\n                    except Exception as e:\n                        print(\"Tunnel renewal attempt failed (will retry in 30s):\", e, flush=True)\n            time.sleep(3)\n    except KeyboardInterrupt:\n        print(\"Stopped watching the log.\", flush=True)";

  const LORA_TRAIN_CELL = [
    "# 1-Cell Character LoRA Trainer (Colab A100 — saves to ComfyUI/models/loras & Google Drive)",
    "!pip install -q diffusers transformers accelerate peft bitsandbytes prodigyopt",
    "import os",
    "from google.colab import drive",
    "drive.mount('/content/drive', force_remount=False)",
    "os.makedirs('/content/lora_dataset', exist_ok=True)",
    "os.makedirs('/content/ComfyUI/models/loras', exist_ok=True)",
    "os.makedirs('/content/drive/MyDrive/ComfyStudio_LoRAs', exist_ok=True)",
    "imgs = [f for f in os.listdir('/content/lora_dataset') if f.lower().endswith(('.png','.jpg','.jpeg','.webp'))]",
    "print(f'Found {len(imgs)} training images in /content/lora_dataset (recommended: 10-20 images).')",
    "if len(imgs) < 5:",
    "    print('Upload 10-20 character images to /content/lora_dataset using Colab Files sidebar, then re-run!')",
    "else:",
    "    !git clone -q https://github.com/ostris/ai-toolkit.git /content/ai-toolkit || true",
    "    !cd /content/ai-toolkit && pip install -q -r requirements.txt",
    "    print('Ready! Put your trigger word in config and run ai-toolkit/run.py, then copy .safetensors to /content/ComfyUI/models/loras/')"
  ].join("\n");

  const BUILTIN_MODELS = [
    {
      id: "wan22_i2v_a14b",
      name: "Wan 2.2 I2V A14B (720p High-Quality Video)",
      type: "video",
      loader: "UNETLoader",
      unet: "wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors",
      unetLow: "wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors",
      clip: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
      clipType: "wan",
      vae: "wan_2.1_vae.safetensors",
      defaultSteps: 20,
      defaultCfg: 4.0,
      defaultSampler: "euler",
      defaultScheduler: "simple",
      builtin: true
    },
    {
      id: "wan22_5b",
      name: "Wan 2.2 Video 5B (Text & Image-to-Video)",
      type: "video",
      loader: "UNETLoader",
      unet: "wan2.2_ti2v_5B_fp16.safetensors",
      clip: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
      clipType: "wan",
      vae: "wan2.2_vae.safetensors",
      defaultSteps: 20,
      defaultCfg: 5.0,
      defaultSampler: "uni_pc",
      defaultScheduler: "simple",
      builtin: true
    },
    {
      id: "z_image_turbo",
      name: "Z-Image Turbo BF16 (Fast Image)",
      type: "image",
      loader: "UNETLoader",
      unet: "z_image_turbo_bf16.safetensors",
      clip: "qwen_3_4b.safetensors",
      clipType: "lumina2",
      vae: "ae.safetensors",
      defaultSteps: 9,
      defaultCfg: 1.0,
      defaultSampler: "euler",
      defaultScheduler: "simple",
      builtin: true
    },
    {
      id: "flux1_dev",
      name: "FLUX.1 dev (High-Detail Image)",
      type: "image",
      loader: "FLUX",
      unet: "flux1-dev.safetensors",
      clip: "t5xxl_fp8_e4m3fn.safetensors",
      clip2: "clip_l.safetensors",
      clipType: "flux",
      vae: "ae.safetensors",
      defaultSteps: 20,
      defaultCfg: 3.5,
      defaultSampler: "euler",
      defaultScheduler: "simple",
      builtin: true
    }
  ];

  const hasBridge = () => typeof window.AndroidBridge !== "undefined";

  function toast(msg) {
    if (hasBridge() && window.AndroidBridge.showToast) {
      window.AndroidBridge.showToast(String(msg));
    } else {
      console.log("[Toast]", msg);
    }
  }

  function copyText(text, label) {
    if (hasBridge() && window.AndroidBridge.copyToClipboard) {
      window.AndroidBridge.copyToClipboard(text);
      toast((label || "Copied") + " to clipboard!");
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast((label || "Copied") + " to clipboard!"));
    }
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function saveJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {
      console.error("saveJson error", key, e);
    }
  }

  // ---------- IndexedDB for Characters ----------
  const DB_NAME = "ComfyStudioDB";
  const DB_VER = 1;
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("characters")) {
          db.createObjectStore("characters", { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function idbGetAllChars() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("characters", "readonly");
      const req = tx.objectStore("characters").getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPutChar(charObj) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("characters", "readwrite");
      tx.objectStore("characters").put(charObj);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbDeleteChar(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("characters", "readwrite");
      tx.objectStore("characters").delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // ---------- App State ----------
  const state = {
    serverUrl: "",
    connected: false,
    liveModels: { unets: [], checkpoints: [], clips: [], vaes: [], loras: [] },
    customModels: loadJson("cs_custom_models", []),
    presets: loadJson("cs_presets", []),
    learning: loadJson("cs_learning", {
      autoApply: true,
      likedTokens: {},
      dislikedTokens: {},
      aspectCounts: {},
      stepsSum: 0,
      cfgSum: 0,
      likedCount: 0,
      history: []
    }),
    autoSave: loadJson("cs_auto_save", true),
    activeQuality: "480p",
    activeAspect: "16:9",
    attachedRef: null,
    capturedFrames: [],
    lastOutput: null,
    isGenerating: false,
    abortPoll: false,
    editingCharId: null,
    draftCharPhotos: [],
    editingModelId: null
  };

  const $ = (id) => document.getElementById(id);

  window.closeModal = function (id) {
    const el = $(id);
    if (el) el.classList.remove("open");
  };

  function openModal(id) {
    const el = $(id);
    if (el) el.classList.add("open");
  }

  // ---------- Server URL & Connection ----------
  function cleanUrl(raw) {
    if (!raw) return "";
    let s = String(raw).trim();
    const match = s.match(/https?:\/\/[^\s'"\]<>]+/i);
    if (match) s = match[0];
    return s.replace(/\/+$/, "");
  }

  // ---------- Auto URL Relay (ntfy.sh) for seamless Pinggy 55m renewals ----------
  let relayTopic = localStorage.getItem("cs_relay_topic") || "";
  let relayTimer = null;
  let relayBusy = false;

  function setRelayTopic(topic) {
    const t = String(topic || "").trim();
    if (!t || !/^[a-zA-Z0-9_-]{8,64}$/.test(t)) return;
    relayTopic = t;
    localStorage.setItem("cs_relay_topic", t);
    startRelayPolling();
  }

  async function checkRelayNow(silent) {
    if (!relayTopic || relayBusy) return false;
    relayBusy = true;
    try {
      const res = await fetch("https://ntfy.sh/" + encodeURIComponent(relayTopic) + "/json?poll=1&since=1h", {
        cache: "no-store"
      });
      if (!res.ok) return false;
      const text = await res.text();
      let latestUrl = "";
      let latestTime = 0;
      for (const line of text.split(/\r?\n/)) {
        const s = line.trim();
        if (!s) continue;
        try {
          const obj = JSON.parse(s);
          if (obj && obj.event === "message" && typeof obj.message === "string") {
            const u = cleanUrl(obj.message);
            if (u.startsWith("https://") && !isInvalidServerUrl(u) && (obj.time || 0) >= latestTime) {
              latestTime = obj.time || 0;
              latestUrl = u;
            }
          }
        } catch (e) {}
      }
      if (latestUrl && latestUrl !== state.serverUrl) {
        setServerUrl(latestUrl, true);
        if (!silent) toast("Reconnected");
        return true;
      }
    } catch (e) {
    } finally {
      relayBusy = false;
    }
    return false;
  }

  function startRelayPolling() {
    if (relayTimer) clearInterval(relayTimer);
    if (!relayTopic) return;
    relayTimer = setInterval(() => {
      if (document.visibilityState !== "hidden") checkRelayNow(false);
    }, 25000);
  }
  if (relayTopic) startRelayPolling();

  function isInvalidServerUrl(url) {
    return /huggingface\.co|github\.com|colab\.research\.google\.com|youtube\.com/i.test(String(url || ""));
  }

  function setServerUrl(url, persist) {
    let cleaned = cleanUrl(url);
    if (cleaned && isInvalidServerUrl(cleaned)) {
      cleaned = "";
      persist = true;
    }
    state.serverUrl = cleaned;
    $("serverUrlInput").value = cleaned;
    $("activeUrlDisplay").textContent = cleaned || "Not connected — tap 🚀 Launch Colab GPU";
    if (persist) {
      localStorage.setItem("cs_server_url", cleaned);
      if (hasBridge() && window.AndroidBridge.setPref) {
        window.AndroidBridge.setPref("server_url", cleaned);
      }
    }
  }

  function setConnStatus(online, text) {
    state.connected = online;
    $("statusDot").classList.toggle("online", online);
    $("statusPill").textContent = text;
  }

  // ---------- v4.1 setup countdown (notebook /cs_status) ----------
  const csSetup = { active: false, url: "", poll: null, tick: null, eta: null, elapsed: 0, syncAt: 0, stage: "", percent: 0, message: "", seq: 0 };

  function csMMSS(sec) {
    if (sec == null || !isFinite(sec)) return "--:--";
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s2 = sec % 60;
    const mm = String(m).padStart(2, "0");
    const ss = String(s2).padStart(2, "0");
    return h > 0 ? h + ":" + mm + ":" + ss : mm + ":" + ss;
  }

  function csBanner() {
    let el = $("csSetupBanner");
    if (el) return el;
    el = document.createElement("div");
    el.id = "csSetupBanner";
    el.className = "cs-setup-banner hidden";
    el.innerHTML =
      '<div class="cs-setup-title">⏳ Setting up Colab… <span id="csSetupEta">--:-- left</span></div>' +
      '<div class="cs-setup-stage" id="csSetupStage"></div>' +
      '<div class="cs-setup-bar"><div id="csSetupFill"></div></div>' +
      '<div class="cs-setup-meta"><span id="csSetupPct">0%</span><span id="csSetupElapsed">Elapsed 00:00</span></div>' +
      '<div class="cs-setup-msg" id="csSetupMsg"></div>';
    const main = document.querySelector("main.container");
    if (main) main.insertBefore(el, main.firstChild);
    else document.body.appendChild(el);
    return el;
  }

  function csRenderSetup() {
    if (!csSetup.active) return;
    const dt = (Date.now() - csSetup.syncAt) / 1000;
    const eta = csSetup.eta == null ? null : Math.max(0, csSetup.eta - dt);
    const elapsed = csSetup.elapsed + dt;
    const left = eta == null ? "--:-- left" : csMMSS(eta) + " left";
    $("statusPill").textContent = "Setting up… " + left;
    csBanner();
    $("csSetupEta").textContent = left;
    $("csSetupStage").textContent = csSetup.stage || "Setting up";
    const pct = Math.max(0, Math.min(100, Number(csSetup.percent) || 0));
    $("csSetupFill").style.width = pct + "%";
    $("csSetupPct").textContent = pct.toFixed(0) + "%";
    $("csSetupElapsed").textContent = "Elapsed " + csMMSS(elapsed);
    $("csSetupMsg").textContent = csSetup.message || "";
  }

  function csStopSetup(hide) {
    csSetup.active = false;
    csSetup.seq++;
    if (csSetup.poll) clearInterval(csSetup.poll);
    if (csSetup.tick) clearInterval(csSetup.tick);
    csSetup.poll = null;
    csSetup.tick = null;
    if (hide) {
      const el = $("csSetupBanner");
      if (el) el.classList.add("hidden");
    }
  }

  function csApplyStatus(d) {
    csSetup.stage = String(d.stage || "Setting up");
    csSetup.percent = Number(d.percent) || 0;
    csSetup.elapsed = Number(d.elapsed_s) || 0;
    csSetup.eta = d.eta_s == null || d.eta_s === "" ? null : Number(d.eta_s);
    if (csSetup.eta != null && !isFinite(csSetup.eta)) csSetup.eta = null;
    csSetup.message = String(d.message || "");
    csSetup.syncAt = Date.now();
    csRenderSetup();
  }

  async function csFetchStatus(url) {
    // returns {kind: "status"|"missing"|"error", data?, error?}
    try {
      const resp = await fetch(url + "/cs_status", { method: "GET", cache: "no-store" });
      if (resp.status === 404 || resp.status === 405) return { kind: "missing" };
      if (!resp.ok) return { kind: "missing" };
      let data = null;
      try { data = await resp.json(); } catch (e) { return { kind: "missing" }; }
      if (!data || typeof data.ready !== "boolean") return { kind: "missing" };
      return { kind: "status", data };
    } catch (e) {
      return { kind: "error", error: e };
    }
  }

  function csOffline(e) {
    const errMsg = String((e && e.message) || "");
    const networkError = /failed to fetch|networkerror|network error|network request failed|load failed|net::ERR_|abort/i.test(errMsg);
    if (networkError || !errMsg) {
      setConnStatus(false, "Offline — Colab session not running");
      toast("Connection failed: Offline — Colab session not running");
    } else {
      setConnStatus(false, "Offline: " + errMsg);
      toast("Connection failed: " + errMsg);
    }
  }

  async function csPollSetup() {
    if (!csSetup.active) return;
    const seq = csSetup.seq;
    const r = await csFetchStatus(csSetup.url);
    if (!csSetup.active || seq !== csSetup.seq) return;
    if (r.kind === "status") {
      if (r.data.ready) {
        csStopSetup(true);
        const ok = await testConnectionCore();
        if (ok) toast("✅ Ready");
      } else {
        csApplyStatus(r.data);
      }
    } else if (r.kind === "missing") {
      csStopSetup(true);
      await testConnectionCore();
    } else {
      csStopSetup(true);
      csOffline(r.error);
    }
  }

  function csStartSetup(url, data) {
    csStopSetup(false);
    csSetup.active = true;
    csSetup.url = url;
    state.connected = false;
    $("statusDot").classList.remove("online");
    csBanner().classList.remove("hidden");
    csApplyStatus(data);
    csSetup.tick = setInterval(csRenderSetup, 1000);
    csSetup.poll = setInterval(csPollSetup, 3000);
  }

  async function testConnection() {
    csStopSetup(true);
    const url = cleanUrl($("serverUrlInput").value);
    if (url) {
      setServerUrl(url, true);
      const st = await csFetchStatus(url);
      if (st.kind === "error") {
        csOffline(st.error);
        return false;
      }
      if (st.kind === "status" && !st.data.ready) {
        csStartSetup(url, st.data);
        return false;
      }
    }
    return testConnectionCore();
  }

  async function testConnectionCore() {
    const url = cleanUrl($("serverUrlInput").value);
    if (!url) {
      setConnStatus(false, "Not connected");
      toast("Not connected to Colab GPU yet — tap 🚀 Launch Colab GPU");
      return false;
    }
    setServerUrl(url, true);
    setConnStatus(false, "Connecting...");
    try {
      const resp = await fetch(url + "/system_stats", { method: "GET" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const data = await resp.json();
      const dev = data.devices && data.devices[0];
      let label = "Online";
      if (dev) {
        const gname = (dev.name || "GPU").replace(/cuda:\d+\s*/i, "").split(":")[0].trim();
        const vramTot = dev.vram_total ? (dev.vram_total / 1073741824).toFixed(0) + "GB" : "";
        const vramFree = dev.vram_free ? (dev.vram_free / 1073741824).toFixed(1) + "GB free" : "";
        label = gname + (vramTot ? " (" + vramFree + "/" + vramTot + ")" : "");
      }
      setConnStatus(true, label);
      const live = $("liveGpuLabel");
      if (live) {
        live.textContent = "Connected: " + label;
        live.classList.remove("hidden");
      }
      toast("Connected: " + label);
      return true;
    } catch (e) {
      const errMsg = String((e && e.message) || "");
      const networkError = /failed to fetch|networkerror|network error|network request failed|load failed|net::ERR_/i.test(errMsg);
      if (networkError) {
        setConnStatus(false, "Offline — Colab session not running");
        toast("Connection failed: Offline — Colab session not running");
      } else {
        setConnStatus(false, "Offline: " + (e.message || "Error"));
        toast("Connection failed: " + (e.message || "Check Colab"));
      }
      return false;
    }
  }

  async function checkInstalledModels(showModalDialog) {
    const url = cleanUrl($("serverUrlInput").value || state.serverUrl);
    if (!url) {
      toast("Set your ComfyUI URL first");
      return;
    }
    if (showModalDialog) {
      $("liveModelsBody").innerHTML = "Fetching live models from ComfyUI...";
      openModal("modelsModal");
    }
    try {
      const [unetRes, clipRes, vaeRes, ckptRes, loraRes] = await Promise.all([
        fetch(url + "/object_info/UNETLoader").then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
        fetch(url + "/object_info/CLIPLoader").then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
        fetch(url + "/object_info/VAELoader").then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
        fetch(url + "/object_info/CheckpointLoaderSimple").then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
        fetch(url + "/object_info/LoraLoader").then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
      ]);

      const pick = (obj, node, field) => {
        try {
          const arr = obj[node].input.required[field][0];
          return Array.isArray(arr) ? arr : [];
        } catch (e) {
          return [];
        }
      };

      state.liveModels.unets = pick(unetRes, "UNETLoader", "unet_name");
      state.liveModels.clips = pick(clipRes, "CLIPLoader", "clip_name");
      state.liveModels.vaes = pick(vaeRes, "VAELoader", "vae_name");
      state.liveModels.checkpoints = pick(ckptRes, "CheckpointLoaderSimple", "ckpt_name");
      state.liveModels.loras = pick(loraRes, "LoraLoader", "lora_name");

      populateLiveDatalists();

      if (showModalDialog) {
        const section = (title, items) => {
          const list = items.length
            ? items.map((x) => "<div class='chip' style='margin:2px;'>" + escapeHtml(x) + "</div>").join("")
            : "<span class='muted'>None found</span>";
          return "<div class='mb-8'><strong>" + title + " (" + items.length + ")</strong><div class='chip-list mt-8'>" + list + "</div></div>";
        };
        $("liveModelsBody").innerHTML =
          section("Diffusion Models (UNETLoader)", state.liveModels.unets) +
          section("Checkpoints", state.liveModels.checkpoints) +
          section("Text Encoders (CLIPLoader)", state.liveModels.clips) +
          section("VAEs (VAELoader)", state.liveModels.vaes) +
          section("LoRAs", state.liveModels.loras);
      }
    } catch (e) {
      if (showModalDialog) {
        $("liveModelsBody").innerHTML = "<span style='color:#f87171'>Error: " + escapeHtml(e.message) + "</span>";
      }
    }
  }

  function populateLiveDatalists() {
    const fill = (id, arr) => {
      const dl = $(id);
      if (!dl) return;
      dl.innerHTML = arr.map((v) => '<option value="' + escapeAttr(v) + '"></option>').join("");
    };
    fill("liveUnetDatalist", [...state.liveModels.unets, ...state.liveModels.checkpoints]);
    fill("liveClipDatalist", state.liveModels.clips);
    fill("liveVaeDatalist", state.liveModels.vaes);
  }

  function extractPinggyUrlFromText(text) {
    if (!text) return null;
    const matches = text.match(/https?:\/\/[^\s'"\]<>]+/gi) || [];
    for (const m of matches) {
      if (/pinggy/i.test(m) && m.startsWith("https://")) return cleanUrl(m);
    }
    for (const m of matches) {
      if (/pinggy/i.test(m)) return cleanUrl(m);
    }
    if (matches.length > 0) return cleanUrl(matches[0]);
    return null;
  }

  function pasteAndConnect(autoFromResume) {
    let clip = "";
    if (hasBridge() && window.AndroidBridge.readClipboard) {
      clip = window.AndroidBridge.readClipboard() || "";
    }
    const found = extractPinggyUrlFromText(clip);
    if (!found) {
      if (!autoFromResume) toast("No URL found in clipboard");
      return;
    }
    if (autoFromResume) {
      if (!/pinggy/i.test(found) || found === state.serverUrl) return;
      toast("Detected new Pinggy URL from clipboard!");
    }
    setServerUrl(found, true);
    testConnection();
  }

  window.__onAndroidResume = function () {
    pasteAndConnect(true);
  };

  // ---------- Models & Presets ----------
  function getAllModels() {
    return [...BUILTIN_MODELS, ...state.customModels];
  }

  function getSelectedModel() {
    const id = $("modelSelect").value;
    return getAllModels().find((m) => m.id === id) || BUILTIN_MODELS[0];
  }

  function renderModelSelect(keepValue) {
    const sel = $("modelSelect");
    const prev = keepValue ? sel.value : null;
    sel.innerHTML = getAllModels()
      .map((m) => {
        const tag = m.type === "video" ? "🎬 " : "🖼️ ";
        const customTag = m.builtin ? "" : " [Custom]";
        return '<option value="' + escapeAttr(m.id) + '">' + escapeHtml(tag + m.name + customTag) + "</option>";
      })
      .join("");
    if (prev && getAllModels().some((m) => m.id === prev)) {
      sel.value = prev;
    }
    onModelChange(false);
    renderCustomModelsList();
  }

  function onModelChange(applyDefaults) {
    const m = getSelectedModel();
    const isVideo = m.type === "video";
    $("videoVarsSection").classList.toggle("hidden", !isVideo);
    $("fluxQuantRow").classList.toggle("hidden", m.id !== "flux1_dev");

    if (applyDefaults) {
      setSliderPair("steps", m.defaultSteps || 20);
      setSliderPair("cfg", m.defaultCfg != null ? m.defaultCfg : 3.5);
      if (m.defaultSampler) $("samplerSelect").value = m.defaultSampler;
      if (m.defaultScheduler) $("schedulerSelect").value = m.defaultScheduler;
      if (isVideo) {
        selectQuality("480p");
        selectAspect("16:9");
      } else {
        selectQuality("720p");
        selectAspect("1:1");
      }
    }
    updateFrameCountDisplay();
  }

  function renderCustomModelsList() {
    const wrap = $("customModelsList");
    if (!state.customModels.length) {
      wrap.innerHTML = '<div class="muted">No custom models added yet. Tap "+ Add Model" to add any ComfyUI model.</div>';
      return;
    }
    wrap.innerHTML = state.customModels
      .map((m) => {
        return (
          '<div class="char-card" style="flex-direction:column;gap:6px;">' +
          '<div class="row"><strong class="grow">' + escapeHtml(m.name) + '</strong><span class="badge">' + escapeHtml(m.type) + "</span></div>" +
          '<div class="muted" style="font-size:11px;">' + escapeHtml(m.loader + ": " + m.unet) + (m.clip ? " | CLIP: " + escapeHtml(m.clip) : "") + "</div>" +
          '<div class="row">' +
          '<button class="btn-sm btn-primary" onclick="window.__editCustomModel(\'' + escapeAttr(m.id) + '\')">Edit</button>' +
          '<button class="btn-sm btn-danger" onclick="window.__deleteCustomModel(\'' + escapeAttr(m.id) + '\')">Delete</button>' +
          "</div></div>"
        );
      })
      .join("");
  }

  window.__editCustomModel = function (id) {
    const m = state.customModels.find((x) => x.id === id);
    if (!m) return;
    state.editingModelId = id;
    $("addModelTitle").textContent = "Edit Custom Model";
    $("cmName").value = m.name || "";
    $("cmType").value = m.type || "image";
    $("cmLoader").value = m.loader || "UNETLoader";
    $("cmUnet").value = m.unet || "";
    $("cmClip").value = m.clip || "";
    $("cmClipType").value = m.clipType || "lumina2";
    $("cmVae").value = m.vae || "";
    $("cmSteps").value = m.defaultSteps || 20;
    $("cmCfg").value = m.defaultCfg != null ? m.defaultCfg : 3.5;
    $("cmHfUrl").value = m.hfUrl || "";
    openModal("addModelModal");
  };

  window.__deleteCustomModel = function (id) {
    state.customModels = state.customModels.filter((x) => x.id !== id);
    saveJson("cs_custom_models", state.customModels);
    renderModelSelect(true);
    toast("Custom model deleted");
  };

  function openAddModelModal() {
    state.editingModelId = null;
    $("addModelTitle").textContent = "Add Custom Model";
    $("cmName").value = "";
    $("cmType").value = "image";
    $("cmLoader").value = "UNETLoader";
    $("cmUnet").value = "";
    $("cmClip").value = "";
    $("cmClipType").value = "lumina2";
    $("cmVae").value = "";
    $("cmSteps").value = 20;
    $("cmCfg").value = 3.5;
    $("cmHfUrl").value = "";
    if (state.connected && !state.liveModels.unets.length) {
      checkInstalledModels(false);
    }
    openModal("addModelModal");
  }

  function saveCustomModel() {
    const name = $("cmName").value.trim();
    const unet = $("cmUnet").value.trim();
    if (!name || !unet) {
      toast("Display Name and UNET/Checkpoint filename are required");
      return;
    }
    const obj = {
      id: state.editingModelId || "custom_" + Date.now(),
      name,
      type: $("cmType").value,
      loader: $("cmLoader").value,
      unet,
      clip: $("cmClip").value.trim(),
      clipType: $("cmClipType").value,
      vae: $("cmVae").value.trim(),
      defaultSteps: parseInt($("cmSteps").value, 10) || 20,
      defaultCfg: parseFloat($("cmCfg").value) || 3.5,
      defaultSampler: "euler",
      defaultScheduler: "simple",
      hfUrl: $("cmHfUrl").value.trim(),
      builtin: false
    };
    if (state.editingModelId) {
      const idx = state.customModels.findIndex((x) => x.id === state.editingModelId);
      if (idx >= 0) state.customModels[idx] = obj;
    } else {
      state.customModels.push(obj);
    }
    saveJson("cs_custom_models", state.customModels);
    renderModelSelect(true);
    $("modelSelect").value = obj.id;
    onModelChange(true);
    closeModal("addModelModal");
    toast("Saved model: " + name);
  }

  function copyModelWgetCommand() {
    const hfUrl = $("cmHfUrl").value.trim();
    const filename = $("cmUnet").value.trim() || (hfUrl ? hfUrl.split("/").pop().split("?")[0] : "model.safetensors");
    if (!hfUrl) {
      toast("Enter a Hugging Face download URL first");
      return;
    }
    const folder = $("cmLoader").value === "CheckpointLoaderSimple"
      ? "/content/ComfyUI/models/checkpoints"
      : "/content/ComfyUI/models/diffusion_models";
    const cmd = "!mkdir -p " + folder + ' && wget -q --show-progress -c "' + hfUrl + '" -O "' + folder + "/" + filename + '"';
    copyText(cmd, "Colab wget command");
  }

  // ---------- Resolution, Aspect Ratio & Wan 2.2 Frame Math ----------
  function snap16(v) {
    return Math.max(256, Math.min(2048, Math.round(v / 16) * 16));
  }

  function computeRes(quality, aspect) {
    const baseMap = { "480p": 480, "720p": 720, "1080p": 1080 };
    const shortSide = baseMap[quality] || 720;
    let w = shortSide, h = shortSide;
    if (aspect === "16:9") {
      w = Math.round((shortSide * 16) / 9);
      h = shortSide;
    } else if (aspect === "9:16") {
      w = shortSide;
      h = Math.round((shortSide * 16) / 9);
    } else if (aspect === "3:4") {
      w = shortSide;
      h = Math.round((shortSide * 4) / 3);
    } else {
      w = shortSide === 480 ? 512 : 1024;
      h = w;
    }
    return { w: snap16(w), h: snap16(h) };
  }

  function selectQuality(q) {
    state.activeQuality = q;
    document.querySelectorAll("#qualityPills .pill").forEach((b) => b.classList.toggle("active", b.dataset.q === q));
    const { w, h } = computeRes(state.activeQuality, state.activeAspect);
    $("widthInput").value = w;
    $("heightInput").value = h;
    updateResBadge();
  }

  function selectAspect(ar) {
    state.activeAspect = ar;
    document.querySelectorAll("#aspectPills .pill").forEach((b) => b.classList.toggle("active", b.dataset.ar === ar));
    const { w, h } = computeRes(state.activeQuality, state.activeAspect);
    $("widthInput").value = w;
    $("heightInput").value = h;
    updateResBadge();
  }

  function updateResBadge() {
    $("resBadge").textContent = $("widthInput").value + " × " + $("heightInput").value;
  }

  function computeWanFrames() {
    const secs = Math.max(0.5, parseFloat($("durationInput").value) || 3);
    const fps = parseInt($("fpsSelect").value, 10) || 24;
    const raw = Math.round(secs * fps);
    const k = Math.max(1, Math.round(raw / 4));
    return Math.min(121, 4 * k + 1);
  }

  function updateFrameCountDisplay() {
    const frames = computeWanFrames();
    $("frameCountLabel").textContent = frames + " frames (4k+1)";
  }

  function setSliderPair(prefix, value) {
    $(prefix + "Slider").value = value;
    $(prefix + "Input").value = value;
  }

  function bindSliderPair(prefix, onChange) {
    const sl = $(prefix + "Slider");
    const inp = $(prefix + "Input");
    sl.addEventListener("input", () => {
      inp.value = sl.value;
      if (onChange) onChange();
    });
    inp.addEventListener("input", () => {
      sl.value = inp.value;
      if (onChange) onChange();
    });
  }

  // ---------- Presets ----------
  function renderPresets() {
    const sel = $("presetSelect");
    sel.innerHTML =
      '<option value="">-- Load Saved Preset --</option>' +
      state.presets.map((p) => '<option value="' + escapeAttr(p.id) + '">' + escapeHtml(p.name) + "</option>").join("");
  }

  function saveCurrentPreset() {
    const name = window.prompt("Name this preset (e.g. Fast Wan 3s, Crisp Portrait):");
    if (!name || !name.trim()) return;
    const p = {
      id: "preset_" + Date.now(),
      name: name.trim(),
      modelId: $("modelSelect").value,
      quality: state.activeQuality,
      aspect: state.activeAspect,
      width: parseInt($("widthInput").value, 10) || 832,
      height: parseInt($("heightInput").value, 10) || 480,
      duration: parseFloat($("durationInput").value) || 3,
      fps: parseInt($("fpsSelect").value, 10) || 24,
      videoNode: $("videoNodeSelect").value,
      steps: parseInt($("stepsInput").value, 10) || 20,
      cfg: parseFloat($("cfgInput").value) || 5.0,
      denoise: parseFloat($("denoiseInput").value) || 1.0,
      sampler: $("samplerSelect").value,
      scheduler: $("schedulerSelect").value,
      batch: parseInt($("batchInput").value, 10) || 1,
      prompt: $("promptInput").value,
      negPrompt: $("negPromptInput").value
    };
    state.presets.push(p);
    saveJson("cs_presets", state.presets);
    renderPresets();
    $("presetSelect").value = p.id;
    toast("Preset saved: " + p.name);
  }

  function loadSelectedPreset() {
    const id = $("presetSelect").value;
    if (!id) return;
    const p = state.presets.find((x) => x.id === id);
    if (!p) return;
    if (getAllModels().some((m) => m.id === p.modelId)) {
      $("modelSelect").value = p.modelId;
      onModelChange(false);
    }
    state.activeQuality = p.quality || "480p";
    state.activeAspect = p.aspect || "16:9";
    document.querySelectorAll("#qualityPills .pill").forEach((b) => b.classList.toggle("active", b.dataset.q === state.activeQuality));
    document.querySelectorAll("#aspectPills .pill").forEach((b) => b.classList.toggle("active", b.dataset.ar === state.activeAspect));
    $("widthInput").value = p.width;
    $("heightInput").value = p.height;
    updateResBadge();
    setSliderPair("duration", p.duration || 3);
    $("fpsSelect").value = String(p.fps || 24);
    if (p.videoNode) $("videoNodeSelect").value = p.videoNode;
    setSliderPair("steps", p.steps || 20);
    setSliderPair("cfg", p.cfg != null ? p.cfg : 5.0);
    setSliderPair("denoise", p.denoise != null ? p.denoise : 1.0);
    $("samplerSelect").value = p.sampler || "euler";
    $("schedulerSelect").value = p.scheduler || "simple";
    $("batchInput").value = p.batch || 1;
    if (p.prompt) $("promptInput").value = p.prompt;
    if (p.negPrompt) $("negPromptInput").value = p.negPrompt;
    updateFrameCountDisplay();
    toast("Loaded preset: " + p.name);
  }

  function deleteSelectedPreset() {
    const id = $("presetSelect").value;
    if (!id) return;
    state.presets = state.presets.filter((x) => x.id !== id);
    saveJson("cs_presets", state.presets);
    renderPresets();
    toast("Preset deleted");
  }

  // ---------- Attached Reference / Character ----------
  function setAttachedRef(refObj) {
    const strip = $("refMultiStrip");
    if (!refObj) {
      state.attachedRef = null;
      $("refThumb").classList.add("hidden");
      $("btnClearRef").classList.add("hidden");
      if (strip) { strip.innerHTML = ""; strip.classList.add("hidden"); }
      $("refLabel").textContent = "No character or reference attached";
      $("refSub").textContent = "Pick photos (unlimited), Character, or Video Frame";
      return;
    }
    const photos = Array.isArray(refObj.photos) && refObj.photos.length
      ? refObj.photos.filter(Boolean)
      : (refObj.dataUrl ? [refObj.dataUrl] : []);
    const normalized = Object.assign({}, refObj, { photos, dataUrl: photos[0] || null });
    state.attachedRef = normalized;
    if (normalized.dataUrl) {
      $("refThumb").src = normalized.dataUrl;
      $("refThumb").classList.remove("hidden");
    } else {
      $("refThumb").classList.add("hidden");
    }
    $("btnClearRef").classList.remove("hidden");
    const baseLabel = normalized.label || "Reference Image Attached";
    $("refLabel").textContent = photos.length > 1 ? baseLabel + " (" + photos.length + " photos)" : baseLabel;
    const subParts = [];
    if (photos.length > 1) subParts.push("Multi-ref Phantom video (auto-picks best 4 of " + photos.length + ")");
    if (normalized.lora) subParts.push("LoRA: " + normalized.lora + " (" + (normalized.loraStrength || 0.85) + ")");
    if (normalized.anchor) subParts.push("Anchor added");
    $("refSub").textContent = subParts.length ? subParts.join(" • ") : "Ready for Img2Img / Wan I2V (tap 📷 to add more)";
    if (strip) {
      if (photos.length > 1) {
        strip.classList.remove("hidden");
        strip.innerHTML = photos.map((src, idx) =>
          '<div style="position:relative;width:44px;height:44px;border-radius:6px;overflow:hidden;border:1px solid #334155;">' +
          '<img src="' + escapeAttr(src) + '" style="width:100%;height:100%;object-fit:cover;" alt="ref ' + (idx + 1) + '" />' +
          '<button type="button" onclick="window.__removeRefPhoto(' + idx + ')" style="position:absolute;top:0;right:0;width:16px;height:16px;padding:0;border:none;background:rgba(0,0,0,.75);color:#fff;font-size:10px;line-height:16px;cursor:pointer;">✕</button>' +
          '</div>'
        ).join("");
      } else {
        strip.innerHTML = "";
        strip.classList.add("hidden");
      }
    }
  }
  window.__removeRefPhoto = function (idx) {
    if (!state.attachedRef || !Array.isArray(state.attachedRef.photos)) return;
    const next = state.attachedRef.photos.filter((_, i) => i !== idx);
    if (!next.length) { setAttachedRef(null); return; }
    setAttachedRef(Object.assign({}, state.attachedRef, { photos: next, dataUrl: next[0] }));
  };

  // ---------- Learning & Style Memory ----------
  function getTopTokens(mapObj, limit) {
    return Object.entries(mapObj || {})
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([tok]) => tok);
  }

  function extractPromptTokens(promptText) {
    return String(promptText || "")
      .split(/[,;\n]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 3 && s.length <= 48);
  }

  const DEFAULT_CLEAN_NEG = "flickering, temporal jitter, warping, morphing faces, blurry, lowres, overexposed, watermark, text, logo, jpeg artifacts, distorted anatomy, bad hands, worst quality, low quality";

  function sanitizePromptForEncoder(text, hasSecondImage) {
    let s = String(text || "");
    s = s.replace(/\[\s*img\d+\s*\]/gi, " ");
    if (!hasSecondImage) {
      s = s.replace(/\b(?:in|from|of|using)?\s*image\s*2\b[^,.\n]*/gi, " ");
    }
    s = s.replace(/\s+,/g, ",").replace(/,\s*,+/g, ", ").replace(/\s{2,}/g, " ").replace(/^[\s,]+|[\s,]+$/g, "");
    return s;
  }

  function applyLearnedStyle(prompt, negPrompt) {
    const hasSecondImg = !!(window.__csHasEndFrame && window.__csHasEndFrame());
    let p = sanitizePromptForEncoder(prompt, hasSecondImg);
    let n = String(negPrompt || "").trim();
    if (!n) n = DEFAULT_CLEAN_NEG;
    if (!state.learning.autoApply) return { prompt: p, negPrompt: n };
    const topLiked = getTopTokens(state.learning.likedTokens, 5);
    const pLower = p.toLowerCase();
    const toAdd = topLiked.filter((t) => !pLower.includes(t) && !/\[\s*img\d+\s*\]/i.test(t));
    if (toAdd.length) {
      p = p ? p + ", " + toAdd.join(", ") : toAdd.join(", ");
    }
    // Negative prompt MUST come only from the negative field/preset; never inject positive-prompt tokens.
    return { prompt: p, negPrompt: n };
  }

  function recordFeedback(isLike) {
    if (!state.lastOutput) return;
    const tokens = extractPromptTokens(state.lastOutput.prompt);
    if (isLike) {
      tokens.forEach((t) => {
        state.learning.likedTokens[t] = (state.learning.likedTokens[t] || 0) + 1;
      });
      const ar = state.lastOutput.settings.aspect || "16:9";
      state.learning.aspectCounts[ar] = (state.learning.aspectCounts[ar] || 0) + 1;
      state.learning.stepsSum += state.lastOutput.settings.steps || 20;
      state.learning.cfgSum += state.lastOutput.settings.cfg || 3.5;
      state.learning.likedCount += 1;
      toast("👍 Learned your style preferences!");
    } else {
      tokens.forEach((t) => {
        state.learning.dislikedTokens[t] = (state.learning.dislikedTokens[t] || 0) + 1;
      });
      toast("👎 Noted to avoid these traits");
    }
    if (state.learning.history.length > 0 && state.learning.history[0].filename === state.lastOutput.filename) {
      state.learning.history[0].feedback = isLike ? "like" : "dislike";
    }
    saveJson("cs_learning", state.learning);
    renderLearningTab();
  }

  function renderLearningTab() {
    $("autoStyleToggle").checked = !!state.learning.autoApply;
    $("learnedStyleBadge").classList.toggle("hidden", !state.learning.autoApply || getTopTokens(state.learning.likedTokens, 1).length === 0);

    const liked = getTopTokens(state.learning.likedTokens, 20);
    $("likedTokensList").innerHTML = liked.length
      ? liked
          .map(
            (t) =>
              '<span class="chip">' +
              escapeHtml(t) +
              ' <span class="x" onclick="window.__removeToken(\'liked\',\'' +
              escapeAttr(t) +
              '\')">×</span></span>'
          )
          .join("")
      : '<span class="muted">Like outputs (👍) or add tokens below to build your style profile.</span>';

    const disliked = getTopTokens(state.learning.dislikedTokens, 20);
    $("dislikedTokensList").innerHTML = disliked.length
      ? disliked
          .map(
            (t) =>
              '<span class="chip">' +
              escapeHtml(t) +
              ' <span class="x" onclick="window.__removeToken(\'disliked\',\'' +
              escapeAttr(t) +
              '\')">×</span></span>'
          )
          .join("")
      : '<span class="muted">Disliked tokens will auto-append to your negative prompt.</span>';

    if (state.learning.likedCount > 0) {
      const favAr = Object.entries(state.learning.aspectCounts).sort((a, b) => b[1] - a[1])[0];
      const avgSteps = Math.round(state.learning.stepsSum / state.learning.likedCount);
      const avgCfg = (state.learning.cfgSum / state.learning.likedCount).toFixed(1);
      $("favSettingsBox").textContent =
        "Learned Favorite Settings (" +
        state.learning.likedCount +
        " likes): Aspect " +
        (favAr ? favAr[0] : "16:9") +
        " • Avg Steps " +
        avgSteps +
        " • Avg CFG " +
        avgCfg;
    } else {
      $("favSettingsBox").textContent = "Favorite settings will appear after you 👍 Like outputs.";
    }

    const hist = state.learning.history || [];
    $("historyCountBadge").textContent = String(hist.length);
    $("historyList").innerHTML = hist.length
      ? hist
          .slice(0, 20)
          .map((h, idx) => {
            const fb = h.feedback === "like" ? "👍" : h.feedback === "dislike" ? "👎" : "";
            return (
              '<div class="char-card" style="flex-direction:column;gap:4px;">' +
              '<div class="row"><strong class="grow" style="font-size:12px;">' +
              escapeHtml(h.modelName || "Model") +
              " " +
              fb +
              '</strong><span class="muted" style="font-size:11px;">' +
              escapeHtml(h.date || "") +
              "</span></div>" +
              '<div class="muted" style="font-size:11px;">' +
              escapeHtml((h.prompt || "").slice(0, 120)) +
              "</div>" +
              '<div class="row"><button class="btn-sm" onclick="window.__loadHistoryPrompt(' +
              idx +
              ')">Load Prompt</button>' +
              '<button class="btn-sm btn-emerald" onclick="window.__saveHistoryItem(' +
              idx +
              ')">💾 Save</button></div>' +
              "</div>"
            );
          })
          .join("")
      : '<div class="muted">No generations recorded yet.</div>';
  }

  window.__removeToken = function (kind, tok) {
    if (kind === "liked") delete state.learning.likedTokens[tok];
    else delete state.learning.dislikedTokens[tok];
    saveJson("cs_learning", state.learning);
    renderLearningTab();
  };

  window.__saveHistoryItem = async function (idx) {
    const h = (state.learning.history || [])[idx];
    if (!h) return;
    let url = h.url;
    if (!url && state.lastOutput && state.lastOutput.filename === h.filename) url = state.lastOutput.url;
    if (!url && state.serverUrl && h.filename) {
      url = cleanUrl(state.serverUrl) + "/view?filename=" + encodeURIComponent(h.filename) + "&type=output";
    }
    if (!url) {
      toast("This history item has no saved file URL");
      return;
    }
    await saveOutputToPhone({ url: url, filename: h.filename || ("ComfyStudio_" + Date.now()), mimeType: h.mimeType || "image/png" });
  };

  window.__loadHistoryPrompt = function (idx) {
    const h = (state.learning.history || [])[idx];
    if (!h) return;
    $("promptInput").value = h.prompt || "";
    if (h.negPrompt) $("negPromptInput").value = h.negPrompt;
    switchTab("generate");
    toast("Prompt loaded");
  };

  // ---------- ComfyUI Generation Engine ----------
  function dataUrlToBlob(dataUrl) {
    const parts = dataUrl.split(",");
    const mime = (parts[0].match(/:(.*?);/) || [])[1] || "image/png";
    const bin = atob(parts[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  async function uploadRefImageToComfy(baseUrl, dataUrl) {
    const blob = dataUrlToBlob(dataUrl);
    const ext = blob.type.includes("png") ? "png" : "jpg";
    const fd = new FormData();
    fd.append("image", blob, "comfystudio_ref_" + Date.now() + "." + ext);
    fd.append("overwrite", "true");
    const resp = await fetch(baseUrl + "/upload/image", { method: "POST", body: fd });
    if (!resp.ok) throw new Error("Image upload failed (HTTP " + resp.status + ")");
    const json = await resp.json();
    return json.name;
  }

  async function uploadVideoToComfy(baseUrl, drivingState) {
    if (!drivingState) throw new Error("No driving video selected");
    if (drivingState.serverName) return drivingState.serverName;

    let blob = drivingState.file || null;
    let filename = (drivingState.file && drivingState.file.name) || drivingState.name || "driving_video.mp4";
    if (!blob && drivingState.url) {
      const r = await fetch(drivingState.url);
      if (!r.ok) throw new Error("Could not fetch driving video (" + r.status + ")");
      blob = await r.blob();
    }
    if (!blob) throw new Error("Driving video file unavailable");
    if (!/\.(mp4|mov|webm|mkv|avi)$/i.test(filename)) filename = "driving_video.mp4";

    try {
      const fd1 = new FormData();
      fd1.append("video", blob, filename);
      const r1 = await fetch(baseUrl + "/comfy_studio/upload_video", { method: "POST", body: fd1 });
      if (r1.ok) {
        const j1 = await r1.json();
        if (j1 && j1.ok && j1.name) return j1.name;
      }
    } catch (e) {}

    const fd2 = new FormData();
    fd2.append("image", blob, filename);
    fd2.append("overwrite", "true");
    const r2 = await fetch(baseUrl + "/upload/image", { method: "POST", body: fd2 });
    if (!r2.ok) throw new Error("Video upload failed (" + r2.status + ")");
    const j2 = await r2.json();
    if (!j2 || !j2.name) throw new Error("Video upload did not return filename");
    return j2.name;
  }

  function buildWorkflow(opts) {
    const {
      model,
      prompt,
      negPrompt,
      width,
      height,
      frames,
      fps,
      videoNode,
      steps,
      cfg,
      denoise,
      sampler,
      scheduler,
      seed,
      batch,
      uploadedRefName,
      multiRefNames,
      phantomUnet,
      uploadedDrivingVideoName,
      loraName,
      loraStrength,
      fluxFile
    } = opts;
    const cleanPrompt = sanitizePromptForEncoder(prompt, !!(opts && opts.uploadedEndName));
    const cleanNeg = (String(negPrompt || "").trim()) || DEFAULT_CLEAN_NEG;

    const wf = {};
    const prefix = "ComfyStudio_" + Date.now();

    const attachLora = (modelRef) => {
      const liveLoras = (state.liveModels && state.liveModels.loras) || [];
      if (loraName && loraName.trim() && liveLoras.length && !liveLoras.includes(loraName.trim())) {
        toast("Character LoRA \"" + loraName.trim() + "\" isn't on Colab, generating without it");
        return modelRef;
      }
      if (loraName && loraName.trim()) {
        wf["90"] = {
          class_type: "LoraLoaderModelOnly",
          inputs: {
            model: modelRef,
            lora_name: loraName.trim(),
            strength_model: loraStrength || 0.85
          }
        };
        return ["90", 0];
      }
      return modelRef;
    };

    if (model.id === "wan_animate_2_14b") {
      // Official ComfyUI-native Wan 2.2 Animate Move-mode workflow (verified against ComfyUI /object_info)
      const animW = Math.max(256, Math.min(832, Math.round((width || 640) / 16) * 16));
      const animH = Math.max(256, Math.min(832, Math.round((height || 640) / 16) * 16));
      const rawLen = Math.max(17, Math.min(121, frames || 77));
      const animLen = Math.min(121, 4 * Math.max(4, Math.round((rawLen - 1) / 4)) + 1);
      const animSteps = Math.max(4, Math.min(20, steps || 6));
      const animCfg = (cfg && cfg >= 1 && cfg <= 3) ? cfg : 1.0;

      wf["1"] = {
        class_type: "UNETLoader",
        inputs: {
          unet_name: model.unet || "Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors",
          weight_dtype: "default"
        }
      };
      wf["18"] = {
        class_type: "LoraLoaderModelOnly",
        inputs: {
          model: ["1", 0],
          lora_name: model.fastLora || "lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors",
          strength_model: 1.0
        }
      };
      const afterLora = attachLora(["18", 0]);
      wf["60"] = {
        class_type: "ModelSamplingSD3",
        inputs: { model: afterLora, shift: 8.0 }
      };
      wf["2"] = {
        class_type: "CLIPLoader",
        inputs: {
          clip_name: model.clip || "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
          type: "wan",
          device: "default"
        }
      };
      wf["3"] = {
        class_type: "VAELoader",
        inputs: { vae_name: model.vae || "wan_2.1_vae.safetensors" }
      };
      wf["4"] = {
        class_type: "CLIPTextEncode",
        inputs: { text: cleanPrompt || "The character performs the motion naturally, high quality, detailed", clip: ["2", 0] }
      };
      wf["5"] = {
        class_type: "CLIPTextEncode",
        inputs: { text: cleanNeg, clip: ["2", 0] }
      };
      wf["10"] = {
        class_type: "LoadImage",
        inputs: { image: uploadedRefName }
      };
      wf["11"] = {
        class_type: "CLIPVisionLoader",
        inputs: { clip_name: model.clipVision || "clip_vision_h.safetensors" }
      };
      wf["12"] = {
        class_type: "CLIPVisionEncode",
        inputs: { clip_vision: ["11", 0], image: ["10", 0], crop: "none" }
      };
      wf["145"] = {
        class_type: "LoadVideo",
        inputs: { file: uploadedDrivingVideoName }
      };
      wf["23"] = {
        class_type: "GetVideoComponents",
        inputs: { video: ["145", 0] }
      };
      wf["212"] = {
        class_type: "ImageScale",
        inputs: {
          image: ["23", 0],
          upscale_method: "lanczos",
          width: animW,
          height: animH,
          crop: "center"
        }
      };
      wf["101"] = {
        class_type: "DWPreprocessor",
        inputs: {
          image: ["212", 0],
          detect_hand: "enable",
          detect_body: "enable",
          detect_face: "disable",
          resolution: 512,
          bbox_detector: "yolox_l.torchscript.pt",
          pose_estimator: "dw-ll_ucoco_384_bs5.torchscript.pt",
          scale_stick_for_xinsr_cn: "disable"
        }
      };
      wf["100"] = {
        class_type: "DWPreprocessor",
        inputs: {
          image: ["212", 0],
          detect_hand: "disable",
          detect_body: "disable",
          detect_face: "enable",
          resolution: 512,
          bbox_detector: "yolox_l.torchscript.pt",
          pose_estimator: "dw-ll_ucoco_384_bs5.torchscript.pt",
          scale_stick_for_xinsr_cn: "disable"
        }
      };
      wf["62"] = {
        class_type: "WanAnimateToVideo",
        inputs: {
          positive: ["4", 0],
          negative: ["5", 0],
          vae: ["3", 0],
          width: animW,
          height: animH,
          length: animLen,
          batch_size: 1,
          continue_motion_max_frames: 5,
          video_frame_offset: 0,
          clip_vision_output: ["12", 0],
          reference_image: ["10", 0],
          face_video: ["100", 0],
          pose_video: ["101", 0]
        }
      };
      wf["7"] = {
        class_type: "KSampler",
        inputs: {
          model: ["60", 0],
          positive: ["62", 0],
          negative: ["62", 1],
          latent_image: ["62", 2],
          seed: seed,
          steps: animSteps,
          cfg: animCfg,
          sampler_name: "euler",
          scheduler: "simple",
          denoise: 1.0
        }
      };
      wf["57"] = {
        class_type: "TrimVideoLatent",
        inputs: { samples: ["7", 0], trim_amount: ["62", 3] }
      };
      wf["8"] = {
        class_type: "VAEDecode",
        inputs: { samples: ["57", 0], vae: ["3", 0] }
      };
      wf["230"] = {
        class_type: "ImageFromBatch",
        inputs: { image: ["8", 0], batch_index: ["62", 4], length: 4096 }
      };
      wf["15"] = {
        class_type: "CreateVideo",
        inputs: { images: ["230", 0], fps: 16, audio: ["23", 1] }
      };
      wf["9"] = {
        class_type: "SaveVideo",
        inputs: { video: ["15", 0], filename_prefix: prefix, format: "auto", codec: "auto" }
      };
      return wf;
    }

    if (model.type === "video" && Array.isArray(multiRefNames) && multiRefNames.length >= 2 && phantomUnet) {
      const phW = Math.max(256, Math.round((width || 832) / 16) * 16);
      const phH = Math.max(256, Math.round((height || 480) / 16) * 16);
      const phLen = Math.min(121, 4 * Math.max(4, Math.round(((frames || 81) - 1) / 4)) + 1);
      wf["1"] = { class_type: "UNETLoader", inputs: { unet_name: phantomUnet, weight_dtype: "default" } };
      const afterLora = attachLora(["1", 0]);
      wf["60"] = { class_type: "ModelSamplingSD3", inputs: { model: afterLora, shift: 8.0 } };
      wf["2"] = { class_type: "CLIPLoader", inputs: { clip_name: "umt5_xxl_fp8_e4m3fn_scaled.safetensors", type: "wan", device: "default" } };
      wf["3"] = { class_type: "VAELoader", inputs: { vae_name: "wan_2.1_vae.safetensors" } };
      wf["4"] = { class_type: "CLIPTextEncode", inputs: { text: cleanPrompt, clip: ["2", 0] } };
      wf["5"] = { class_type: "CLIPTextEncode", inputs: { text: cleanNeg, clip: ["2", 0] } };
      let batchedRef = null;
      for (let i = 0; i < multiRefNames.length; i++) {
        const lid = "12" + i;
        const sid = "13" + i;
        wf[lid] = { class_type: "LoadImage", inputs: { image: multiRefNames[i] } };
        wf[sid] = { class_type: "ImageScale", inputs: { image: [lid, 0], upscale_method: "lanczos", width: phW, height: phH, crop: "center" } };
        if (i === 0) {
          batchedRef = [sid, 0];
        } else {
          const bid = "14" + i;
          wf[bid] = { class_type: "ImageBatch", inputs: { image1: batchedRef, image2: [sid, 0] } };
          batchedRef = [bid, 0];
        }
      }
      wf["6"] = {
        class_type: "WanPhantomSubjectToVideo",
        inputs: {
          positive: ["4", 0],
          negative: ["5", 0],
          vae: ["3", 0],
          width: phW,
          height: phH,
          length: phLen,
          batch_size: batch,
          images: batchedRef
        }
      };
      wf["7"] = {
        class_type: "KSampler",
        inputs: {
          model: ["60", 0],
          positive: ["6", 0],
          negative: ["6", 2],
          latent_image: ["6", 3],
          seed: seed,
          steps: steps,
          cfg: cfg,
          sampler_name: sampler,
          scheduler: scheduler,
          denoise: 1.0
        }
      };
      wf["8"] = { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: ["3", 0] } };
      if (videoNode === "SaveAnimatedWEBP") {
        wf["9"] = { class_type: "SaveAnimatedWEBP", inputs: { images: ["8", 0], filename_prefix: prefix, fps: fps, lossless: false, quality: 85, method: "default" } };
      } else if (videoNode === "VHS_VideoCombine") {
        wf["9"] = { class_type: "VHS_VideoCombine", inputs: { images: ["8", 0], frame_rate: fps, loop_count: 0, filename_prefix: prefix, format: "video/h264-mp4", pingpong: false, save_output: true } };
      } else {
        wf["9"] = { class_type: "SaveWEBM", inputs: { images: ["8", 0], filename_prefix: prefix, codec: "vp9", fps: fps, crf: 32.0 } };
      }
      return wf;
    }

    if (model.id === "wan22_i2v_a14b") {
      const aW = Math.max(256, Math.round((width || 1280) / 16) * 16);
      const aH = Math.max(256, Math.round((height || 720) / 16) * 16);
      const aLen = Math.min(121, 4 * Math.max(4, Math.round(((frames || 81) - 1) / 4)) + 1);
      const aSteps = Math.max(4, steps || 20);
      const halfSteps = Math.max(2, Math.floor(aSteps / 2));
      wf["1"] = { class_type: "UNETLoader", inputs: { unet_name: model.unet, weight_dtype: "default" } };
      wf["101"] = { class_type: "UNETLoader", inputs: { unet_name: model.unetLow || "wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors", weight_dtype: "default" } };
      const hiModel = attachLora(["1", 0]);
      wf["60"] = { class_type: "ModelSamplingSD3", inputs: { model: hiModel, shift: 8.0 } };
      wf["61"] = { class_type: "ModelSamplingSD3", inputs: { model: ["101", 0], shift: 8.0 } };
      wf["2"] = { class_type: "CLIPLoader", inputs: { clip_name: model.clip || "umt5_xxl_fp8_e4m3fn_scaled.safetensors", type: "wan", device: "default" } };
      wf["3"] = { class_type: "VAELoader", inputs: { vae_name: model.vae || "wan_2.1_vae.safetensors" } };
      wf["4"] = { class_type: "CLIPTextEncode", inputs: { text: cleanPrompt, clip: ["2", 0] } };
      wf["5"] = { class_type: "CLIPTextEncode", inputs: { text: cleanNeg, clip: ["2", 0] } };
      const i2vInputs = { positive: ["4", 0], negative: ["5", 0], vae: ["3", 0], width: aW, height: aH, length: aLen, batch_size: batch };
      if (uploadedRefName) {
        wf["12"] = { class_type: "LoadImage", inputs: { image: uploadedRefName } };
        i2vInputs.start_image = ["12", 0];
      }
      wf["6"] = { class_type: "WanImageToVideo", inputs: i2vInputs };
      wf["70"] = {
        class_type: "KSamplerAdvanced",
        inputs: {
          model: ["60", 0], add_noise: "enable", noise_seed: seed, steps: aSteps, cfg: cfg,
          sampler_name: sampler, scheduler: scheduler, positive: ["6", 0], negative: ["6", 1],
          latent_image: ["6", 2], start_at_step: 0, end_at_step: halfSteps, return_with_leftover_noise: "enable"
        }
      };
      wf["7"] = {
        class_type: "KSamplerAdvanced",
        inputs: {
          model: ["61", 0], add_noise: "disable", noise_seed: seed, steps: aSteps, cfg: cfg,
          sampler_name: sampler, scheduler: scheduler, positive: ["6", 0], negative: ["6", 1],
          latent_image: ["70", 0], start_at_step: halfSteps, end_at_step: aSteps, return_with_leftover_noise: "disable"
        }
      };
      wf["8"] = { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: ["3", 0] } };
      if (videoNode === "SaveAnimatedWEBP") {
        wf["9"] = { class_type: "SaveAnimatedWEBP", inputs: { images: ["8", 0], filename_prefix: prefix, fps: fps, lossless: false, quality: 85, method: "default" } };
      } else if (videoNode === "VHS_VideoCombine") {
        wf["9"] = { class_type: "VHS_VideoCombine", inputs: { images: ["8", 0], frame_rate: fps, loop_count: 0, filename_prefix: prefix, format: "video/h264-mp4", pingpong: false, save_output: true } };
      } else {
        wf["9"] = { class_type: "SaveWEBM", inputs: { images: ["8", 0], filename_prefix: prefix, codec: "vp9", fps: fps, crf: 32.0 } };
      }
      return wf;
    }

    if (model.type === "video") {
      if (model.loader === "CheckpointLoaderSimple") {
        wf["1"] = { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: model.unet } };
      } else {
        wf["1"] = { class_type: "UNETLoader", inputs: { unet_name: model.unet, weight_dtype: "default" } };
        wf["2"] = { class_type: "CLIPLoader", inputs: { clip_name: model.clip || "umt5_xxl_fp8_e4m3fn_scaled.safetensors", type: model.clipType || "wan" } };
        wf["3"] = { class_type: "VAELoader", inputs: { vae_name: model.vae || "wan2.2_vae.safetensors" } };
      }

      const modelOut = attachLora(["1", 0]);
      const clipOut = model.loader === "CheckpointLoaderSimple" ? ["1", 1] : ["2", 0];
      const vaeOut = model.loader === "CheckpointLoaderSimple" ? ["1", 2] : ["3", 0];

      wf["4"] = { class_type: "CLIPTextEncode", inputs: { text: cleanPrompt, clip: clipOut } };
      wf["5"] = { class_type: "CLIPTextEncode", inputs: { text: cleanNeg, clip: clipOut } };

      const latentInputs = {
        vae: vaeOut,
        width: width,
        height: height,
        length: Math.min(121, frames || 81),
        batch_size: batch
      };

      if (uploadedRefName) {
        wf["12"] = { class_type: "LoadImage", inputs: { image: uploadedRefName } };
        latentInputs.start_image = ["12", 0];
      }

      wf["6"] = { class_type: "Wan22ImageToVideoLatent", inputs: latentInputs };
      wf["7"] = {
        class_type: "KSampler",
        inputs: {
          model: modelOut,
          positive: ["4", 0],
          negative: ["5", 0],
          latent_image: ["6", 0],
          seed: seed,
          steps: steps,
          cfg: cfg,
          sampler_name: sampler,
          scheduler: scheduler,
          denoise: 1.0
        }
      };
      wf["8"] = { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: vaeOut } };

      if (videoNode === "SaveAnimatedWEBP") {
        wf["9"] = {
          class_type: "SaveAnimatedWEBP",
          inputs: {
            images: ["8", 0],
            filename_prefix: prefix,
            fps: fps,
            lossless: false,
            quality: 85,
            method: "default"
          }
        };
      } else if (videoNode === "VHS_VideoCombine") {
        wf["9"] = {
          class_type: "VHS_VideoCombine",
          inputs: {
            images: ["8", 0],
            frame_rate: fps,
            loop_count: 0,
            filename_prefix: prefix,
            format: "video/h264-mp4",
            pingpong: false,
            save_output: true
          }
        };
      } else {
        wf["9"] = {
          class_type: "SaveWEBM",
          inputs: {
            images: ["8", 0],
            filename_prefix: prefix,
            codec: "vp9",
            fps: fps,
            crf: 32.0
          }
        };
      }
      return wf;
    }

    if (model.id === "flux1_dev") {
      const chosenFlux = fluxFile || model.unet;
      if (chosenFlux.toLowerCase().endsWith(".gguf")) {
        wf["1"] = { class_type: "UnetLoaderGGUF", inputs: { unet_name: chosenFlux } };
      } else {
        wf["1"] = { class_type: "UNETLoader", inputs: { unet_name: chosenFlux, weight_dtype: "default" } };
      }
      const modelOut = attachLora(["1", 0]);
      wf["2"] = {
        class_type: "DualCLIPLoader",
        inputs: {
          clip_name1: model.clip || "t5xxl_fp8_e4m3fn.safetensors",
          clip_name2: model.clip2 || "clip_l.safetensors",
          type: "flux"
        }
      };
      wf["3"] = { class_type: "VAELoader", inputs: { vae_name: model.vae || "ae.safetensors" } };
      wf["4"] = { class_type: "CLIPTextEncode", inputs: { text: cleanPrompt, clip: ["2", 0] } };
      wf["41"] = { class_type: "FluxGuidance", inputs: { conditioning: ["4", 0], guidance: cfg } };
      wf["5"] = { class_type: "CLIPTextEncode", inputs: { text: cleanNeg, clip: ["2", 0] } };

      if (uploadedRefName && denoise < 0.99) {
        wf["12"] = { class_type: "LoadImage", inputs: { image: uploadedRefName } };
        wf["13"] = { class_type: "ImageScale", inputs: { image: ["12", 0], upscale_method: "lanczos", width: width, height: height, crop: "center" } };
        wf["6"] = { class_type: "VAEEncode", inputs: { pixels: ["13", 0], vae: ["3", 0] } };
      } else {
        wf["6"] = { class_type: "EmptySD3LatentImage", inputs: { width: width, height: height, batch_size: batch } };
      }

      wf["7"] = {
        class_type: "KSampler",
        inputs: {
          model: modelOut,
          positive: ["41", 0],
          negative: ["5", 0],
          latent_image: ["6", 0],
          seed: seed,
          steps: steps,
          cfg: 1.0,
          sampler_name: sampler,
          scheduler: scheduler,
          denoise: denoise
        }
      };
      wf["8"] = { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: ["3", 0] } };
      wf["9"] = { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: prefix } };
      return wf;
    }

    // Z-Image Turbo BF16 & Custom Image Models
    if (model.loader === "CheckpointLoaderSimple") {
      wf["1"] = { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: model.unet } };
    } else {
      wf["1"] = { class_type: "UNETLoader", inputs: { unet_name: model.unet, weight_dtype: "default" } };
      wf["2"] = { class_type: "CLIPLoader", inputs: { clip_name: model.clip || "qwen_3_4b.safetensors", type: model.clipType || "lumina2" } };
      wf["3"] = { class_type: "VAELoader", inputs: { vae_name: model.vae || "ae.safetensors" } };
    }

    const modelOut = attachLora(["1", 0]);
    const clipOut = model.loader === "CheckpointLoaderSimple" ? ["1", 1] : ["2", 0];
    const vaeOut = model.loader === "CheckpointLoaderSimple" ? ["1", 2] : ["3", 0];

    wf["4"] = { class_type: "CLIPTextEncode", inputs: { text: cleanPrompt, clip: clipOut } };
    wf["5"] = { class_type: "CLIPTextEncode", inputs: { text: cleanNeg, clip: clipOut } };

    if (uploadedRefName && denoise < 0.99) {
      wf["12"] = { class_type: "LoadImage", inputs: { image: uploadedRefName } };
      wf["13"] = { class_type: "ImageScale", inputs: { image: ["12", 0], upscale_method: "lanczos", width: width, height: height, crop: "center" } };
      wf["6"] = { class_type: "VAEEncode", inputs: { pixels: ["13", 0], vae: vaeOut } };
    } else {
      wf["6"] = { class_type: "EmptySD3LatentImage", inputs: { width: width, height: height, batch_size: batch } };
    }

    wf["7"] = {
      class_type: "KSampler",
      inputs: {
        model: modelOut,
        positive: ["4", 0],
        negative: ["5", 0],
        latent_image: ["6", 0],
        seed: seed,
        steps: steps,
        cfg: cfg,
        sampler_name: sampler,
        scheduler: scheduler,
        denoise: denoise
      }
    };
    wf["8"] = { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: vaeOut } };
    wf["9"] = { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: prefix } };
    return wf;
  }

  function setProgress(text, pct) {
    $("progressBox").classList.remove("hidden");
    $("progressText").textContent = text;
    $("progressBar").style.width = Math.max(0, Math.min(100, pct)) + "%";
  }

  async function startGeneration() {
    if (state.isGenerating) return;
    const baseUrl = cleanUrl($("serverUrlInput").value || state.serverUrl);
    if (!baseUrl) {
      toast("Not connected to Colab GPU yet — tap 🚀 Launch Colab GPU");
      return;
    }
    setServerUrl(baseUrl, true);

    const preModel = getSelectedModel();
    let rawPrompt = $("promptInput").value.trim();
    if (!rawPrompt) {
      if (preModel && preModel.id === "wan_animate_2_14b") {
        rawPrompt = "The character performs the motion naturally, high quality, detailed";
      } else {
        toast("Enter a prompt first");
        return;
      }
    }

    state.isGenerating = true;
    state.abortPoll = false;
    $("btnStartGen").disabled = true;
    $("btnStopGen").classList.remove("hidden");

    try {
      const model = getSelectedModel();
      const rawNeg = $("negPromptInput").value.trim();
      let combinedPrompt = rawPrompt;
      if (state.attachedRef && state.attachedRef.anchor) {
        const anc = state.attachedRef.anchor.trim();
        if (anc && !combinedPrompt.toLowerCase().includes(anc.toLowerCase().slice(0, 20))) {
          combinedPrompt = anc + ", " + combinedPrompt;
        }
      }
      const styled = applyLearnedStyle(combinedPrompt, rawNeg);

      let uploadedRefName = null;
      let multiRefNames = null;
      let phantomUnet = null;
      let uploadedDrivingVideoName = null;
      let width = snap16(parseInt($("widthInput").value, 10) || 832);
      let height = snap16(parseInt($("heightInput").value, 10) || 480);
      let frames = computeWanFrames();
      let fps = parseInt($("fpsSelect").value, 10) || 24;
      let steps = parseInt($("stepsInput").value, 10) || (model.defaultSteps || 20);
      let cfg = parseFloat($("cfgInput").value);
      if (isNaN(cfg) || cfg <= 0) cfg = model.defaultCfg || 5.0;
      if (model.id === "wan22_5b" && cfg < 3 && !state.userEditedCfg) cfg = 5.0;
      const denoise = model.type === "video" ? 1.0 : (parseFloat($("denoiseInput").value) || 1.0);
      const sampler = $("samplerSelect").value;
      const scheduler = $("schedulerSelect").value;
      let seed = parseInt($("seedInput").value, 10);
      if (isNaN(seed) || seed < 0) {
        seed = Math.floor(Math.random() * 4294967295);
      }
      const batch = Math.max(1, Math.min(4, parseInt($("batchInput").value, 10) || 1));

      if (model.id === "wan_animate_2_14b") {
        if (!state.attachedRef || !state.attachedRef.dataUrl) {
          throw new Error("Attach a character photo first (tap 📷 / Character Ref)");
        }
        const drivingState = window.__cs && window.__cs.getDrivingVideoState ? window.__cs.getDrivingVideoState() : null;
        if (!drivingState || (!drivingState.serverName && !drivingState.file && !drivingState.url)) {
          throw new Error("Pick a Driving Video or pull one from Video Ref first");
        }
        setProgress("Checking Wan-Animate models on Colab...", 8);
        try {
          const [dwRes, unetRes] = await Promise.all([
            fetch(baseUrl + "/object_info/DWPreprocessor"),
            fetch(baseUrl + "/object_info/UNETLoader")
          ]);
          const dwJson = dwRes.ok ? await dwRes.json() : {};
          const unetJson = unetRes.ok ? await unetRes.json() : {};
          const hasDw = !!(dwJson && dwJson.DWPreprocessor);
          const unetOpts = (unetJson && unetJson.UNETLoader && unetJson.UNETLoader.input && unetJson.UNETLoader.input.required && unetJson.UNETLoader.input.required.unet_name && unetJson.UNETLoader.input.required.unet_name[0]) || [];
          const hasModel = Array.isArray(unetOpts) && unetOpts.includes(model.unet);
          if (!hasDw || !hasModel) {
            throw new Error("Wan-Animate models or DWPose node not found on this Colab session. Re-run the v4.2.0 Colab notebook.");
          }
        } catch (chkErr) {
          if (String(chkErr.message || "").includes("not found on this Colab")) throw chkErr;
        }
        setProgress("Uploading character photo...", 12);
        uploadedRefName = await uploadRefImageToComfy(baseUrl, state.attachedRef.dataUrl);
        setProgress("Preparing driving video on Colab...", 17);
        uploadedDrivingVideoName = await uploadVideoToComfy(baseUrl, drivingState);
        fps = 16;
        if (drivingState.meta && drivingState.meta.width > 0 && drivingState.meta.height > 0) {
          const maxSide = 640;
          const sc = Math.min(1, maxSide / Math.max(drivingState.meta.width, drivingState.meta.height));
          width = Math.max(256, Math.round((drivingState.meta.width * sc) / 16) * 16);
          height = Math.max(256, Math.round((drivingState.meta.height * sc) / 16) * 16);
        } else {
          width = Math.min(640, width);
          height = Math.min(640, height);
        }
        if (drivingState.meta && drivingState.meta.duration > 0.5) {
          const targetF = Math.min(121, Math.round(drivingState.meta.duration * 16));
          frames = Math.min(121, 4 * Math.max(4, Math.round((targetF - 1) / 4)) + 1);
        } else {
          frames = 77;
        }
        steps = 6;
        cfg = 1.0;
      } else if (state.attachedRef && state.attachedRef.dataUrl) {
        const refPhotos = Array.isArray(state.attachedRef.photos) && state.attachedRef.photos.length
          ? state.attachedRef.photos
          : [state.attachedRef.dataUrl];
        if (model.type === "video" && refPhotos.length >= 2) {
          setProgress("Uploading " + refPhotos.length + " reference images to Colab...", 10);
          const uploadedAll = [];
          for (let i = 0; i < refPhotos.length; i += 4) {
            const chunk = refPhotos.slice(i, i + 4);
            const names = await Promise.all(chunk.map((d) => uploadRefImageToComfy(baseUrl, d)));
            uploadedAll.push(...names);
            setProgress("Uploaded " + uploadedAll.length + "/" + refPhotos.length + " refs...", 10 + Math.round(6 * uploadedAll.length / refPhotos.length));
          }
          setProgress("Picking best refs & ensuring Phantom model...", 18);
          const prepRes = await fetch(baseUrl + "/comfy_studio/prepare_multi_ref", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filenames: uploadedAll, max_refs: 4 })
          });
          if (prepRes.status === 404 || prepRes.status === 405) {
            throw new Error("Multi-image video needs the v4.3.0 Colab helper. Re-run the Colab cell once, then generate again.");
          }
          const prepJson = await prepRes.json();
          if (!prepRes.ok || !prepJson || !prepJson.ok) {
            throw new Error((prepJson && prepJson.error) || ("Multi-ref prep failed (" + prepRes.status + ")"));
          }
          multiRefNames = prepJson.selected || uploadedAll.slice(0, 4);
          phantomUnet = prepJson.unet;
          uploadedRefName = multiRefNames[0];
        } else {
          setProgress("Uploading reference image to Colab...", 12);
          uploadedRefName = await uploadRefImageToComfy(baseUrl, state.attachedRef.dataUrl);
        }
      }

      if (model.id === "wan22_i2v_a14b" && !phantomUnet) {
        setProgress("Ensuring Wan 2.2 I2V A14B models on Colab (on-demand)...", 19);
        const eRes = await fetch(baseUrl + "/comfy_studio/ensure_wan22_a14b", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        if (eRes.status === 404 || eRes.status === 405) {
          throw new Error("Wan 2.2 I2V A14B needs the v4.3.1 Colab helper. Re-run the Colab cell once.");
        }
        const eJson = await eRes.json();
        if (!eRes.ok || !eJson || !eJson.ok) {
          throw new Error((eJson && eJson.error) || ("Wan 2.2 I2V A14B prep failed (" + eRes.status + ")"));
        }
      }

      const workflow = buildWorkflow({
        model,
        prompt: styled.prompt,
        negPrompt: styled.negPrompt,
        width,
        height,
        frames,
        fps,
        videoNode: $("videoNodeSelect").value,
        steps,
        cfg,
        denoise,
        sampler,
        scheduler,
        seed,
        batch,
        uploadedRefName,
        multiRefNames,
        phantomUnet,
        uploadedDrivingVideoName,
        loraName: state.attachedRef ? state.attachedRef.lora : "",
        loraStrength: state.attachedRef ? state.attachedRef.loraStrength : 0.85,
        fluxFile: $("fluxFileSelect").value
      });

      setProgress("Submitting workflow to ComfyUI...", 22);
      const clientId = "cs_" + Math.random().toString(36).slice(2, 10);
      const submitRes = await fetch(baseUrl + "/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: workflow, client_id: clientId })
      });
      if (!submitRes.ok) {
        const errText = await submitRes.text();
        throw new Error("ComfyUI rejected workflow: " + errText.slice(0, 200));
      }
      const submitJson = await submitRes.json();
      const promptId = submitJson.prompt_id;
      if (!promptId) throw new Error("No prompt_id returned");

      setProgress("Queued on Colab GPU (ID " + promptId.slice(0, 8) + ")...", 35);

      let outputItem = null;
      let polls = 0;
      while (!state.abortPoll && polls < 450) {
        await new Promise((r) => setTimeout(r, 2000));
        polls++;
        const hRes = await fetch(baseUrl + "/history/" + promptId);
        if (hRes.ok) {
          const hJson = await hRes.json();
          const entry = hJson[promptId];
          if (entry && entry.outputs) {
            for (const nodeKey of Object.keys(entry.outputs)) {
              const out = entry.outputs[nodeKey];
              const list = out.videos || out.gifs || out.images;
              if (list && list.length > 0) {
                outputItem = list[0];
                break;
              }
            }
            if (outputItem) break;
          }
          if (entry && entry.status && entry.status.status_str === "error") {
            throw new Error("ComfyUI execution error — check Colab logs");
          }
        }
        const pct = Math.min(92, 35 + polls * 1.5);
        setProgress("Generating on Colab GPU... (" + polls * 2 + "s)", pct);
      }

      if (state.abortPoll) {
        setProgress("Cancelled by user.", 0);
        return;
      }
      if (!outputItem) {
        throw new Error("Timed out waiting for ComfyUI output");
      }

      const viewUrl =
        baseUrl +
        "/view?filename=" +
        encodeURIComponent(outputItem.filename) +
        "&subfolder=" +
        encodeURIComponent(outputItem.subfolder || "") +
        "&type=" +
        encodeURIComponent(outputItem.type || "output");

      const lowerName = (outputItem.filename || "").toLowerCase();
      const isVideo = lowerName.endsWith(".mp4") || lowerName.endsWith(".webm") || lowerName.endsWith(".mov");
      const mimeType = lowerName.endsWith(".mp4")
        ? "video/mp4"
        : lowerName.endsWith(".webm")
        ? "video/webm"
        : lowerName.endsWith(".webp")
        ? "image/webp"
        : lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")
        ? "image/jpeg"
        : "image/png";

      state.lastOutput = {
        url: viewUrl,
        filename: outputItem.filename,
        subfolder: outputItem.subfolder || "",
        type: outputItem.type || "output",
        mimeType,
        isVideo,
        prompt: rawPrompt,
        negPrompt: rawNeg,
        settings: { width, height, steps, cfg, seed, aspect: state.activeAspect, modelName: model.name }
      };

      renderOutput(state.lastOutput);

      state.learning.history.unshift({
        filename: outputItem.filename,
        modelName: model.name,
        prompt: rawPrompt,
        negPrompt: rawNeg,
        date: new Date().toLocaleTimeString(),
        feedback: null,
        url: viewUrl,
        mimeType: mimeType,
        isVideo: isVideo
      });
      if (state.learning.history.length > 40) state.learning.history.length = 40;
      saveJson("cs_learning", state.learning);
      renderLearningTab();

      if (state.autoSave) {
        setProgress("Auto-saving to phone gallery...", 96);
        await saveOutputToPhone(state.lastOutput);
      }

      setProgress("Done! Seed: " + seed, 100);
    } catch (e) {
      checkRelayNow(false);
      setProgress("Error: " + (e.message || e), 0);
      toast("Error: " + (e.message || e));
    } finally {
      state.isGenerating = false;
      $("btnStartGen").disabled = false;
      $("btnStopGen").classList.add("hidden");
    }
  }

  async function stopGeneration() {
    state.abortPoll = true;
    const baseUrl = cleanUrl(state.serverUrl);
    if (baseUrl) {
      fetch(baseUrl + "/interrupt", { method: "POST" }).catch(() => {});
    }
    toast("Interrupt sent to ComfyUI");
  }

  function renderOutput(out) {
    $("outputCard").classList.remove("hidden");
    $("outputMeta").textContent = out.filename + " • Seed " + out.settings.seed;
    const wrap = $("outputMediaWrap");
    if (out.isVideo) {
      wrap.innerHTML =
        '<video class="output-media" controls autoplay loop muted playsinline src="' +
        escapeAttr(out.url) +
        '"></video>';
    } else {
      wrap.innerHTML = '<img class="output-media" src="' + escapeAttr(out.url) + '" alt="output" />';
    }
    $("outputCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function saveOutputToPhone(out) {
    if (!out) return;
    if (hasBridge() && window.AndroidBridge.saveFromUrl) {
      const raw = window.AndroidBridge.saveFromUrl(out.url, out.filename, out.mimeType);
      try {
        const res = JSON.parse(raw);
        if (res.ok) {
          toast("Saved to phone: " + res.path);
          return true;
        }
        toast("Save failed: " + res.error);
        return false;
      } catch (e) {
        toast("Save error");
        return false;
      }
    }
    const a = document.createElement("a");
    a.href = out.url;
    a.download = out.filename;
    a.click();
    toast("Download started");
    return true;
  }

  async function saveBase64ToPhone(filename, mimeType, base64OrDataUrl) {
    if (hasBridge() && window.AndroidBridge.saveBase64File) {
      const raw = window.AndroidBridge.saveBase64File(filename, mimeType, base64OrDataUrl);
      const res = JSON.parse(raw);
      if (res.ok) {
        toast("Saved: " + res.path);
        return true;
      }
      toast("Save error: " + res.error);
      return false;
    }
    const a = document.createElement("a");
    a.href = base64OrDataUrl.startsWith("data:") ? base64OrDataUrl : "data:" + mimeType + ";base64," + base64OrDataUrl;
    a.download = filename;
    a.click();
    return true;
  }

  // ---------- Characters Tab ----------
  function fileToCompressedDataUrl(file, maxDim) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          c.getContext("2d").drawImage(img, 0, 0, w, h);
          resolve(c.toDataURL("image/jpeg", 0.88));
        };
        img.onerror = () => resolve(reader.result);
        img.src = reader.result;
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  function renderDraftCharPhotos() {
    $("charPhotosCount").textContent = state.draftCharPhotos.length + " selected";
    $("charPhotoPreview").innerHTML = state.draftCharPhotos
      .map(
        (d, i) =>
          '<img src="' +
          escapeAttr(d) +
          '" style="width:48px;height:48px;object-fit:cover;border-radius:8px;border:1px solid #28314f;" onclick="window.__removeDraftPhoto(' +
          i +
          ')" title="Tap to remove" />'
      )
      .join("");
  }

  window.__removeDraftPhoto = function (i) {
    state.draftCharPhotos.splice(i, 1);
    renderDraftCharPhotos();
  };

  async function saveCharacter() {
    const name = $("charNameInput").value.trim();
    if (!name) {
      toast("Enter a character name");
      return;
    }
    const obj = {
      id: state.editingCharId || "char_" + Date.now(),
      name,
      anchor: $("charAnchorInput").value.trim(),
      lora: $("charLoraInput").value.trim(),
      loraStrength: parseFloat($("charLoraStrength").value) || 0.85,
      photos: state.draftCharPhotos.slice()
    };
    await idbPutChar(obj);
    resetCharForm();
    await renderCharactersList();
    toast("Character saved: " + name);
  }

  function resetCharForm() {
    state.editingCharId = null;
    state.draftCharPhotos = [];
    $("charNameInput").value = "";
    $("charAnchorInput").value = "";
    $("charLoraInput").value = "";
    $("charLoraStrength").value = "0.85";
    $("btnCancelCharEdit").classList.add("hidden");
    renderDraftCharPhotos();
  }

  async function renderCharactersList() {
    const chars = await idbGetAllChars();
    $("charTotalBadge").textContent = String(chars.length);
    if (!chars.length) {
      $("charList").innerHTML = '<div class="muted">No characters yet. Create one above to reuse their face, anchor prompt, and LoRA.</div>';
      return;
    }
    $("charList").innerHTML = chars
      .map((c) => {
        const thumb = c.photos && c.photos[0]
          ? '<img class="char-img" src="' + escapeAttr(c.photos[0]) + '" alt="char" />'
          : '<div class="char-img" style="display:flex;align-items:center;justify-content:center;font-size:24px;">👤</div>';
        return (
          '<div class="char-card">' +
          thumb +
          '<div class="grow" style="min-width:0;">' +
          '<div style="font-weight:800;font-size:14px;">' + escapeHtml(c.name) + "</div>" +
          '<div class="muted" style="font-size:11px;margin:2px 0;">' + escapeHtml((c.anchor || "No prompt anchor").slice(0, 90)) + "</div>" +
          (c.lora ? '<div class="badge badge-purple" style="margin-bottom:6px;">LoRA: ' + escapeHtml(c.lora) + "</div>" : "") +
          '<div class="row mt-8">' +
          '<button class="btn-sm btn-emerald" onclick="window.__useChar(\'' + escapeAttr(c.id) + '\')">⚡ Use in Generate</button>' +
          '<button class="btn-sm" onclick="window.__editChar(\'' + escapeAttr(c.id) + '\')">Edit</button>' +
          '<button class="btn-sm btn-danger" onclick="window.__delChar(\'' + escapeAttr(c.id) + '\')">Del</button>' +
          '<button class="btn-sm btn-emerald" onclick="window.__saveCharPhotos(\'' + escapeAttr(c.id) + '\')">💾 Save</button>' +
          "</div></div></div>"
        );
      })
      .join("");
  }

  window.__useChar = async function (id) {
    const chars = await idbGetAllChars();
    const c = chars.find((x) => x.id === id);
    if (!c) return;
    setAttachedRef({
      dataUrl: (c.photos && c.photos[0]) || null,
      photos: Array.isArray(c.photos) ? c.photos.slice() : [],
      label: "Character: " + c.name,
      characterId: c.id,
      anchor: c.anchor || "",
      lora: c.lora || "",
      loraStrength: c.loraStrength || 0.85
    });
    if (c.anchor) {
      const cur = $("promptInput").value.trim();
      if (!cur) $("promptInput").value = c.anchor;
    }
    switchTab("generate");
    toast("Character attached: " + c.name);
  };

  window.__editChar = async function (id) {
    const chars = await idbGetAllChars();
    const c = chars.find((x) => x.id === id);
    if (!c) return;
    state.editingCharId = c.id;
    $("charNameInput").value = c.name || "";
    $("charAnchorInput").value = c.anchor || "";
    $("charLoraInput").value = c.lora || "";
    $("charLoraStrength").value = c.loraStrength || 0.85;
    state.draftCharPhotos = (c.photos || []).slice();
    $("btnCancelCharEdit").classList.remove("hidden");
    renderDraftCharPhotos();
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  window.__saveCharPhotos = async function (id) {
    const chars = await idbGetAllChars();
    const c = chars.find((x) => x.id === id);
    if (!c || !c.photos || !c.photos.length) {
      toast("This character has no reference photos");
      return;
    }
    for (let i = 0; i < c.photos.length; i++) {
      const safe = String(c.name || "character").replace(/[^a-zA-Z0-9_-]+/g, "_");
      await saveBase64ToPhone("ComfyStudio_" + safe + "_" + (i + 1) + ".jpg", "image/jpeg", c.photos[i]);
    }
  };

  window.__delChar = async function (id) {
    await idbDeleteChar(id);
    await renderCharactersList();
    toast("Character deleted");
  };

  // ---------- Video Reference Tab ----------
  function addCapturedFrame(dataUrl, label) {
    state.capturedFrames.unshift({ dataUrl, label });
    if (state.capturedFrames.length > 16) state.capturedFrames.length = 16;
    renderCapturedFrames();
  }

  function renderCapturedFrames() {
    const grid = $("capturedFramesGrid");
    const empty = $("framesEmpty");
    if (!state.capturedFrames.length) {
      grid.innerHTML = "";
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");
    grid.innerHTML = state.capturedFrames
      .map(
        (f, i) =>
          '<div class="frame-item">' +
          '<img src="' + escapeAttr(f.dataUrl) + '" alt="frame" />' +
          '<div class="muted" style="font-size:10px;margin-bottom:4px;">' + escapeHtml(f.label) + "</div>" +
          '<div class="row">' +
          '<button class="btn-sm btn-emerald grow" onclick="window.__sendFrameToGen(' + i + ')">⚡ Use in Generate</button>' +
          '<button class="btn-sm" onclick="window.__saveFrame(' + i + ')">💾 Save Frame</button>' +
          "</div></div>"
      )
      .join("");
  }

  window.__sendFrameToGen = function (i) {
    const f = state.capturedFrames[i];
    if (!f) return;
    setAttachedRef({
      dataUrl: f.dataUrl,
      label: "Video Ref: " + f.label,
      characterId: null,
      anchor: "",
      lora: "",
      loraStrength: 0.85
    });
    switchTab("generate");
    toast("Reference frame sent to Generate!");
  };

  window.__saveFrame = function (i) {
    const f = state.capturedFrames[i];
    if (!f) return;
    saveBase64ToPhone("ComfyStudio_Frame_" + Date.now() + ".jpg", "image/jpeg", f.dataUrl);
  };

  function captureCurrentVideoFrame(labelOverride) {
    const video = $("refVideoPlayer");
    if (!video || !video.videoWidth) {
      toast("Load a video first");
      return null;
    }
    const c = document.createElement("canvas");
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL("image/jpeg", 0.92);
    const lbl = labelOverride || "Frame @ " + video.currentTime.toFixed(1) + "s";
    addCapturedFrame(dataUrl, lbl);
    return dataUrl;
  }

  async function autoGrab4Frames() {
    const video = $("refVideoPlayer");
    if (!video || !video.duration || isNaN(video.duration)) {
      toast("Wait for video metadata to load");
      return;
    }
    const marks = [0.15, 0.4, 0.65, 0.85];
    $("videoRefStatus").textContent = "Grabbing 4 key frames...";
    for (const m of marks) {
      await new Promise((resolve) => {
        const onSeeked = () => {
          video.removeEventListener("seeked", onSeeked);
          captureCurrentVideoFrame("Key " + Math.round(m * 100) + "% (" + video.currentTime.toFixed(1) + "s)");
          resolve();
        };
        video.addEventListener("seeked", onSeeked);
        video.currentTime = Math.min(video.duration - 0.1, video.duration * m);
      });
    }
    $("videoRefStatus").textContent = "Captured 4 key frames!";
    toast("4 key frames captured!");
  }

  async function fetchVideoFromUrl() {
    const url = $("videoUrlInput").value.trim();
    if (!url) {
      toast("Paste a video or webpage URL first");
      return;
    }
    $("videoRefStatus").textContent = "Fetching reference from URL...";
    try {
      if (hasBridge() && window.AndroidBridge.fetchUrlMeta) {
        const raw = window.AndroidBridge.fetchUrlMeta(url);
        const meta = JSON.parse(raw);
        if (!meta.ok) throw new Error(meta.error || "Fetch failed");

        if (meta.type === "video" && meta.videoUrl) {
          $("refVideoPlayer").src = meta.videoUrl;
          $("videoPlayerWrap").classList.remove("hidden");
          $("videoRefStatus").textContent = "Loaded direct video! Scrub & tap Capture Frame.";
          return;
        }
        if (meta.type === "image" && meta.base64) {
          addCapturedFrame("data:" + meta.mimeType + ";base64," + meta.base64, "Web Image Ref");
          $("videoRefStatus").textContent = "Extracted reference image from URL!";
          toast("Reference image captured!");
          return;
        }
        if (meta.videoUrl) {
          $("refVideoPlayer").src = meta.videoUrl;
          $("videoPlayerWrap").classList.remove("hidden");
        }
        if (meta.base64) {
          addCapturedFrame("data:" + (meta.mimeType || "image/jpeg") + ";base64," + meta.base64, (meta.title || "Web Video").slice(0, 32));
          $("videoRefStatus").textContent = "Extracted reference frame from: " + (meta.title || url);
          toast("Reference frame extracted!");
          return;
        }
        $("videoRefStatus").textContent = "Page loaded, but no direct video/thumbnail metadata found. Try a direct MP4/WebM or YouTube link.";
      } else {
        $("refVideoPlayer").src = url;
        $("videoPlayerWrap").classList.remove("hidden");
        $("videoRefStatus").textContent = "Loaded URL into player.";
      }
    } catch (e) {
      $("videoRefStatus").textContent = "Error: " + (e.message || e);
      toast("Fetch failed: " + (e.message || e));
    }
  }

  // ---------- Export / Import Full Backup ----------
  async function exportFullBackup() {
    const chars = await idbGetAllChars();
    const payload = {
      app: "ComfyStudio",
      version: 1,
      exportedAt: new Date().toISOString(),
      serverUrl: state.serverUrl,
      autoSave: state.autoSave,
      customModels: state.customModels,
      presets: state.presets,
      learning: state.learning,
      characters: chars
    };
    const jsonStr = JSON.stringify(payload, null, 2);
    const b64 = btoa(unescape(encodeURIComponent(jsonStr)));
    const fname = "ComfyStudio_Backup_" + new Date().toISOString().slice(0, 10) + ".json";
    await saveBase64ToPhone(fname, "application/json", b64);
  }

  async function importFullBackup(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (data.serverUrl) setServerUrl(data.serverUrl, true);
      if (typeof data.autoSave === "boolean") {
        state.autoSave = data.autoSave;
        saveJson("cs_auto_save", state.autoSave);
        $("autoSaveToggle").checked = state.autoSave;
      }
      if (Array.isArray(data.customModels)) {
        state.customModels = data.customModels;
        saveJson("cs_custom_models", state.customModels);
      }
      if (Array.isArray(data.presets)) {
        state.presets = data.presets;
        saveJson("cs_presets", state.presets);
      }
      if (data.learning && typeof data.learning === "object") {
        state.learning = data.learning;
        saveJson("cs_learning", state.learning);
      }
      if (Array.isArray(data.characters)) {
        for (const c of data.characters) {
          if (c && c.id) await idbPutChar(c);
        }
      }
      renderModelSelect(true);
      renderPresets();
      renderLearningTab();
      await renderCharactersList();
      toast("Backup restored successfully!");
    } catch (e) {
      toast("Import failed: " + (e.message || e));
    }
  }

  // ---------- Navigation & Utils ----------
  function switchTab(tabName) {
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === "tab-" + tabName));
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeAttr(s) {
    return escapeHtml(s).replace(/'/g, "&#39;");
  }

  // ---------- Init & Event Bindings ----------
  function init() {
    let savedUrl = localStorage.getItem("cs_server_url") || "";
    if (!savedUrl && hasBridge() && window.AndroidBridge.getPref) {
      savedUrl = window.AndroidBridge.getPref("server_url", "") || "";
    }
    setServerUrl(savedUrl, false);

    const savedRuntime = localStorage.getItem("cs_runtime") || "G4";
    if ($("runtimeSelect")) {
      $("runtimeSelect").value = COLAB_NOTEBOOKS[savedRuntime] ? savedRuntime : "G4";
      updateRoutingLabel();
      $("runtimeSelect").addEventListener("change", () => {
        localStorage.setItem("cs_runtime", selectedRuntime());
        updateRoutingLabel();
      });
    }
    $("btnLaunchColab").addEventListener("click", () => {
      const url = COLAB_NOTEBOOKS[selectedRuntime()] || COLAB_NOTEBOOKS.G4;
      if (hasBridge() && window.AndroidBridge.openExternalUrl) {
        window.AndroidBridge.openExternalUrl(url);
      } else {
        window.open(url, "_blank");
      }
    });
    $("btnCopySetup").addEventListener("click", () => copyText(COLAB_SETUP_CELL, "Colab Setup Cell"));
    $("btnPasteConnect").addEventListener("click", () => pasteAndConnect(false));
    $("btnCopyActiveUrl").addEventListener("click", () => {
      if (!state.serverUrl) toast("No active URL to copy");
      else copyText(state.serverUrl, "Active Pinggy URL");
    });
    $("btnTestConn").addEventListener("click", testConnection);
    $("btnCheckModels").addEventListener("click", () => checkInstalledModels(true));
    $("serverUrlInput").addEventListener("change", () => setServerUrl($("serverUrlInput").value, true));

    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.addEventListener("click", () => switchTab(b.dataset.tab));
    });

    renderModelSelect(false);
    $("modelSelect").addEventListener("change", () => onModelChange(true));
    $("btnOpenAddModel").addEventListener("click", openAddModelModal);
    $("btnOpenAddModel2").addEventListener("click", openAddModelModal);
    $("btnSaveCustomModel").addEventListener("click", saveCustomModel);
    $("btnCopyModelWget").addEventListener("click", copyModelWgetCommand);

    renderPresets();
    $("presetSelect").addEventListener("change", loadSelectedPreset);
    $("btnSavePreset").addEventListener("click", saveCurrentPreset);
    $("btnDelPreset").addEventListener("click", deleteSelectedPreset);

    document.querySelectorAll("#qualityPills .pill").forEach((b) => b.addEventListener("click", () => selectQuality(b.dataset.q)));
    document.querySelectorAll("#aspectPills .pill").forEach((b) => b.addEventListener("click", () => selectAspect(b.dataset.ar)));
    $("widthInput").addEventListener("input", updateResBadge);
    $("heightInput").addEventListener("input", updateResBadge);

    bindSliderPair("duration", updateFrameCountDisplay);
    $("fpsSelect").addEventListener("change", updateFrameCountDisplay);
    bindSliderPair("steps");
    bindSliderPair("cfg", () => { state.userEditedCfg = true; });
    bindSliderPair("denoise");

    $("btnRandomSeed").addEventListener("click", () => {
      $("seedInput").value = Math.floor(Math.random() * 4294967295);
    });

    $("btnPickRefPhoto").addEventListener("click", () => $("refPhotoInput").click());
    $("refPhotoInput").addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      const added = [];
      for (const f of files) {
        added.push(await fileToCompressedDataUrl(f, 1280));
      }
      const existing = (state.attachedRef && Array.isArray(state.attachedRef.photos)) ? state.attachedRef.photos.slice() : [];
      const merged = existing.concat(added);
      setAttachedRef({
        dataUrl: merged[0],
        photos: merged,
        label: merged.length > 1 ? "Reference Photos" : ("Photo: " + files[0].name),
        characterId: state.attachedRef ? state.attachedRef.characterId : null,
        anchor: state.attachedRef ? state.attachedRef.anchor : "",
        lora: state.attachedRef ? state.attachedRef.lora : "",
        loraStrength: state.attachedRef ? state.attachedRef.loraStrength : 0.85
      });
      e.target.value = "";
    });
    $("btnClearRef").addEventListener("click", () => setAttachedRef(null));

    $("autoSaveToggle").checked = !!state.autoSave;
    $("autoSaveToggle").addEventListener("change", (e) => {
      state.autoSave = e.target.checked;
      saveJson("cs_auto_save", state.autoSave);
    });
    $("btnStartGen").addEventListener("click", startGeneration);
    $("btnStopGen").addEventListener("click", stopGeneration);

    $("btnSaveOutput").addEventListener("click", () => saveOutputToPhone(state.lastOutput));
    $("btnLikeOutput").addEventListener("click", () => recordFeedback(true));
    $("btnDislikeOutput").addEventListener("click", () => recordFeedback(false));
    $("btnUseOutputRef").addEventListener("click", async () => {
      if (!state.lastOutput || state.lastOutput.isVideo) {
        toast("Use Video Ref tab to grab frames from a video");
        return;
      }
      try {
        const resp = await fetch(state.lastOutput.url);
        const blob = await resp.blob();
        const reader = new FileReader();
        reader.onload = () => {
          setAttachedRef({ dataUrl: reader.result, label: "Generated: " + state.lastOutput.filename, characterId: null, anchor: "", lora: "", loraStrength: 0.85 });
          toast("Output attached as reference!");
        };
        reader.readAsDataURL(blob);
      } catch (e) {
        toast("Could not attach output");
      }
    });

    $("btnPickCharPhotos").addEventListener("click", () => $("charPhotosInput").click());
    $("charPhotosInput").addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      for (const f of files) {
        const d = await fileToCompressedDataUrl(f, 1024);
        state.draftCharPhotos.push(d);
      }
      renderDraftCharPhotos();
      e.target.value = "";
    });
    $("btnSaveChar").addEventListener("click", saveCharacter);
    $("btnCancelCharEdit").addEventListener("click", resetCharForm);
    $("loraColabCode").textContent = LORA_TRAIN_CELL;
    $("btnOpenLoraHelper").addEventListener("click", () => openModal("loraModal"));
    $("btnCopyLoraCode").addEventListener("click", () => copyText(LORA_TRAIN_CELL, "Colab LoRA Cell"));
    renderCharactersList();

    $("btnFetchVideoUrl").addEventListener("click", fetchVideoFromUrl);
    $("btnPickLocalVideo").addEventListener("click", () => $("localVideoInput").click());
    $("localVideoInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const objUrl = URL.createObjectURL(f);
      $("refVideoPlayer").src = objUrl;
      $("videoPlayerWrap").classList.remove("hidden");
      $("videoRefStatus").textContent = "Loaded phone video: " + f.name;
      e.target.value = "";
    });
    $("btnCaptureFrame").addEventListener("click", () => {
      if (captureCurrentVideoFrame()) toast("Frame captured!");
    });
    $("btnAutoGrab4").addEventListener("click", autoGrab4Frames);
    $("btnClearFrames").addEventListener("click", () => {
      state.capturedFrames = [];
      renderCapturedFrames();
    });

    $("autoStyleToggle").addEventListener("change", (e) => {
      state.learning.autoApply = e.target.checked;
      saveJson("cs_learning", state.learning);
      renderLearningTab();
    });
    $("btnAddLikedToken").addEventListener("click", () => {
      const t = $("addLikedTokenInput").value.trim().toLowerCase();
      if (!t) return;
      state.learning.likedTokens[t] = (state.learning.likedTokens[t] || 0) + 3;
      $("addLikedTokenInput").value = "";
      saveJson("cs_learning", state.learning);
      renderLearningTab();
    });
    $("btnAddDislikedToken").addEventListener("click", () => {
      const t = $("addDislikedTokenInput").value.trim().toLowerCase();
      if (!t) return;
      state.learning.dislikedTokens[t] = (state.learning.dislikedTokens[t] || 0) + 3;
      $("addDislikedTokenInput").value = "";
      saveJson("cs_learning", state.learning);
      renderLearningTab();
    });
    $("btnExportBackup").addEventListener("click", exportFullBackup);
    $("btnImportBackup").addEventListener("click", () => $("importBackupInput").click());
    $("importBackupInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) importFullBackup(f);
      e.target.value = "";
    });
    $("btnResetLearning").addEventListener("click", () => {
      if (!window.confirm("Reset all learned tokens and history?")) return;
      state.learning = {
        autoApply: true,
        likedTokens: {},
        dislikedTokens: {},
        aspectCounts: {},
        stepsSum: 0,
        cfgSum: 0,
        likedCount: 0,
        history: []
      };
      saveJson("cs_learning", state.learning);
      renderLearningTab();
      toast("Learning memory reset");
    });

    renderLearningTab();
    updateFrameCountDisplay();
    updateResBadge();

    if (savedUrl) {
      testConnection();
    }
  }

  window.__cs = {
    state, $, toast, copyText, loadJson, saveJson, cleanUrl, setServerUrl,
    getAllModels, getSelectedModel, renderModelSelect, onModelChange,
    buildWorkflow, uploadRefImageToComfy, uploadVideoToComfy, setRelayTopic, checkRelayNow, sanitizePromptForEncoder, saveOutputToPhone, saveBase64ToPhone,
    setProgress, applyLearnedStyle, snap16, renderOutput, setAttachedRef,
    dataUrlToBlob, idbGetAllChars, renderLearningTab, renderPresets, switchTab
  };
  document.addEventListener("DOMContentLoaded", init);
})();
