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
        scale = int(data.get("scale") or 2)
        scale = 4 if scale >= 4 else 2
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
        out_name = "CS_Smooth%dfps_%s.mp4" % (fps, token)
        out_path = os.path.join(POST_DIR, out_name)
        vf = "minterpolate=fps=%d:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,scale=trunc(iw/2)*2:trunc(ih/2)*2" % fps
        proc = _run(["ffmpeg", "-y", "-i", src, "-vf", vf, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "fast", "-crf", "18", "-c:a", "copy", out_path], timeout=540)
        is_video = True
    elif op == "face_fix":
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


@PromptServer.instance.routes.post("/comfy_studio/enhance_prompt")
async def comfy_studio_enhance_prompt(request):
    try:
        data = await request.json()
    except Exception:
        data = {}
    prompt = str(data.get("prompt") or "").strip()
    is_video = bool(data.get("is_video"))
    if not prompt:
        return web.json_response({"ok": False, "error": "Empty prompt"}, status=400)

    extras = [
        "cinematic volumetric lighting",
        "shot on 35mm anamorphic lens",
        "rich micro-textures and natural skin detail",
        "deep atmospheric depth of field",
        "masterpiece color grading"
    ]
    if is_video:
        extras.append("fluid physically accurate motion, temporal consistency, smooth filmic cadence")
    low = prompt.lower()
    add = [e for e in extras if e.split()[0] not in low]
    enhanced = prompt.rstrip(",. ") + ", " + ", ".join(add) if add else prompt
    return web.json_response({"ok": True, "enhanced": enhanced})


# ==================== Comfy Studio v4.0 Helper Routes ====================

def _save_b64_temp(b64_str, ext=".bin", prefix="cs_"):
    os.makedirs(POST_DIR, exist_ok=True)
    raw = str(b64_str or "")
    if "," in raw and raw.startswith("data:"):
        raw = raw.split(",", 1)[1]
    data = base64.b64decode(raw)
    p = os.path.join(POST_DIR, f"{prefix}{uuid.uuid4().hex[:10]}{ext}")
    with open(p, "wb") as f:
        f.write(data)
    return p


def _probe_duration(path, default_sec=5.0):
    try:
        pr = _run([
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1", path
        ], timeout=30)
        val = float((pr.stdout or "").strip())
        if val > 0.1:
            return val
    except Exception:
        pass
    return default_sec


def _has_audio_stream(path):
    try:
        pr = _run([
            "ffprobe", "-v", "error", "-select_streams", "a",
            "-show_entries", "stream=index", "-of", "csv=p=0", path
        ], timeout=20)
        return bool((pr.stdout or "").strip())
    except Exception:
        return False


