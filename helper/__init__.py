import os
import uuid
import base64
import subprocess
from aiohttp import web
from server import PromptServer

NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}

ROOT = "/content/ComfyUI"
OUT_DIR = os.path.join(ROOT, "output")
REF_DIR = os.path.join(OUT_DIR, "comfy_studio_refs")
POST_DIR = os.path.join(OUT_DIR, "comfy_studio_post")
IN_DIR = os.path.join(ROOT, "input")


def _run(cmd, timeout=600):
    return subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=timeout)


def _resolve_media(filename, subfolder="", media_type="output"):
    base = IN_DIR if media_type == "input" else OUT_DIR
    clean_name = os.path.basename(str(filename or ""))
    clean_sub = str(subfolder or "").strip().strip("/").replace("..", "")
    p = os.path.join(base, clean_sub, clean_name) if clean_sub else os.path.join(base, clean_name)
    if os.path.exists(p):
        return p
    for alt in (OUT_DIR, REF_DIR, POST_DIR, IN_DIR):
        cand = os.path.join(alt, clean_name)
        if os.path.exists(cand):
            return cand
    return None


@PromptServer.instance.routes.post("/comfy_studio/grab_url")
async def comfy_studio_grab_url(request):
    try:
        data = await request.json()
    except Exception:
        data = {}
    url = str(data.get("url") or "").strip()
    try:
        frames_n = int(data.get("frames") or 6)
    except Exception:
        frames_n = 6
    frames_n = max(1, min(12, frames_n))
    if not url.startswith("http://") and not url.startswith("https://"):
        return web.json_response({"ok": False, "error": "Missing or invalid url"}, status=400)

    os.makedirs(REF_DIR, exist_ok=True)
    os.makedirs(IN_DIR, exist_ok=True)
    token = uuid.uuid4().hex[:10]
    outtmpl = os.path.join(REF_DIR, "ref_" + token + ".%(ext)s")
    cmd = [
        "yt-dlp",
        "-f", "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b",
        "--merge-output-format", "mp4",
        "--no-playlist",
        "-o", outtmpl,
        "--print", "after_move:%(title)s",
        "--no-simulate",
        url,
    ]
    proc = _run(cmd, timeout=300)
    if proc.returncode != 0:
        proc = _run(["yt-dlp", "--no-playlist", "-o", outtmpl, url], timeout=300)

    files = sorted([f for f in os.listdir(REF_DIR) if f.startswith("ref_" + token + ".") and not f.endswith(".part")])
    if not files:
        err = (proc.stderr or proc.stdout or "yt-dlp failed")[-500:]
        return web.json_response({"ok": False, "error": err}, status=500)

    video_name = files[0]
    for f in files:
        if f.lower().endswith(".mp4"):
            video_name = f
            break
    video_path = os.path.join(REF_DIR, video_name)
    title = video_name
    if proc.stdout:
        lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
        if lines:
            title = lines[-1]

    duration = 0.0
    probe = _run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", video_path], timeout=60)
    try:
        duration = float((probe.stdout or "0").strip())
    except Exception:
        duration = 0.0

    frames = []
    for i in range(frames_n):
        t = duration * (i + 0.5) / frames_n if duration > 0.2 else float(i)
        fname = "cs_ref_" + token + "_" + str(i + 1) + ".jpg"
        fpath = os.path.join(IN_DIR, fname)
        _run(["ffmpeg", "-y", "-ss", "%.3f" % t, "-i", video_path, "-frames:v", "1", "-q:v", "2", fpath], timeout=120)
        if os.path.exists(fpath) and os.path.getsize(fpath) > 0:
            frames.append({
                "filename": fname,
                "url": "/view?filename=" + fname + "&type=input",
            })

    # Place a copy/hardlink in ComfyUI input/ so LoadVideo can use it directly without re-uploading
    import shutil
    drive_ext = os.path.splitext(video_name)[1] or ".mp4"
    input_video_name = "cs_drive_" + token + drive_ext
    input_video_path = os.path.join(IN_DIR, input_video_name)
    try:
        if os.path.exists(input_video_path):
            os.remove(input_video_path)
        os.link(video_path, input_video_path)
    except Exception:
        try:
            shutil.copy2(video_path, input_video_path)
        except Exception:
            input_video_name = ""

    vw, vh = 0, 0
    vprobe = _run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=s=x:p=0", video_path], timeout=30)
    try:
        parts = (vprobe.stdout or "").strip().splitlines()[0].split("x")
        if len(parts) == 2:
            vw, vh = int(parts[0]), int(parts[1])
    except Exception:
        pass

    return web.json_response({
        "ok": True,
        "title": title,
        "video_url": "/view?filename=" + video_name + "&subfolder=comfy_studio_refs&type=output",
        "filename": video_name,
        "subfolder": "comfy_studio_refs",
        "input_filename": input_video_name,
        "width": vw,
        "height": vh,
        "duration": duration,
        "frames": frames,
    })


