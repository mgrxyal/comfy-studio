
import base64, json, pathlib

b64 = pathlib.Path("/workspace/comfy-studio-apk/helper/helper.b64").read_text().strip()
decoded = base64.b64decode(b64)
assert b"/comfy_studio/grab_url" in decoded
assert b"/comfy_studio/stitch" in decoded
assert b"/comfy_studio/postprocess" in decoded
assert b"/comfy_studio/enhance_prompt" in decoded
assert b"/comfy_studio/merge_clips" in decoded
assert b"/comfy_studio/restore" in decoded
assert b"/comfy_studio/ai_audio" in decoded
assert b"/comfy_studio/face_swap" in decoded
assert b"/comfy_studio/lipsync" in decoded
compile(decoded, "comfy_studio_helper", "exec")
print("v3 helper verified:", len(decoded), "bytes")

cell = """# Comfy Studio v4.0 — One Cell, Just Tap Play!
!nvidia-smi --query-gpu=name,memory.total --format=csv,noheader

# ComfyUI (skip clone if already present)
!test -d /content/ComfyUI || (git clone -q https://github.com/comfyanonymous/ComfyUI.git /content/ComfyUI && pip install -q -r /content/ComfyUI/requirements.txt)

!pip install -q pinggy yt-dlp
!mkdir -p /content/ComfyUI/models/diffusion_models /content/ComfyUI/models/text_encoders /content/ComfyUI/models/vae /content/ComfyUI/custom_nodes/comfy_studio_helper /content/ComfyUI/output/comfy_studio_refs /content/ComfyUI/output/comfy_studio_post

# Wan 2.2 Video 5B
!wget -q --show-progress -c https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors -O /content/ComfyUI/models/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors
!wget -q --show-progress -c https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors -O /content/ComfyUI/models/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors
!wget -q --show-progress -c https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/vae/wan2.2_vae.safetensors -O /content/ComfyUI/models/vae/wan2.2_vae.safetensors

# Z-Image Turbo BF16 + Qwen 3 4B + VAE
!wget -q --show-progress -c https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/diffusion_models/z_image_turbo_bf16.safetensors -O /content/ComfyUI/models/diffusion_models/z_image_turbo_bf16.safetensors
!wget -q --show-progress -c https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors -O /content/ComfyUI/models/text_encoders/qwen_3_4b.safetensors
!wget -q --show-progress -c https://huggingface.co/cocktailpeanut/xulf-dev/resolve/main/ae.safetensors -O /content/ComfyUI/models/vae/ae.safetensors

# Comfy Studio v4 Helper Node (yt-dlp + stitch + merge + restore + ai_audio + face_swap + lipsync)
import base64
open("/content/ComfyUI/custom_nodes/comfy_studio_helper/__init__.py", "wb").write(base64.b64decode("__B64__"))
print("Comfy Studio v4 helper installed!")

# Start ComfyUI in the background and wait until it is ready
import os, sys, time, json, subprocess, collections, urllib.request
from urllib.parse import quote

comfy_log_path = "/content/comfyui.log"

def cs_log_tail(n=40):
    try:
        with open(comfy_log_path, "r", errors="replace") as f:
            return "".join(collections.deque(f, maxlen=n))
    except OSError:
        return "(no ComfyUI log available)"

def cs_probe(url):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "ComfyStudio/4.0.1"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            if resp.status == 200:
                json.loads(resp.read().decode("utf-8"))
                return True
    except Exception:
        pass
    return False

comfy_proc = globals().get("comfy_proc")
if comfy_proc is not None and comfy_proc.poll() is None:
    print("Stopping the previous ComfyUI process before restarting...", flush=True)
    comfy_proc.terminate()
    try:
        comfy_proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        comfy_proc.kill()
        comfy_proc.wait()

comfy_log = open(comfy_log_path, "w")
comfy_proc = subprocess.Popen(
    [sys.executable, "-u", "main.py", "--listen", "0.0.0.0", "--port", "8188", "--enable-cors-header", "*"],
    cwd="/content/ComfyUI",
    stdout=comfy_log,
    stderr=subprocess.STDOUT,
    start_new_session=True,
)

cs_started = time.monotonic()
cs_last_report = cs_started
print("Starting ComfyUI. Waiting for the server before opening the tunnel...", flush=True)
while True:
    if comfy_proc.poll() is not None:
        raise RuntimeError("ComfyUI exited during startup (code " + str(comfy_proc.returncode) + "). Last log lines:\\n" + cs_log_tail())
    if cs_probe("http://127.0.0.1:8188/system_stats"):
        print("ComfyUI is ready.", flush=True)
        break
    cs_now = time.monotonic()
    if cs_now - cs_started >= 15 * 60:
        comfy_proc.terminate()
        raise TimeoutError("ComfyUI did not become ready within 15 minutes. Last log lines:\\n" + cs_log_tail())
    if cs_now - cs_last_report >= 10:
        print("Still waiting for ComfyUI... " + str(int(cs_now - cs_started)) + "s elapsed", flush=True)
        cs_last_report = cs_now
    time.sleep(2)

# Start Pinggy tunnel only after ComfyUI is ready
import pinggy
from IPython.display import display, HTML

tunnel = globals().get("tunnel")
if tunnel is not None:
    try:
        tunnel.stop()
    except Exception:
        pass
tunnel = pinggy.start_tunnel(forwardto="localhost:8188")
urls = tunnel.urls if isinstance(tunnel.urls, (list, tuple)) else [tunnel.urls]
https_url = next((str(u) for u in urls if str(u).startswith("https://")), None)
if not https_url:
    raise RuntimeError("Pinggy did not return a public HTTPS URL: " + str(urls))
https_url = https_url.rstrip("/")

print("Checking public tunnel: " + https_url, flush=True)
for cs_attempt in range(1, 11):
    if comfy_proc.poll() is not None:
        raise RuntimeError("ComfyUI stopped while checking the tunnel. Last log lines:\\n" + cs_log_tail())
    if cs_probe(https_url + "/system_stats"):
        print("Public tunnel is ready.", flush=True)
        break
    print("Tunnel not ready yet (attempt " + str(cs_attempt) + "/10).", flush=True)
    if cs_attempt < 10:
        time.sleep(3)
else:
    raise RuntimeError("The public Pinggy tunnel did not answer /system_stats after 10 attempts: " + https_url + "\\nLast ComfyUI log lines:\\n" + cs_log_tail())

print("OPEN THIS LINK:", https_url, flush=True)
deep_link = "comfystudio://connect?url=" + quote(https_url, safe="")
display(HTML(f'<div style="margin:12px 0;"><a href="{deep_link}" style="display:inline-block;padding:16px 24px;background:linear-gradient(135deg,#10b981,#059669);color:#ffffff;font-weight:900;border-radius:14px;text-decoration:none;font-size:17px;box-shadow:0 4px 14px rgba(16,185,129,0.4);">⚡ OPEN COMFY STUDIO &amp; AUTO-CONNECT</a></div>'))

# Keep the cell alive and stream ComfyUI logs
print("Comfy Studio is running. Leave this cell running while using the app. Log: " + comfy_log_path, flush=True)
with open(comfy_log_path, "r", errors="replace") as cs_tail:
    cs_tail.seek(0, os.SEEK_END)
    try:
        while True:
            cs_chunk = cs_tail.read()
            if cs_chunk:
                print(cs_chunk, end="", flush=True)
            if comfy_proc.poll() is not None:
                raise RuntimeError("ComfyUI stopped unexpectedly (code " + str(comfy_proc.returncode) + "). Last log lines:\\n" + cs_log_tail())
            time.sleep(3)
    except KeyboardInterrupt:
        print("Stopped watching the log.", flush=True)
""".replace("__B64__", b64)

lines = cell.splitlines(keepends=True)
out = pathlib.Path("/workspace/comfy-studio-apk/notebooks")
out.mkdir(exist_ok=True)
for gpu in ["G4", "A100", "L4"]:
    nb = {
        "nbformat": 4,
        "nbformat_minor": 0,
        "metadata": {
            "colab": {"provenance": [], "gpuType": gpu},
            "accelerator": "GPU",
            "kernelspec": {"name": "python3", "display_name": "Python 3"},
        },
        "cells": [
            {
                "cell_type": "code",
                "metadata": {"id": "comfy-studio-setup"},
                "source": lines,
                "execution_count": None,
                "outputs": [],
            }
        ],
    }
    p = out / ("ComfyStudio-%s.ipynb" % gpu)
    p.write_text(json.dumps(nb, indent=1))
    print(p.name, p.stat().st_size)