@PromptServer.instance.routes.post("/comfy_studio/merge_clips")
async def comfy_studio_merge_clips(request):
    try:
        data = await request.json()
    except Exception:
        data = {}
    clips = data.get("clips") or []
    clips_b64 = data.get("clips_b64") or []
    os.makedirs(POST_DIR, exist_ok=True)
    token = uuid.uuid4().hex[:10]
    src_paths = []
    temps = []

    for item in clips:
        if isinstance(item, dict):
            p = _resolve_media(item.get("filename"), item.get("subfolder", ""), item.get("type", "output"))
            if p:
                src_paths.append(p)
    for idx, item in enumerate(clips_b64):
        if isinstance(item, dict) and item.get("data_b64"):
            name = str(item.get("name") or f"clip_{idx}.mp4")
            ext = os.path.splitext(name)[1] or ".mp4"
            p = _save_b64_temp(item.get("data_b64"), ext=ext, prefix=f"merge_in_{token}_{idx}_")
            src_paths.append(p)
            temps.append(p)

    if len(src_paths) < 2:
        return web.json_response({"ok": False, "error": "Provide at least 2 clips to merge"}, status=400)

    norm_paths = []
    for idx, sp in enumerate(src_paths[:5]):
        np = os.path.join(POST_DIR, f"merge_norm_{token}_{idx}.mp4")
        vf = "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,fps=24,format=yuv420p"
        if _has_audio_stream(sp):
            cmd = [
                "ffmpeg", "-y", "-i", sp, "-vf", vf,
                "-c:v", "libx264", "-preset", "fast", "-crf", "20",
                "-c:a", "aac", "-ar", "44100", "-ac", "2", "-movflags", "+faststart", np
            ]
        else:
            cmd = [
                "ffmpeg", "-y", "-i", sp, "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
                "-shortest", "-vf", vf,
                "-c:v", "libx264", "-preset", "fast", "-crf", "20",
                "-c:a", "aac", "-ar", "44100", "-ac", "2", "-movflags", "+faststart", np
            ]
        pr = _run(cmd, timeout=300)
        if pr.returncode != 0 or not os.path.exists(np):
            return web.json_response({"ok": False, "error": f"Failed normalizing clip {idx+1}: {(pr.stderr or '')[-300:]}"}, status=500)
        norm_paths.append(np)
        temps.append(np)

    list_file = os.path.join(POST_DIR, f"merge_list_{token}.txt")
    with open(list_file, "w") as f:
        for np in norm_paths:
            f.write("file '" + np.replace("'", "'\\''") + "'\n")
    temps.append(list_file)

    out_name = f"merged_{token}.mp4"
    out_path = os.path.join(POST_DIR, out_name)
    pr = _run([
        "ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", list_file,
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out_path
    ], timeout=420)

    for tp in temps:
        try:
            os.remove(tp)
        except Exception:
            pass

    if pr.returncode != 0 or not os.path.exists(out_path):
        return web.json_response({"ok": False, "error": (pr.stderr or "merge failed")[-400:]}, status=500)

    return web.json_response({
        "ok": True,
        "filename": out_name,
        "subfolder": "comfy_studio_post",
        "type": "output",
        "is_video": True,
        "url": "/view?filename=" + out_name + "&subfolder=comfy_studio_post&type=output",
    })


@PromptServer.instance.routes.post("/comfy_studio/restore")
async def comfy_studio_restore(request):
    try:
        data = await request.json()
    except Exception:
        data = {}
    os.makedirs(POST_DIR, exist_ok=True)
    token = uuid.uuid4().hex[:10]
    temp_in = None
    src = None
    if data.get("image_b64"):
        ext = os.path.splitext(str(data.get("name") or "photo.png"))[1] or ".png"
        src = _save_b64_temp(data.get("image_b64"), ext=ext, prefix=f"restore_in_{token}_")
        temp_in = src
    else:
        src = _resolve_media(data.get("filename"), data.get("subfolder", ""), data.get("type", "output"))
    if not src or not os.path.exists(src):
        return web.json_response({"ok": False, "error": "Source image not found"}, status=404)

    upscale = str(data.get("upscale") or "2x").lower()
    safe_face = bool(data.get("safe_face", True))
    denoise = bool(data.get("denoise", True))
    deblur = bool(data.get("deblur", True))

    filters = []
    if denoise:
        filters.append("hqdn3d=2.2:1.8:4.0:3.0" if safe_face else "hqdn3d=3.5:2.8:5.0:4.0")
    if upscale == "4k":
        filters.append("scale='if(gte(iw,ih),3840,-2)':'if(gte(iw,ih),-2,3840)':flags=lanczos")
    elif upscale == "2x":
        filters.append("scale=iw*2:ih*2:flags=lanczos")
    if deblur:
        filters.append("unsharp=5:5:0.75:5:5:0.0" if safe_face else "unsharp=5:5:1.15:5:5:0.0")
    vf = ",".join(filters) if filters else "null"

    out_name = f"restored_{upscale}_{token}.png"
    out_path = os.path.join(POST_DIR, out_name)
    pr = _run(["ffmpeg", "-y", "-i", src, "-vf", vf, "-frames:v", "1", out_path], timeout=240)

    if temp_in:
        try:
            os.remove(temp_in)
        except Exception:
            pass

    if pr.returncode != 0 or not os.path.exists(out_path):
        return web.json_response({"ok": False, "error": (pr.stderr or "restore failed")[-400:]}, status=500)

    return web.json_response({
        "ok": True,
        "filename": out_name,
        "subfolder": "comfy_studio_post",
        "type": "output",
        "is_video": False,
        "safe_face": safe_face,
        "upscale": upscale,
        "url": "/view?filename=" + out_name + "&subfolder=comfy_studio_post&type=output",
    })