@PromptServer.instance.routes.post("/comfy_studio/upload_video")
async def comfy_studio_upload_video(request):
    import shutil
    os.makedirs(IN_DIR, exist_ok=True)
    token = uuid.uuid4().hex[:10]
    ctype = (request.content_type or "").lower()
    out_name = ""
    out_path = ""
    if "multipart/" in ctype:
        reader = await request.multipart()
        while True:
            part = await reader.next()
            if part is None:
                break
            if part.name in ("video", "file", "image"):
                orig = os.path.basename(part.filename or "driving.mp4")
                ext = os.path.splitext(orig)[1] or ".mp4"
                out_name = "cs_drive_" + token + ext
                out_path = os.path.join(IN_DIR, out_name)
                with open(out_path, "wb") as f:
                    while True:
                        chunk = await part.read_chunk(1024 * 1024)
                        if not chunk:
                            break
                        f.write(chunk)
                break
    else:
        try:
            data = await request.json()
        except Exception:
            data = {}
        src = _resolve_media(data.get("filename"), data.get("subfolder", ""), data.get("type", "output"))
        if not src:
            return web.json_response({"ok": False, "error": "Source video not found"}, status=404)
        ext = os.path.splitext(src)[1] or ".mp4"
        out_name = "cs_drive_" + token + ext
        out_path = os.path.join(IN_DIR, out_name)
        try:
            os.link(src, out_path)
        except Exception:
            shutil.copy2(src, out_path)

    if not out_path or not os.path.exists(out_path) or os.path.getsize(out_path) == 0:
        return web.json_response({"ok": False, "error": "No video received"}, status=400)

    vw, vh, dur = 0, 0, 0.0
    p1 = _run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=s=x:p=0", out_path], timeout=30)
    try:
        parts = (p1.stdout or "").strip().splitlines()[0].split("x")
        if len(parts) == 2:
            vw, vh = int(parts[0]), int(parts[1])
    except Exception:
        pass
    p2 = _run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", out_path], timeout=30)
    try:
        dur = float((p2.stdout or "0").strip())
    except Exception:
        pass
    return web.json_response({"ok": True, "name": out_name, "width": vw, "height": vh, "duration": dur})


@PromptServer.instance.routes.post("/comfy_studio/stitch")
async def comfy_studio_stitch(request):
    try:
        data = await request.json()
    except Exception:
        data = {}
    clips = data.get("clips") or []
    if not isinstance(clips, list) or len(clips) == 0:
        return web.json_response({"ok": False, "error": "No clips provided"}, status=400)

    os.makedirs(POST_DIR, exist_ok=True)
    token = uuid.uuid4().hex[:10]
    norm_paths = []
    for idx, c in enumerate(clips):
        if isinstance(c, dict):
            src = _resolve_media(c.get("filename"), c.get("subfolder", ""), c.get("type", "output"))
        else:
            src = _resolve_media(str(c))
        if not src:
            continue
        norm = os.path.join(POST_DIR, "seg_%s_%02d.mp4" % (token, idx))
        p = _run([
            "ffmpeg", "-y", "-i", src,
            "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=24",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "fast", "-crf", "18",
            "-an", norm
        ], timeout=300)
        if p.returncode == 0 and os.path.exists(norm):
            norm_paths.append(norm)

    if not norm_paths:
        return web.json_response({"ok": False, "error": "Could not resolve or normalize clips"}, status=500)

    list_file = os.path.join(POST_DIR, "list_%s.txt" % token)
    with open(list_file, "w", encoding="utf-8") as f:
        for np in norm_paths:
            f.write("file '%s'\n" % np.replace("'", "'\\''"))

    out_name = "ComfyStudio_Movie_%s.mp4" % token
    out_path = os.path.join(POST_DIR, out_name)
    proc = _run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", list_file, "-c", "copy", out_path], timeout=300)
    if proc.returncode != 0 or not os.path.exists(out_path):
        return web.json_response({"ok": False, "error": (proc.stderr or "stitch failed")[-400:]}, status=500)

    return web.json_response({
        "ok": True,
        "filename": out_name,
        "subfolder": "comfy_studio_post",
        "type": "output",
        "video_url": "/view?filename=" + out_name + "&subfolder=comfy_studio_post&type=output",
        "clip_count": len(norm_paths),
    })


@PromptServer.instance.routes.post("/comfy_studio/postprocess")
async def comfy_studio_postprocess(request):
    try:
        data = await request.json()
    except Exception:
        data = {}
    op = str(data.get("op") or "").strip().lower()
    src = _resolve_media(data.get("filename"), data.get("subfolder", ""), data.get("type", "output"))
    if not src:
        return web.json_response({"ok": False, "error": "Source media not found on Colab"}, status=404)

    os.makedirs(POST_DIR, exist_ok=True)
    token = uuid.uuid4().hex[:8]
    lower = src.lower()
    is_video = lower.endswith((".mp4", ".webm", ".mov", ".mkv", ".gif"))

    if op == "upscale":
        import shutil
        scale = int(data.get("scale") or 2)
        scale = 4 if scale >= 4 else 2
        if await _comfy_has_node("SeedVR2Conditioning"):
            try:
                diff_dir = os.path.join(ROOT, "models", "diffusion_models")
                vae_dir = os.path.join(ROOT, "models", "vae")
                free_gb = shutil.disk_usage("/content").free / (1024.0 ** 3)
                m7 = "seedvr2_7b_fp8_e4m3fn.safetensors"
                m3 = "seedvr2_3b_fp8_e4m3fn.safetensors"
                mv = "seedvr2_ema_vae_fp16.safetensors"
                if os.path.exists(os.path.join(diff_dir, m7)) and os.path.getsize(os.path.join(diff_dir, m7)) > 1_000_000_000:
                    chosen_sr = m7
                elif free_gb >= 11.0:
                    _download_model_file("https://huggingface.co/Comfy-Org/SeedVR2/resolve/main/diffusion_models/" + m7, os.path.join(diff_dir, m7))
                    chosen_sr = m7
                elif os.path.exists(os.path.join(diff_dir, m3)) and os.path.getsize(os.path.join(diff_dir, m3)) > 1_000_000_000:
                    chosen_sr = m3
                elif free_gb >= 5.0:
                    _download_model_file("https://huggingface.co/Comfy-Org/SeedVR2/resolve/main/diffusion_models/" + m3, os.path.join(diff_dir, m3))
                    chosen_sr = m3
                else:
                    chosen_sr = None
                if chosen_sr:
                    _download_model_file("https://huggingface.co/Comfy-Org/SeedVR2/resolve/main/vae/" + mv, os.path.join(vae_dir, mv))
                    in_name = _stage_to_input(src, "cs_sr_")
                    sw, sh, sfps = _probe_media_dims(src)
                    sw, sh = sw or 1024, sh or 1024
                    max_long = 1920 if is_video else 3840
                    max_short = 1080 if is_video else 2160
                    tw, th = sw * scale, sh * scale
                    lim = min(max_long / max(tw, th), max_short / min(tw, th), 1.0)
                    tw = max(256, int(round((tw * lim) / 16.0)) * 16)
                    th = max(256, int(round((th * lim) / 16.0)) * 16)
                    wf = {
                        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": chosen_sr, "weight_dtype": "default"}},
                        "2": {"class_type": "VAELoader", "inputs": {"vae_name": mv}},
                        "4": {"class_type": "ImageScale", "inputs": {"image": ["3", 0], "upscale_method": "lanczos", "width": tw, "height": th, "crop": "disabled"}},
                        "5": {"class_type": "SeedVR2Preprocess", "inputs": {"resized_images": ["4", 0]}},
                        "6": {"class_type": "VAEEncode", "inputs": {"pixels": ["5", 0], "vae": ["2", 0]}},
                        "7": {"class_type": "SeedVR2Conditioning", "inputs": {"model": ["1", 0], "vae_conditioning": ["6", 0]}},
                        "8": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "positive": ["7", 0], "negative": ["7", 1], "latent_image": ["6", 0], "seed": int(uuid.uuid4().int % 2147483647), "steps": 1, "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0}},
                        "9": {"class_type": "VAEDecode", "inputs": {"samples": ["8", 0], "vae": ["2", 0]}},
                        "10": {"class_type": "SeedVR2PostProcessing", "inputs": {"images": ["9", 0], "original_resized_images": ["4", 0], "color_correction_method": "lab"}},
                    }
                    if is_video:
                        wf["30"] = {"class_type": "LoadVideo", "inputs": {"file": in_name}}
                        wf["3"] = {"class_type": "GetVideoComponents", "inputs": {"video": ["30", 0]}}
                        wf["11"] = {"class_type": "CreateVideo", "inputs": {"images": ["10", 0], "fps": max(8, int(round(sfps or 24))), "audio": ["3", 1]}}
                        wf["12"] = {"class_type": "SaveVideo", "inputs": {"video": ["11", 0], "filename_prefix": "CS_SeedVR2_" + token, "format": "auto", "codec": "auto"}}
                    else:
                        wf["3"] = {"class_type": "LoadImage", "inputs": {"image": in_name}}
                        wf["12"] = {"class_type": "SaveImage", "inputs": {"images": ["10", 0], "filename_prefix": "CS_SeedVR2_" + token}}
                    _, fn, sub, tp = await _run_comfy_workflow(wf, timeout=540)
                    return web.json_response({"ok": True, "op": op, "engine": chosen_sr, "filename": fn, "subfolder": sub, "type": tp, "is_video": is_video, "url": "/view?filename=" + fn + ("&subfolder=" + sub if sub else "") + "&type=" + tp})
            except Exception as _sr_err:
                print("[ComfyStudio] SeedVR2 fallback to ffmpeg:", _sr_err, flush=True)
        vf = "scale=iw*%d:ih*%d:flags=lanczos,unsharp=5:5:0.8:3:3:0.4" % (scale, scale)
        if is_video:
            out_name = "CS_Upscale%dx_%s.mp4" % (scale, token)
            out_path = os.path.join(POST_DIR, out_name)
            cmd = ["ffmpeg", "-y", "-i", src, "-vf", vf + ",scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "fast", "-crf", "17", "-c:a", "copy", out_path]
        else:
            out_name = "CS_Upscale%dx_%s.png" % (scale, token)
            out_path = os.path.join(POST_DIR, out_name)
            cmd = ["ffmpeg", "-y", "-i", src, "-vf", vf, out_path]
        proc = _run(cmd, timeout=420)
    elif op == "fps_smooth":
        fps = int(data.get("fps") or 60)
        fps = 32 if fps <= 36 else 60
        is_video = True
        if await _comfy_has_node("FrameInterpolate"):
            try:
                fi_dir = os.path.join(ROOT, "models", "frame_interpolation")
                rife_name = "rife_v4.26.safetensors"
                rife_path = os.path.join(fi_dir, rife_name)
                if not (os.path.exists(rife_path) and os.path.getsize(rife_path) > 5_000_000):
                    os.makedirs(fi_dir, exist_ok=True)
                    p = _run(["curl", "-fSL", "--retry", "3", "-o", rife_path + ".part", "https://huggingface.co/Comfy-Org/Frame-Interpolation/resolve/main/frame_interpolation/" + rife_name], timeout=180)
                    if p.returncode == 0 and os.path.exists(rife_path + ".part") and os.path.getsize(rife_path + ".part") > 5_000_000:
                        os.replace(rife_path + ".part", rife_path)
                if os.path.exists(rife_path):
                    in_name = _stage_to_input(src, "cs_rife_")
                    _, _, sfps = _probe_media_dims(src)
                    mult = 4 if (sfps or 16) <= 18 and fps >= 50 else 2
                    target_fps = min(60, max(fps, int(round((sfps or 16) * mult))))
                    wf = {
                        "1": {"class_type": "LoadVideo", "inputs": {"file": in_name}},
                        "2": {"class_type": "GetVideoComponents", "inputs": {"video": ["1", 0]}},
                        "3": {"class_type": "FrameInterpolationModelLoader", "inputs": {"model_name": rife_name}},
                        "4": {"class_type": "FrameInterpolate", "inputs": {"interp_model": ["3", 0], "images": ["2", 0], "multiplier": mult}},
                        "5": {"class_type": "CreateVideo", "inputs": {"images": ["4", 0], "fps": target_fps, "audio": ["2", 1]}},
                        "6": {"class_type": "SaveVideo", "inputs": {"video": ["5", 0], "filename_prefix": "CS_RIFE_" + token, "format": "auto", "codec": "auto"}},
                    }
                    _, fn, sub, tp = await _run_comfy_workflow(wf, timeout=540)
                    return web.json_response({"ok": True, "op": op, "engine": rife_name, "filename": fn, "subfolder": sub, "type": tp, "is_video": True, "url": "/view?filename=" + fn + ("&subfolder=" + sub if sub else "") + "&type=" + tp})
            except Exception as _rife_err:
                print("[ComfyStudio] RIFE fallback to ffmpeg:", _rife_err, flush=True)
        out_name = "CS_Smooth%dfps_%s.mp4" % (fps, token)
        out_path = os.path.join(POST_DIR, out_name)
        vf = "minterpolate=fps=%d:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,scale=trunc(iw/2)*2:trunc(ih/2)*2" % fps
        proc = _run(["ffmpeg", "-y", "-i", src, "-vf", vf, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "fast", "-crf", "18", "-c:a", "copy", out_path], timeout=540)
    elif op == "face_fix":
        if await _comfy_has_node("FaceRestoreCFWithModel"):
            try:
                fr_dir = os.path.join(ROOT, "models", "facerestore_models")
                cf_name = "codeformer.pth"
                cf_path = os.path.join(fr_dir, cf_name)
                if not (os.path.exists(cf_path) and os.path.getsize(cf_path) > 100_000_000):
                    _download_model_file("https://github.com/sczhou/CodeFormer/releases/download/v0.1.0/codeformer.pth", cf_path)
                in_name = _stage_to_input(src, "cs_cf_")
                _, _, sfps = _probe_media_dims(src)
                wf = {
                    "2": {"class_type": "FaceRestoreModelLoader", "inputs": {"model_name": cf_name}},
                    "3": {"class_type": "FaceRestoreCFWithModel", "inputs": {"facerestore_model": ["2", 0], "image": ["1", 0], "facedetection": "retinaface_resnet50", "codeformer_fidelity": 0.6}},
                }
                if is_video:
                    wf["10"] = {"class_type": "LoadVideo", "inputs": {"file": in_name}}
                    wf["1"] = {"class_type": "GetVideoComponents", "inputs": {"video": ["10", 0]}}
                    wf["4"] = {"class_type": "CreateVideo", "inputs": {"images": ["3", 0], "fps": max(8, int(round(sfps or 24))), "audio": ["1", 1]}}
                    wf["5"] = {"class_type": "SaveVideo", "inputs": {"video": ["4", 0], "filename_prefix": "CS_CodeFormer_" + token, "format": "auto", "codec": "auto"}}
                else:
                    wf["1"] = {"class_type": "LoadImage", "inputs": {"image": in_name}}
                    wf["5"] = {"class_type": "SaveImage", "inputs": {"images": ["3", 0], "filename_prefix": "CS_CodeFormer_" + token}}
                _, fn, sub, tp = await _run_comfy_workflow(wf, timeout=420)
                return web.json_response({"ok": True, "op": op, "engine": cf_name, "filename": fn, "subfolder": sub, "type": tp, "is_video": is_video, "url": "/view?filename=" + fn + ("&subfolder=" + sub if sub else "") + "&type=" + tp})
            except Exception as _cf_err:
                print("[ComfyStudio] CodeFormer fallback to ffmpeg:", _cf_err, flush=True)
        vf = "hqdn3d=1.5:1.5:6:6,unsharp=5:5:1.0:5:5:0.5,eq=contrast=1.05:saturation=1.06"
        if is_video:
            out_name = "CS_FaceFix_%s.mp4" % token
            out_path = os.path.join(POST_DIR, out_name)
            cmd = ["ffmpeg", "-y", "-i", src, "-vf", vf + ",scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "fast", "-crf", "17", "-c:a", "copy", out_path]
        else:
            out_name = "CS_FaceFix_%s.png" % token
            out_path = os.path.join(POST_DIR, out_name)
            cmd = ["ffmpeg", "-y", "-i", src, "-vf", vf, out_path]
        proc = _run(cmd, timeout=360)
    elif op == "audio_mux":
        audio_b64 = str(data.get("audio_base64") or "")
        if not audio_b64:
            return web.json_response({"ok": False, "error": "Missing audio_base64"}, status=400)
        if "," in audio_b64:
            audio_b64 = audio_b64.split(",", 1)[1]
        audio_ext = str(data.get("audio_ext") or "mp3").replace(".", "")[:6]
        audio_path = os.path.join(POST_DIR, "aud_%s.%s" % (token, audio_ext))
        with open(audio_path, "wb") as f:
            f.write(base64.b64decode(audio_b64))
        out_name = "CS_Audio_%s.mp4" % token
        out_path = os.path.join(POST_DIR, out_name)
        proc = _run([
            "ffmpeg", "-y", "-i", src, "-i", audio_path,
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-shortest", out_path
        ], timeout=360)
        is_video = True
    else:
        return web.json_response({"ok": False, "error": "Unknown op: " + op}, status=400)

    if proc.returncode != 0 or not os.path.exists(out_path):
        return web.json_response({"ok": False, "error": (proc.stderr or "postprocess failed")[-400:]}, status=500)

    return web.json_response({
        "ok": True,
        "op": op,
        "filename": out_name,
        "subfolder": "comfy_studio_post",
        "type": "output",
        "is_video": is_video,
        "url": "/view?filename=" + out_name + "&subfolder=comfy_studio_post&type=output",
    })


_CS_ENH = {"tok": None, "model": None, "loading": False, "error": None}
_CS_ENH_LOCK = __import__("threading").Lock()
_CS_ENH_MID = "Qwen/Qwen3-4B-Instruct-2507"


def _cs_enhancer_load():
    try:
        try:
            import transformers  # noqa: F401
        except ImportError:
            _run(["pip", "install", "-q", "transformers", "accelerate"], timeout=300)
        import torch
        from transformers import AutoTokenizer, AutoModelForCausalLM
        tok = AutoTokenizer.from_pretrained(_CS_ENH_MID)
        dev = "cuda" if torch.cuda.is_available() else "cpu"
        dtype = torch.bfloat16 if dev == "cuda" else torch.float32
        mdl = AutoModelForCausalLM.from_pretrained(_CS_ENH_MID, torch_dtype=dtype)
        mdl.to(dev)
        mdl.eval()
        _CS_ENH["tok"], _CS_ENH["model"], _CS_ENH["error"] = tok, mdl, None
        print("[Comfy Studio] Prompt enhancer loaded", flush=True)
    except Exception as e:
        _CS_ENH["error"] = str(e)[:300]
        print("[Comfy Studio] Prompt enhancer load failed:", e, flush=True)
    finally:
        _CS_ENH["loading"] = False


def _cs_enhancer_start_load():
    with _CS_ENH_LOCK:
        if _CS_ENH["model"] is not None or _CS_ENH["loading"]:
            return
        _CS_ENH["loading"] = True
        _CS_ENH["error"] = None
    __import__("threading").Thread(target=_cs_enhancer_load, daemon=True).start()


def _cs_enhancer_generate(raw_prompt, for_video):
    import re
    import torch
    tok, mdl = _CS_ENH["tok"], _CS_ENH["model"]
    if for_video:
        sys_prompt = (
            "You write prompts for the Wan 2.x text/image-to-video diffusion model. "
            "Turn the user's request into ONE prompt that Wan follows precisely. "
            "Keep every subject, action and detail the user asked for, in their meaning, and make the requested action the clear focus. "
            "Write in present tense as one continuous shot, in this order: subject and appearance, the exact action and motion "
            "(what moves, how, speed, direction, start to end), setting, camera (shot size, angle, movement such as static, slow dolly in, pan, tracking), "
            "lighting and style that fit the request. Use concrete visual words, 60-120 words, no lists, no headings. "
            "Never add new people, objects or actions the user did not ask for and never change what they asked for. "
            "No refusals, warnings or censoring. Output ONLY the prompt."
        )
    else:
        sys_prompt = (
            "You write prompts for text-to-image diffusion models (Z-Image, FLUX). "
            "Turn the user's request into ONE prompt the model follows precisely. "
            "Keep every subject and detail the user asked for and make it the clear focus. "
            "Describe, in order: main subject and appearance, pose/action, setting, composition and framing, lighting, style and quality, "
            "using concrete visual words, 50-100 words, no lists. "
            "Never add new people or objects the user did not ask for. No refusals, warnings or censoring. Output ONLY the prompt."
        )
    messages = [{"role": "system", "content": sys_prompt}, {"role": "user", "content": raw_prompt}]
    text = tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    inputs = tok([text], return_tensors="pt").to(mdl.device)
    with _CS_ENH_LOCK, torch.no_grad():
        out_ids = mdl.generate(**inputs, max_new_tokens=220, do_sample=True, temperature=0.6, top_p=0.9,
                               pad_token_id=tok.eos_token_id)
    out = tok.decode(out_ids[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True).strip()
    out = re.sub(r"<think>.*?</think>", "", out, flags=re.S).strip()
    return out.strip('"').strip("'").strip()


@PromptServer.instance.routes.post("/comfy_studio/enhance_prompt")
async def comfy_studio_enhance_prompt(request):
    import asyncio
    try:
        data = await request.json()
    except Exception:
        data = {}
    prompt = str(data.get("prompt") or "").strip()
    is_video = bool(data.get("is_video"))
    if not prompt:
        return web.json_response({"ok": False, "enhanced": "", "error": "Empty prompt"}, status=400)
    if _CS_ENH["model"] is None:
        if _CS_ENH["error"] and not _CS_ENH["loading"]:
            err = _CS_ENH["error"]
            _cs_enhancer_start_load()
            return web.json_response({"ok": False, "enhanced": prompt, "error": "Enhancer failed to load: " + err + " (retrying)"})
        _cs_enhancer_start_load()
        return web.json_response({"ok": False, "loading": True, "enhanced": prompt,
                                  "error": "Enhancer model is loading on Colab (about 1-2 min the first time). Tap Enhance again shortly."})
    loop = asyncio.get_running_loop()
    try:
        enhanced = await asyncio.wait_for(loop.run_in_executor(None, _cs_enhancer_generate, prompt, is_video), timeout=60.0)
        if not enhanced:
            return web.json_response({"ok": False, "enhanced": prompt, "error": "Empty enhancer output"})
        import re as _cs_re
        if _cs_re.match(r"^\W*(i\s*(can.?t|cannot|won.?t|am unable|'m unable|'m sorry|am sorry)|sorry|i apologi[sz]e|as an ai)", enhanced, _cs_re.I):
            return web.json_response({"ok": False, "enhanced": prompt, "error": "Enhancer declined this prompt; your prompt was left unchanged"})
        return web.json_response({"ok": True, "enhanced": enhanced, "model": _CS_ENH_MID})
    except asyncio.TimeoutError:
        return web.json_response({"ok": False, "enhanced": prompt, "error": "Enhancer timed out"})
    except Exception as e:
        return web.json_response({"ok": False, "enhanced": prompt, "error": str(e)[:300]})

def _download_model_file(url, dest_path, timeout=1800):
    import shutil
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    if os.path.exists(dest_path) and os.path.getsize(dest_path) > 50_000_000:
        return False
    part = dest_path + ".part"
    if shutil.which("aria2c"):
        cmd = [
            "aria2c", "-x", "8", "-s", "8", "-k", "4M", "-c",
            "--file-allocation=none", "--console-log-level=warn",
            "-d", os.path.dirname(dest_path), "-o", os.path.basename(part), url
        ]
        p = _run(cmd, timeout=timeout)
        if p.returncode == 0 and os.path.exists(part) and os.path.getsize(part) > 50_000_000:
            os.replace(part, dest_path)
            return True
    p2 = _run(["curl", "-fSL", "-C", "-", "--retry", "3", "-o", part, url], timeout=timeout)
    if p2.returncode == 0 and os.path.exists(part) and os.path.getsize(part) > 50_000_000:
        os.replace(part, dest_path)
        return True
    err = (p2.stderr or p2.stdout or "download failed")[-300:]
    raise RuntimeError("Model download failed for %s: %s" % (os.path.basename(dest_path), err))


def _select_best_refs(filenames, max_refs=4):
    valid = []
    for fn in filenames:
        clean = os.path.basename(str(fn or "").strip())
        if not clean:
            continue
        p = _resolve_media(clean, "", "input")
        if p and os.path.exists(p):
            valid.append((clean, p))
    if len(valid) <= max_refs:
        return [c for c, _ in valid]
    try:
        from PIL import Image
        import numpy as np
        scored = []
        for clean, p in valid:
            with Image.open(p) as im:
                rgb = im.convert("RGB")
                w, h = rgb.size
                small = rgb.resize((256, 256))
                arr = np.asarray(small, dtype=np.float32)
                gray = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
                gx = np.diff(gray, axis=1)
                gy = np.diff(gray, axis=0)
                sharp = float(np.var(gx) + np.var(gy))
                res_score = min(w, h) / 1024.0
                hists = [np.histogram(arr[:, :, ch], bins=16, range=(0, 256))[0].astype(np.float32) for ch in range(3)]
                vec = np.concatenate(hists)
                norm = float(np.linalg.norm(vec)) or 1.0
                vec = vec / norm
                scored.append({"name": clean, "sharp": sharp, "res": res_score, "vec": vec})
        max_sharp = max(s["sharp"] for s in scored) or 1.0
        for s in scored:
            s["q"] = 0.7 * (s["sharp"] / max_sharp) + 0.3 * min(1.0, s["res"])
        scored.sort(key=lambda x: x["q"], reverse=True)
        picked = [scored[0]]
        pool = scored[1:]
        while len(picked) < max_refs and pool:
            best_idx = 0
            best_val = -1.0
            for idx, cand in enumerate(pool):
                max_sim = max(float(np.dot(cand["vec"], pk["vec"])) for pk in picked)
                val = 0.55 * cand["q"] + 0.45 * (1.0 - max_sim)
                if val > best_val:
                    best_val = val
                    best_idx = idx
            picked.append(pool.pop(best_idx))
        return [pk["name"] for pk in picked]
    except Exception:
        return [c for c, _ in valid[:max_refs]]


@PromptServer.instance.routes.post("/comfy_studio/prepare_multi_ref")
async def comfy_studio_prepare_multi_ref(request):
    import shutil
    try:
        data = await request.json()
    except Exception:
        data = {}
    filenames = data.get("filenames") or []
    try:
        max_refs = max(2, min(4, int(data.get("max_refs") or 4)))
    except Exception:
        max_refs = 4
    if not isinstance(filenames, list) or len(filenames) < 2:
        return web.json_response({"ok": False, "error": "Provide at least 2 reference images"}, status=400)

    selected = _select_best_refs(filenames, max_refs=max_refs)
    if len(selected) < 2:
        return web.json_response({"ok": False, "error": "Fewer than 2 uploaded reference images found on Colab"}, status=404)

    diff_dir = os.path.join(ROOT, "models", "diffusion_models")
    vae_dir = os.path.join(ROOT, "models", "vae")
    clip_dir = os.path.join(ROOT, "models", "text_encoders")
    free_gb = shutil.disk_usage("/content").free / (1024.0 ** 3)

    p14 = "Phantom-Wan-14B_fp8_e4m3fn.safetensors"
    p14_url = "https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Phantom-Wan-14B_fp8_e4m3fn.safetensors"
    p13 = "Phantom-Wan-1_3B_fp16.safetensors"
    p13_url = "https://huggingface.co/Kijai/WanVideo_comfy/resolve/main/Phantom-Wan-1_3B_fp16.safetensors"

    downloaded = False
    try:
        if os.path.exists(os.path.join(diff_dir, p14)) and os.path.getsize(os.path.join(diff_dir, p14)) > 1_000_000_000:
            chosen_unet = p14
        elif free_gb >= 18.0:
            downloaded = _download_model_file(p14_url, os.path.join(diff_dir, p14))
            chosen_unet = p14
        elif os.path.exists(os.path.join(diff_dir, p13)) and os.path.getsize(os.path.join(diff_dir, p13)) > 1_000_000_000:
            chosen_unet = p13
        elif free_gb >= 5.0:
            downloaded = _download_model_file(p13_url, os.path.join(diff_dir, p13))
            chosen_unet = p13
        else:
            return web.json_response({"ok": False, "error": "Low disk space on Colab (%.1f GB free; need >=5 GB for Phantom multi-ref)" % free_gb}, status=507)

        vae_path = os.path.join(vae_dir, "wan_2.1_vae.safetensors")
        if not (os.path.exists(vae_path) and os.path.getsize(vae_path) > 50_000_000):
            _download_model_file("https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/vae/wan_2.1_vae.safetensors", vae_path)
        clip_path = os.path.join(clip_dir, "umt5_xxl_fp8_e4m3fn_scaled.safetensors")
        if not (os.path.exists(clip_path) and os.path.getsize(clip_path) > 50_000_000):
            _download_model_file("https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors", clip_path)
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)}, status=500)

    return web.json_response({
        "ok": True,
        "selected": selected,
        "total_received": len(filenames),
        "unet": chosen_unet,
        "free_gb": round(free_gb, 1),
        "downloaded": downloaded,
    })