@PromptServer.instance.routes.post("/comfy_studio/ai_audio")
async def comfy_studio_ai_audio(request):
    try:
        data = await request.json()
    except Exception:
        data = {}
    os.makedirs(POST_DIR, exist_ok=True)
    token = uuid.uuid4().hex[:10]
    prompt = str(data.get("prompt") or "cinematic ambient atmosphere").strip()
    temp_in = None
    src = None
    if data.get("video_b64"):
        ext = os.path.splitext(str(data.get("name") or "clip.mp4"))[1] or ".mp4"
        src = _save_b64_temp(data.get("video_b64"), ext=ext, prefix=f"audio_in_{token}_")
        temp_in = src
    else:
        src = _resolve_media(data.get("filename"), data.get("subfolder", ""), data.get("type", "output"))
    if not src or not os.path.exists(src):
        return web.json_response({"ok": False, "error": "Source video not found"}, status=404)

    dur = max(1.0, min(180.0, _probe_duration(src, 5.0)))
    out_name = f"ai_audio_{token}.mp4"
    out_path = os.path.join(POST_DIR, out_name)
    engine = "ambient_synth"

    # Try MMAudio if installed on Colab
    try:
        import importlib.util
        if importlib.util.find_spec("mmaudio") is not None:
            mm_out = os.path.join(POST_DIR, f"mmaudio_{token}")
            os.makedirs(mm_out, exist_ok=True)
            pr_mm = _run([
                "python3", "-m", "mmaudio.demo", "--video", src,
                "--prompt", prompt, "--output", mm_out
            ], timeout=300)
            if pr_mm.returncode == 0:
                mp4s = [os.path.join(mm_out, f) for f in os.listdir(mm_out) if f.endswith(".mp4")]
                if mp4s:
                    os.replace(mp4s[0], out_path)
                    engine = "mmaudio"
    except Exception:
        pass

    if not os.path.exists(out_path):
        low = prompt.lower()
        if any(k in low for k in ("rain", "storm", "water", "ocean", "wave")):
            afilter = f"anoisesrc=color=pink:amplitude=0.14:d={dur:.2f},lowpass=f=1400,highpass=f=120,afade=t=in:d=0.4,afade=t=out:st={max(0, dur-0.5):.2f}:d=0.5"
        elif any(k in low for k in ("wind", "forest", "nature", "mountain")):
            afilter = f"anoisesrc=color=brown:amplitude=0.16:d={dur:.2f},bandpass=f=420:width_type=h:w=300,afade=t=in:d=0.5,afade=t=out:st={max(0, dur-0.5):.2f}:d=0.5"
        elif any(k in low for k in ("sci-fi", "cyber", "neon", "synth", "space")):
            afilter = f"aevalsrc=0.08*sin(2*PI*110*t)+0.05*sin(2*PI*165*t)+0.03*sin(2*PI*220.5*t):d={dur:.2f},lowpass=f=900,afade=t=in:d=0.4,afade=t=out:st={max(0, dur-0.5):.2f}:d=0.5"
        elif any(k in low for k in ("fire", "crowd", "city", "street", "traffic")):
            afilter = f"anoisesrc=color=brown:amplitude=0.15:d={dur:.2f},lowpass=f=950,highpass=f=90,afade=t=in:d=0.3,afade=t=out:st={max(0, dur-0.5):.2f}:d=0.5"
        else:
            afilter = f"aevalsrc=0.06*sin(2*PI*98*t)+0.04*sin(2*PI*146.8*t):d={dur:.2f},lowpass=f=650,afade=t=in:d=0.5,afade=t=out:st={max(0, dur-0.5):.2f}:d=0.5"

        pr = _run([
            "ffmpeg", "-y", "-i", src, "-f", "lavfi", "-i", afilter,
            "-map", "0:v:0", "-map", "1:a:0", "-shortest",
            "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out_path
        ], timeout=240)
        if pr.returncode != 0 or not os.path.exists(out_path):
            if temp_in:
                try:
                    os.remove(temp_in)
                except Exception:
                    pass
            return web.json_response({"ok": False, "error": (pr.stderr or "ai_audio failed")[-400:]}, status=500)

    if temp_in:
        try:
            os.remove(temp_in)
        except Exception:
            pass

    return web.json_response({
        "ok": True,
        "engine": engine,
        "filename": out_name,
        "subfolder": "comfy_studio_post",
        "type": "output",
        "is_video": True,
        "url": "/view?filename=" + out_name + "&subfolder=comfy_studio_post&type=output",
    })