async def _comfy_has_node(node_name):
    import aiohttp
    try:
        async with aiohttp.ClientSession() as sess:
            async with sess.get("http://127.0.0.1:8188/object_info/" + node_name, timeout=aiohttp.ClientTimeout(total=8)) as r:
                if r.status != 200:
                    return False
                j = await r.json()
                return bool(j and node_name in j)
    except Exception:
        return False


async def _run_comfy_workflow(wf, timeout=600):
    import aiohttp, asyncio, time
    cid = "cs_pp_" + uuid.uuid4().hex[:8]
    async with aiohttp.ClientSession() as sess:
        async with sess.post("http://127.0.0.1:8188/prompt", json={"prompt": wf, "client_id": cid}, timeout=aiohttp.ClientTimeout(total=30)) as r:
            if r.status != 200:
                txt = await r.text()
                raise RuntimeError("ComfyUI prompt rejected: " + txt[:240])
            pj = await r.json()
            pid = pj.get("prompt_id")
            if not pid:
                raise RuntimeError("No prompt_id from ComfyUI")
        deadline = time.time() + timeout
        while time.time() < deadline:
            await asyncio.sleep(1.5)
            async with sess.get("http://127.0.0.1:8188/history/" + pid, timeout=aiohttp.ClientTimeout(total=15)) as hr:
                if hr.status != 200:
                    continue
                hj = await hr.json()
                entry = hj.get(pid)
                if not entry:
                    continue
                status = entry.get("status") or {}
                if status.get("status_str") == "error":
                    raise RuntimeError("ComfyUI workflow error")
                outputs = entry.get("outputs") or {}
                for nid, out in outputs.items():
                    for key in ("videos", "gifs", "images"):
                        arr = out.get(key) or []
                        if arr:
                            item = arr[0]
                            fn = item.get("filename")
                            sub = item.get("subfolder") or ""
                            tp = item.get("type") or "output"
                            resolved = _resolve_media(fn, sub, tp)
                            if resolved and os.path.exists(resolved):
                                return resolved, fn, sub, tp
                if status.get("completed"):
                    break
    raise RuntimeError("ComfyUI workflow timed out or produced no output")


def _stage_to_input(src, prefix="cs_pp_"):
    import shutil
    os.makedirs(IN_DIR, exist_ok=True)
    ext = os.path.splitext(src)[1] or ".png"
    in_name = prefix + uuid.uuid4().hex[:8] + ext
    in_path = os.path.join(IN_DIR, in_name)
    try:
        os.link(src, in_path)
    except Exception:
        shutil.copy2(src, in_path)
    return in_name


def _probe_media_dims(src):
    w, h, fps = 0, 0, 24.0
    p = _run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate", "-of", "csv=s=,:p=0", src], timeout=20)
    try:
        line = (p.stdout or "").strip().splitlines()[0]
        parts = line.split(",")
        if len(parts) >= 2:
            w, h = int(parts[0]), int(parts[1])
        if len(parts) >= 3 and "/" in parts[2]:
            num, den = parts[2].split("/", 1)
            if float(den) > 0:
                fps = float(num) / float(den)
        elif len(parts) >= 3 and parts[2]:
            fps = float(parts[2])
    except Exception:
        pass
    return w, h, fps


@PromptServer.instance.routes.post("/comfy_studio/ensure_wan22_a14b")
async def comfy_studio_ensure_wan22_a14b(request):
    import shutil
    diff_dir = os.path.join(ROOT, "models", "diffusion_models")
    vae_dir = os.path.join(ROOT, "models", "vae")
    clip_dir = os.path.join(ROOT, "models", "text_encoders")
    hi_name = "wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors"
    lo_name = "wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors"
    hi_path = os.path.join(diff_dir, hi_name)
    lo_path = os.path.join(diff_dir, lo_name)
    need_gb = 0.0
    if not (os.path.exists(hi_path) and os.path.getsize(hi_path) > 1_000_000_000):
        need_gb += 15.0
    if not (os.path.exists(lo_path) and os.path.getsize(lo_path) > 1_000_000_000):
        need_gb += 15.0
    free_gb = shutil.disk_usage("/content").free / (1024.0 ** 3)
    if need_gb > 0 and free_gb < need_gb + 2.0:
        return web.json_response({"ok": False, "error": "Need %.0f GB free on Colab for Wan 2.2 I2V A14B (only %.1f GB free)" % (need_gb + 2.0, free_gb)}, status=507)
    try:
        base_hf = "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files"
        if need_gb > 0:
            _download_model_file(base_hf + "/diffusion_models/" + hi_name, hi_path)
            _download_model_file(base_hf + "/diffusion_models/" + lo_name, lo_path)
        vae_path = os.path.join(vae_dir, "wan_2.1_vae.safetensors")
        if not (os.path.exists(vae_path) and os.path.getsize(vae_path) > 50_000_000):
            _download_model_file(base_hf + "/vae/wan_2.1_vae.safetensors", vae_path)
        clip_path = os.path.join(clip_dir, "umt5_xxl_fp8_e4m3fn_scaled.safetensors")
        if not (os.path.exists(clip_path) and os.path.getsize(clip_path) > 50_000_000):
            _download_model_file(base_hf + "/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors", clip_path)
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)}, status=500)
    return web.json_response({"ok": True, "high": hi_name, "low": lo_name, "free_gb": round(free_gb, 1)})


def _cs_prefetch_enhancer():
    try:
        try:
            import transformers  # noqa: F401
        except ImportError:
            _run(["pip", "install", "-q", "transformers", "accelerate"], timeout=300)
        from huggingface_hub import snapshot_download
        snapshot_download("Qwen/Qwen3-4B-Instruct-2507")
        print("[Comfy Studio] Prompt enhancer model downloaded", flush=True)
        _cs_enhancer_start_load()
    except Exception as e:
        print("[Comfy Studio] Enhancer prefetch failed:", e, flush=True)


import threading as _cs_pf_threading
_cs_pf_threading.Thread(target=_cs_prefetch_enhancer, daemon=True).start()