@PromptServer.instance.routes.post("/comfy_studio/face_swap")
async def comfy_studio_face_swap(request):
    try:
        data = await request.json()
    except Exception:
        data = {}
    os.makedirs(POST_DIR, exist_ok=True)
    token = uuid.uuid4().hex[:10]
    temps = []

    src_face = None
    if data.get("source_b64"):
        src_face = _save_b64_temp(data.get("source_b64"), ext=".png", prefix=f"fs_src_{token}_")
        temps.append(src_face)
    elif data.get("source_filename"):
        src_face = _resolve_media(data.get("source_filename"), data.get("source_subfolder", ""), data.get("source_type", "output"))

    tgt_img = None
    if data.get("target_b64"):
        tgt_img = _save_b64_temp(data.get("target_b64"), ext=".png", prefix=f"fs_tgt_{token}_")
        temps.append(tgt_img)
    elif data.get("target_filename"):
        tgt_img = _resolve_media(data.get("target_filename"), data.get("target_subfolder", ""), data.get("target_type", "output"))

    if not src_face or not tgt_img or not os.path.exists(src_face) or not os.path.exists(tgt_img):
        return web.json_response({"ok": False, "error": "Provide both source face and target image"}, status=400)

    out_name = f"faceswap_{token}.png"
    out_path = os.path.join(POST_DIR, out_name)
    engine = "blend_fallback"
    install_hint = "pip install -q insightface onnxruntime-gpu && mkdir -p /content/ComfyUI/models/insightface && wget -q https://huggingface.co/ezioruan/inswapper_128.onnx/resolve/main/inswapper_128.onnx -O /content/ComfyUI/models/insightface/inswapper_128.onnx"

    try:
        import cv2
        import insightface
        from insightface.app import FaceAnalysis
        model_path = os.path.join(ROOT, "models", "insightface", "inswapper_128.onnx")
        if os.path.exists(model_path):
            app = FaceAnalysis(name="buffalo_l")
            app.prepare(ctx_id=0, det_size=(640, 640))
            swapper = insightface.model_zoo.get_model(model_path, download=False, download_zip=False)
            img_s = cv2.imread(src_face)
            img_t = cv2.imread(tgt_img)
            faces_s = app.get(img_s)
            faces_t = app.get(img_t)
            if faces_s and faces_t:
                res = swapper.get(img_t, faces_t[0], faces_s[0], paste_back=True)
                cv2.imwrite(out_path, res)
                engine = "insightface"
                install_hint = ""
    except Exception:
        pass

    if not os.path.exists(out_path):
        # Clean feathered center-upper oval blend fallback via PIL (or ffmpeg if PIL missing)
        try:
            from PIL import Image, ImageDraw, ImageFilter
            im_t = Image.open(tgt_img).convert("RGBA")
            im_s = Image.open(src_face).convert("RGBA")
            tw, th = im_t.size
            fw, fh = max(64, int(tw * 0.34)), max(64, int(th * 0.34))
            im_s_resized = im_s.resize((fw, fh), Image.LANCZOS)
            mask = Image.new("L", (fw, fh), 0)
            draw = ImageDraw.Draw(mask)
            draw.ellipse((int(fw * 0.08), int(fh * 0.06), int(fw * 0.92), int(fh * 0.94)), fill=235)
            mask = mask.filter(ImageFilter.GaussianBlur(radius=max(6, fw // 14)))
            ox = (tw - fw) // 2
            oy = max(0, int(th * 0.14))
            im_t.paste(im_s_resized, (ox, oy), mask)
            im_t.convert("RGB").save(out_path, "PNG")
        except Exception:
            pr = _run([
                "ffmpeg", "-y", "-i", tgt_img, "-i", src_face,
                "-filter_complex", "[1:v]scale=iw*0.35:-1[fg];[0:v][fg]overlay=(W-w)/2:H*0.15",
                "-frames:v", "1", out_path
            ], timeout=120)
            if pr.returncode != 0 or not os.path.exists(out_path):
                return web.json_response({"ok": False, "error": "Face swap fallback failed"}, status=500)

    for tp in temps:
        try:
            os.remove(tp)
        except Exception:
            pass

    return web.json_response({
        "ok": True,
        "engine": engine,
        "install_hint": install_hint,
        "filename": out_name,
        "subfolder": "comfy_studio_post",
        "type": "output",
        "is_video": False,
        "url": "/view?filename=" + out_name + "&subfolder=comfy_studio_post&type=output",
    })


@PromptServer.instance.routes.post("/comfy_studio/lipsync")
async def comfy_studio_lipsync(request):
    try:
        data = await request.json()
    except Exception:
        data = {}
    os.makedirs(POST_DIR, exist_ok=True)
    token = uuid.uuid4().hex[:10]
    temps = []

    media_path = None
    is_video = bool(data.get("is_video", False))
    if data.get("media_b64"):
        mname = str(data.get("media_name") or ("char.mp4" if is_video else "char.png"))
        ext = os.path.splitext(mname)[1] or (".mp4" if is_video else ".png")
        media_path = _save_b64_temp(data.get("media_b64"), ext=ext, prefix=f"ls_media_{token}_")
        temps.append(media_path)
    elif data.get("filename"):
        media_path = _resolve_media(data.get("filename"), data.get("subfolder", ""), data.get("type", "output"))
        if media_path and media_path.lower().endswith((".mp4", ".webm", ".mov")):
            is_video = True

    audio_path = None
    if data.get("audio_b64"):
        aname = str(data.get("audio_name") or "voice.mp3")
        aext = os.path.splitext(aname)[1] or ".mp3"
        audio_path = _save_b64_temp(data.get("audio_b64"), ext=aext, prefix=f"ls_aud_{token}_")
        temps.append(audio_path)

    if not media_path or not os.path.exists(media_path) or not audio_path or not os.path.exists(audio_path):
        return web.json_response({"ok": False, "error": "Provide both character media and voice/audio file"}, status=400)

    dur = max(1.0, min(180.0, _probe_duration(audio_path, 6.0)))
    out_name = f"lipsync_{token}.mp4"
    out_path = os.path.join(POST_DIR, out_name)

    if is_video:
        cmd = [
            "ffmpeg", "-y", "-stream_loop", "-1", "-i", media_path, "-i", audio_path,
            "-map", "0:v:0", "-map", "1:a:0", "-t", f"{dur:.2f}",
            "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
            "-c:v", "libx264", "-preset", "fast", "-crf", "20",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out_path
        ]
    else:
        cmd = [
            "ffmpeg", "-y", "-loop", "1", "-i", media_path, "-i", audio_path,
            "-map", "0:v:0", "-map", "1:a:0", "-t", f"{dur:.2f}",
            "-vf", "scale=720:-2,pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p",
            "-r", "24", "-c:v", "libx264", "-preset", "fast", "-crf", "20",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out_path
        ]
    pr = _run(cmd, timeout=300)

    for tp in temps:
        try:
            os.remove(tp)
        except Exception:
            pass

    if pr.returncode != 0 or not os.path.exists(out_path):
        return web.json_response({"ok": False, "error": (pr.stderr or "lipsync mux failed")[-400:]}, status=500)

    return web.json_response({
        "ok": True,
        "engine": "ffmpeg_talking_mux",
        "filename": out_name,
        "subfolder": "comfy_studio_post",
        "type": "output",
        "is_video": True,
        "url": "/view?filename=" + out_name + "&subfolder=comfy_studio_post&type=output",
    })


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
