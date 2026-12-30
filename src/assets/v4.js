/* Comfy Studio v4.0.0 — ZenCreator-Style Studio Hub, Focused Tool Workspaces, Gallery Send-To Pipeline, Server Helper Tools & LoRA Effects */
(function () {
  "use strict";

  const LORA_LIBRARY = [
    {
      id: "lora_cine_light",
      name: "Cinematic Lighting",
      kind: "Style • Image/Video",
      file: "cinematic_volumetric_v2.safetensors",
      strength: 0.75,
      trigger: "cinematic volumetric lighting, dramatic rim light, anamorphic lens flare",
      cmd: "wget -q -c https://huggingface.co/datasets/comfystudio/loras/resolve/main/cinematic_volumetric_v2.safetensors -O /content/ComfyUI/models/loras/cinematic_volumetric_v2.safetensors"
    },
    {
      id: "lora_cyber_neon",
      name: "Cyberpunk Neon",
      kind: "Style • Image/Video",
      file: "cyberpunk_neon_noir.safetensors",
      strength: 0.8,
      trigger: "cyberpunk neon noir, rain-slicked reflections, magenta and cyan glow",
      cmd: "wget -q -c https://huggingface.co/datasets/comfystudio/loras/resolve/main/cyberpunk_neon_noir.safetensors -O /content/ComfyUI/models/loras/cyberpunk_neon_noir.safetensors"
    },
    {
      id: "lora_35mm_film",
      name: "35mm Film Grain",
      kind: "Photo • Analog",
      file: "kodak_35mm_film_grain.safetensors",
      strength: 0.65,
      trigger: "shot on Kodak Portra 400 35mm film, subtle organic grain, natural skin tones",
      cmd: "wget -q -c https://huggingface.co/datasets/comfystudio/loras/resolve/main/kodak_35mm_film_grain.safetensors -O /content/ComfyUI/models/loras/kodak_35mm_film_grain.safetensors"
    },
    {
      id: "lora_anime_cel",
      name: "Anime Cel Master",
      kind: "Style • Animation",
      file: "anime_cel_studio.safetensors",
      strength: 0.85,
      trigger: "high-budget anime cel shading, crisp linework, vibrant studio keyframe",
      cmd: "wget -q -c https://huggingface.co/datasets/comfystudio/loras/resolve/main/anime_cel_studio.safetensors -O /content/ComfyUI/models/loras/anime_cel_studio.safetensors"
    },
    {
      id: "lora_slowmo_orbit",
      name: "Slow-Mo Orbit",
      kind: "Motion • Wan 2.2",
      file: "wan_slowmo_orbit_cam.safetensors",
      strength: 0.7,
      trigger: "ultra smooth 120fps slow-motion orbital camera sweep, locked subject focus",
      cmd: "wget -q -c https://huggingface.co/datasets/comfystudio/loras/resolve/main/wan_slowmo_orbit_cam.safetensors -O /content/ComfyUI/models/loras/wan_slowmo_orbit_cam.safetensors"
    },
    {
      id: "lora_portrait_detail",
      name: "Portrait Micro-Detail",
      kind: "Photo • Faces",
      file: "portrait_skin_microdetail.safetensors",
      strength: 0.6,
      trigger: "hyper-detailed natural skin texture, sharp catchlights, editorial studio portrait",
      cmd: "wget -q -c https://huggingface.co/datasets/comfystudio/loras/resolve/main/portrait_skin_microdetail.safetensors -O /content/ComfyUI/models/loras/portrait_skin_microdetail.safetensors"
    }
  ];

  const TOOL_META = {
    i2v: { title: "🖼️→🎬 Image → Video", sub: "Wan 2.2 I2V • Start + End Frame", modelHint: "wan2.2" },
    t2v: { title: "✍️→🎬 Text → Video", sub: "Wan 2.2 / Wan 3.0 Text-to-Video", modelHint: "wan2.2" },
    v2v: { title: "💃→🎬 Video → Video", sub: "Wan-Animate-2 14B Driving Motion", modelHint: "wan_animate" },
    extend: { title: "⏩ Video Extend", sub: "Extend clip +5s / +10s / +15s seamlessly", specialized: true },
    merger: { title: "🎞️ Video Merger", sub: "Merge 2–5 clips into 1 seamless H.264 MP4", specialized: true },
    lipsync: { title: "🗣️ LipSync", sub: "Character Photo/Video + Voice Audio → Talking MP4", specialized: true },
    t2i: { title: "✨ Text → Image", sub: "Z-Image Turbo BF16 / FLUX", modelHint: "zimage" },
    editor: { title: "🎨 Image Editor", sub: "Reference Image + Edit Prompt + Denoise", modelHint: "zimage" },
    faceswap: { title: "🎭 Head & Face Swap", sub: "1 Source Face → 1 or more Target Photos", specialized: true },
    photoshoot: { title: "📸 Photoshoot", sub: "Face Ref + Body Ref + Style Presets + Batch", specialized: true },
    collabs: { title: "👥 Collabs (2 Characters)", sub: "Combine Character A + Character B anchors", specialized: true },
    restore: { title: "💎 Upscale & Restore", sub: "Deblur + Denoise + 2x/4K + Safe-Face Preserve", specialized: true }
  };

  function boot() {
    const cs = window.__cs;
    if (!cs) return;
    const { state, $, toast, copyText, loadJson, saveJson, cleanUrl, switchTab, saveOutputToPhone, setAttachedRef, idbGetAllChars } = cs;

    let activeTool = "i2v";
    let paramsOpen = false;
    let selectedGalleryItem = null;

    // Preload state for specialized tools (also populated by Gallery 1-tap Send-To)
    const v4State = {
      mergerFiles: [],
      extendFile: null,
      extendServerItem: null,
      lipsyncMediaFile: null,
      lipsyncMediaServer: null,
      lipsyncAudioFile: null,
      faceSwapSourceB64: null,
      faceSwapSourceLabel: "",
      faceSwapTargets: [],
      restoreB64: null,
      restoreServerItem: null,
      restoreLabel: "",
      photoshootFaceDataUrl: null,
      photoshootBodyDataUrl: null,
      photoshootStyle: "Editorial"
    };

    function getServerBase() {
      const u = cleanUrl(($("serverUrlInput") && $("serverUrlInput").value) || state.serverUrl || "");
      return /^https?:\/\//i.test(u) ? u : "";
    }

    function requireServer() {
      const base = getServerBase();
      if (!base) {
        const msg = "Not connected to Colab GPU yet — tap 🚀 Launch Colab GPU at the top, hit Play, then tap the green Auto-Connect button.";
        if ($("startInlineAlert")) {
          $("startInlineAlert").textContent = msg;
          $("startInlineAlert").classList.remove("hidden");
        }
        toast(msg);
        return "";
      }
      return base;
    }

    function fileToBase64(file) {
      return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ""));
        r.onerror = reject;
        r.readAsDataURL(file);
      });
    }

    async function postHelper(path, payload) {
      const base = requireServer();
      if (!base) return null;
      const resp = await fetch(base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const json = await resp.json().catch(() => ({ ok: false, error: "Invalid server JSON (HTTP " + resp.status + ")" }));
      if (!resp.ok || !json.ok) {
        throw new Error(json.error || ("Server error HTTP " + resp.status));
      }
      return Object.assign({}, json, { fullUrl: base + json.url });
    }

    // ---------- Gallery Storage & Renderer ----------
    function getGalleryItems() {
      const v4Gal = loadJson("cs_v4_gallery", []);
      const hist = loadJson("cs_history", []);
      const merged = [];
      const seen = new Set();
      const push = (it) => {
        if (!it || !it.url) return;
        const key = it.url + "|" + (it.filename || "");
        if (seen.has(key)) return;
        seen.add(key);
        merged.push(it);
      };
      (Array.isArray(v4Gal) ? v4Gal : []).forEach(push);
      (Array.isArray(hist) ? hist : []).forEach((h) => {
        push({
          id: h.id || ("h_" + (h.ts || Date.now())),
          url: h.url,
          filename: h.filename || "generation",
          subfolder: h.subfolder || "",
          type: h.type || "output",
          isVideo: !!h.isVideo || /\.(mp4|webm|mov)(\?|$)/i.test(String(h.url || h.filename || "")),
          prompt: h.prompt || "",
          tool: h.modelName || "Comfy Studio",
          mimeType: h.mimeType || (h.isVideo ? "video/mp4" : "image/png"),
          ts: h.ts || Date.now()
        });
      });
      return merged.slice(0, 60);
    }

    function addGalleryItem(item) {
      const list = loadJson("cs_v4_gallery", []);
      list.unshift(Object.assign({ id: "g_" + Date.now(), ts: Date.now() }, item));
      saveJson("cs_v4_gallery", list.slice(0, 60));
      renderGallery();
    }

    // Hook output observer so every standard Generate output lands in Gallery automatically
    const origOutWrap = $("outputMediaWrap");
    if (origOutWrap && window.MutationObserver) {
      const obs = new MutationObserver(() => {
        const media = origOutWrap.querySelector("video, img");
        if (!media) return;
        const src = media.getAttribute("src") || "";
        if (!src) return;
        const isVideo = media.tagName.toLowerCase() === "video";
        const metaTxt = ($("outputMeta") && $("outputMeta").textContent) || "output";
        const fname = metaTxt.split("•")[0].trim() || (isVideo ? "video.mp4" : "image.png");
        let subfolder = "";
        let filename = fname;
        try {
          const u = new URL(src, window.location.href);
          if (u.searchParams.get("filename")) filename = u.searchParams.get("filename");
          if (u.searchParams.get("subfolder")) subfolder = u.searchParams.get("subfolder");
        } catch (e) {}
        addGalleryItem({
          url: src,
          filename: filename,
          subfolder: subfolder,
          type: "output",
          isVideo: isVideo,
          prompt: ($("promptInput") && $("promptInput").value) || "",
          tool: (TOOL_META[activeTool] && TOOL_META[activeTool].title) || "Generate",
          mimeType: isVideo ? "video/mp4" : "image/png"
        });
      });
      obs.observe(origOutWrap, { childList: true });
    }

    function renderGallery() {
      const grid = $("v4GalleryGrid");
      if (!grid) return;
      const items = getGalleryItems();
      if ($("v4GalleryCount")) $("v4GalleryCount").textContent = String(items.length);
      if (!items.length) {
        grid.innerHTML = '<div class="muted" style="grid-column:span 2;padding:18px;text-align:center;">No generations yet — pick any tool in 🏠 Tools to create your first image or video!</div>';
        return;
      }
      grid.innerHTML = "";
      items.forEach((it) => {
        const card = document.createElement("div");
        card.className = "v4-gal-item";
        card.innerHTML =
          (it.isVideo
            ? '<video muted playsinline preload="metadata" src="' + it.url.replace(/"/g, "&quot;") + '"></video>'
            : '<img loading="lazy" src="' + it.url.replace(/"/g, "&quot;") + '" alt="gen" />') +
          '<span class="v4-gal-badge">' + (it.isVideo ? "🎬 VIDEO" : "🖼️ IMAGE") + "</span>" +
          '<div class="v4-gal-meta">' + String(it.filename || it.tool || "Output").replace(/</g, "&lt;") + "</div>";
        card.addEventListener("click", () => openGallerySheet(it));
        grid.appendChild(card);
      });
    }

    function openGallerySheet(it) {
      selectedGalleryItem = it;
      const sheet = $("v4GalleryActionSheet");
      if (!sheet) return;
      $("v4SheetTitle").textContent = (it.isVideo ? "🎬 " : "🖼️ ") + (it.filename || "Output");
      $("v4SheetPreview").innerHTML = it.isVideo
        ? '<video class="v4-mini-preview" controls autoplay loop muted playsinline src="' + it.url.replace(/"/g, "&quot;") + '"></video>'
        : '<img class="v4-mini-preview" src="' + it.url.replace(/"/g, "&quot;") + '" alt="preview" />';
      sheet.classList.remove("hidden");
      sheet.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    if ($("btnCloseGallerySheet")) {
      $("btnCloseGallerySheet").addEventListener("click", () => $("v4GalleryActionSheet").classList.add("hidden"));
    }
    if ($("btnRefreshGallery")) {
      $("btnRefreshGallery").addEventListener("click", () => { renderGallery(); toast("Gallery refreshed"); });
    }

    // 1-Tap Gallery Send-To Pipeline
    if ($("btnSendI2V")) {
      $("btnSendI2V").addEventListener("click", () => {
        if (!selectedGalleryItem) return;
        if (selectedGalleryItem.isVideo) { toast("Pick an image for I2V Start Frame (or tap → Extend +5s for videos)"); return; }
        setAttachedRef({ label: "Gallery: " + selectedGalleryItem.filename, dataUrl: selectedGalleryItem.url, promptAnchor: selectedGalleryItem.prompt || "" });
        openTool("i2v");
        toast("Sent to Image → Video as Start Frame!");
      });
    }
    if ($("btnSendFaceSwap")) {
      $("btnSendFaceSwap").addEventListener("click", () => {
        if (!selectedGalleryItem || selectedGalleryItem.isVideo) { toast("Pick an image as Face Swap target"); return; }
        v4State.faceSwapTargets = [{ name: selectedGalleryItem.filename, serverItem: selectedGalleryItem }];
        openTool("faceswap");
        toast("Sent as Target to Head & Face Swap!");
      });
    }
    if ($("btnSendUpscale")) {
      $("btnSendUpscale").addEventListener("click", () => {
        if (!selectedGalleryItem || selectedGalleryItem.isVideo) { toast("Pick an image to Upscale & Restore"); return; }
        v4State.restoreServerItem = selectedGalleryItem;
        v4State.restoreB64 = null;
        v4State.restoreLabel = "Gallery: " + selectedGalleryItem.filename;
        openTool("restore");
        toast("Sent to Upscale & Restore!");
      });
    }
    if ($("btnSendAiAudio")) {
      $("btnSendAiAudio").addEventListener("click", async () => {
        if (!selectedGalleryItem) return;
        if (!selectedGalleryItem.isVideo) { toast("AI Audio works on videos — pick a video item"); return; }
        try {
          toast("Adding synced AI Audio on Colab...");
          const res = await postHelper("/comfy_studio/ai_audio", {
            filename: selectedGalleryItem.filename,
            subfolder: selectedGalleryItem.subfolder || "",
            type: selectedGalleryItem.type || "output",
            prompt: selectedGalleryItem.prompt || "cinematic ambient atmosphere"
          });
          if (!res) return;
          const outItem = {
            url: res.fullUrl,
            filename: res.filename,
            subfolder: res.subfolder,
            type: res.type,
            isVideo: true,
            prompt: selectedGalleryItem.prompt || "",
            tool: "AI Audio (" + (res.engine || "synth") + ")",
            mimeType: "video/mp4"
          };
          addGalleryItem(outItem);
          openGallerySheet(outItem);
          toast("AI Audio added! Tap 💾 Save to keep on phone.");
        } catch (err) {
          toast("AI Audio error: " + err.message);
        }
      });
    }
    if ($("btnSendLipSync")) {
      $("btnSendLipSync").addEventListener("click", () => {
        if (!selectedGalleryItem) return;
        v4State.lipsyncMediaServer = selectedGalleryItem;
        v4State.lipsyncMediaFile = null;
        openTool("lipsync");
        toast("Loaded into LipSync — now pick a voice audio file!");
      });
    }
    if ($("btnSendExtend")) {
      $("btnSendExtend").addEventListener("click", () => {
        if (!selectedGalleryItem || !selectedGalleryItem.isVideo) { toast("Pick a video to extend"); return; }
        v4State.extendServerItem = selectedGalleryItem;
        v4State.extendFile = null;
        openTool("extend");
        toast("Loaded into Video Extend (+5s / +10s / +15s)!");
      });
    }
    if ($("btnSendLike")) {
      $("btnSendLike").addEventListener("click", () => {
        if (!selectedGalleryItem) return;
        const p = selectedGalleryItem.prompt || "";
        if (p && $("btnLikeOutput")) {
          if ($("promptInput") && !$("promptInput").value) $("promptInput").value = p;
          $("btnLikeOutput").click();
        }
        toast("👍 Added to Learning Memory!");
      });
    }
    if ($("btnSendSave")) {
      $("btnSendSave").addEventListener("click", () => {
        if (!selectedGalleryItem) return;
        saveOutputToPhone({
          url: selectedGalleryItem.url,
          filename: selectedGalleryItem.filename || (selectedGalleryItem.isVideo ? "comfy_video.mp4" : "comfy_image.png"),
          mimeType: selectedGalleryItem.mimeType || (selectedGalleryItem.isVideo ? "video/mp4" : "image/png")
        });
      });
    }

    // ---------- Parameters Drawer Toggle (keeps Create focused) ----------
    function getParamCards() {
      const gen = $("tab-generate");
      if (!gen) return [];
      const cards = Array.from(gen.querySelectorAll(":scope > .card"));
      // Cards to tuck into Parameters drawer: Editable Generation Variables (index with quality/steps), cameraCard, abCompareCard
      return cards.filter((c) => {
        if (c.id === "cameraCard" || c.id === "abCompareCard") return true;
        if (c.querySelector("#stepsSlider") || c.querySelector("#cfgSlider")) return true;
        return false;
      });
    }

    function setParamsOpen(open) {
      paramsOpen = !!open;
      getParamCards().forEach((c) => c.classList.toggle("v4-params-hidden", !paramsOpen));
      if ($("btnToggleParamsDrawer")) {
        $("btnToggleParamsDrawer").textContent = paramsOpen ? "⚙ Hide Params" : "⚙ Parameters";
      }
    }
    if ($("btnToggleParamsDrawer")) {
      $("btnToggleParamsDrawer").addEventListener("click", () => setParamsOpen(!paramsOpen));
    }

    // ---------- Specialized Tool Workspace Renderer ----------
    function showServerResultInOutput(res, title) {
      const outObj = {
        url: res.fullUrl,
        filename: res.filename,
        subfolder: res.subfolder || "comfy_studio_post",
        type: res.type || "output",
        isVideo: !!res.is_video,
        prompt: ($("promptInput") && $("promptInput").value) || title || "",
        tool: title || "Comfy Studio v4",
        mimeType: res.is_video ? "video/mp4" : "image/png",
        settings: { seed: "v4" }
      };
      addGalleryItem(outObj);
      if (cs.renderOutput) cs.renderOutput(outObj);
      if ($("autoSaveToggle") && $("autoSaveToggle").checked) {
        saveOutputToPhone(outObj);
      }
      return outObj;
    }

    async function renderSpecializedWorkspace(toolId) {
      const box = $("v4ToolWorkspaceCard");
      if (!box) return;
      const meta = TOOL_META[toolId];
      if (!meta || !meta.specialized) {
        box.classList.add("hidden");
        box.innerHTML = "";
        return;
      }
      box.classList.remove("hidden");

      if (toolId === "merger") {
        box.innerHTML =
          '<div class="card-title"><span>🎞️ Video Merger (2–5 Clips)</span><span id="v4MergeCount" class="badge">' + v4State.mergerFiles.length + '/5</span></div>' +
          '<div class="muted mb-8" style="font-size:11px;">Pick 2 to 5 clips from your phone. Colab normalizes resolution/FPS and stitches one seamless H.264 MP4.</div>' +
          '<div class="row mb-8"><button id="v4BtnPickMerge" class="btn-primary grow" type="button">➕ Add Clips (2–5)</button><button id="v4BtnClearMerge" class="btn-sm btn-danger" type="button">Clear</button></div>' +
          '<input id="v4MergeInput" type="file" accept="video/*" multiple class="hidden" />' +
          '<div id="v4MergeList" class="mb-8 muted" style="font-size:12px;">' + (v4State.mergerFiles.length ? v4State.mergerFiles.map((f, i) => (i + 1) + ". " + f.name).join("<br>") : "No clips selected yet") + '</div>' +
          '<button id="v4BtnRunMerge" class="btn-start" style="width:100%;" type="button">🎞️ Merge Clips on Colab GPU</button>';

        $("v4BtnPickMerge").addEventListener("click", () => $("v4MergeInput").click());
        $("v4MergeInput").addEventListener("change", (e) => {
          const picked = Array.from(e.target.files || []);
          v4State.mergerFiles = v4State.mergerFiles.concat(picked).slice(0, 5);
          renderSpecializedWorkspace("merger");
        });
        $("v4BtnClearMerge").addEventListener("click", () => {
          v4State.mergerFiles = [];
          renderSpecializedWorkspace("merger");
        });
        $("v4BtnRunMerge").addEventListener("click", async () => {
          if (v4State.mergerFiles.length < 2) { toast("Pick at least 2 video clips first"); return; }
          try {
            $("v4BtnRunMerge").disabled = true;
            $("v4BtnRunMerge").textContent = "⏳ Uploading & Merging Clips...";
            const clips_b64 = [];
            for (const f of v4State.mergerFiles) {
              clips_b64.push({ name: f.name, data_b64: await fileToBase64(f) });
            }
            const res = await postHelper("/comfy_studio/merge_clips", { clips_b64 });
            if (res) {
              showServerResultInOutput(res, "Video Merger");
              toast("Merged MP4 ready!");
            }
          } catch (err) {
            toast("Merge error: " + err.message);
          } finally {
            if ($("v4BtnRunMerge")) {
              $("v4BtnRunMerge").disabled = false;
              $("v4BtnRunMerge").textContent = "🎞️ Merge Clips on Colab GPU";
            }
          }
        });
      } else if (toolId === "extend") {
        const curLabel = v4State.extendFile
          ? "Phone clip: " + v4State.extendFile.name
          : (v4State.extendServerItem ? "Gallery clip: " + v4State.extendServerItem.filename : "No clip selected yet");
        box.innerHTML =
          '<div class="card-title"><span>⏩ Video Extend</span><span class="badge badge-purple">Seamless</span></div>' +
          '<div class="muted mb-8" style="font-size:11px;">Pick a clip, choose extension length (+5s / +10s / +15s), and Comfy Studio extracts the last frame to continue seamlessly in Wan 2.2.</div>' +
          '<div class="row mb-8"><button id="v4BtnPickExtend" class="btn-primary grow" type="button">🎬 Pick Clip to Extend</button><span id="v4ExtendLbl" class="muted" style="font-size:11px;">' + curLabel.replace(/</g, "&lt;") + '</span></div>' +
          '<input id="v4ExtendInput" type="file" accept="video/*" class="hidden" />' +
          '<div class="v4-chip-row"><button class="pill active" data-ext="5" type="button">+5s</button><button class="pill" data-ext="10" type="button">+10s</button><button class="pill" data-ext="15" type="button">+15s</button></div>' +
          '<button id="v4BtnRunExtend" class="btn-start" style="width:100%;" type="button">⏩ Extract Last Frame &amp; Extend</button>';

        let extSec = 5;
        box.querySelectorAll("[data-ext]").forEach((b) => {
          b.addEventListener("click", () => {
            extSec = Number(b.dataset.ext) || 5;
            box.querySelectorAll("[data-ext]").forEach((p) => p.classList.toggle("active", p === b));
          });
        });
        $("v4BtnPickExtend").addEventListener("click", () => $("v4ExtendInput").click());
        $("v4ExtendInput").addEventListener("change", (e) => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          v4State.extendFile = f;
          v4State.extendServerItem = null;
          renderSpecializedWorkspace("extend");
        });
        $("v4BtnRunExtend").addEventListener("click", async () => {
          if (!v4State.extendFile && !v4State.extendServerItem) { toast("Pick a video clip first"); return; }
          selectModelByHint("wan2.2");
          if ($("durationSlider")) {
            $("durationSlider").value = String(extSec);
            $("durationSlider").dispatchEvent(new Event("input"));
          }
          // Extract last frame via offscreen video + canvas when possible
          try {
            const srcUrl = v4State.extendFile ? URL.createObjectURL(v4State.extendFile) : v4State.extendServerItem.url;
            const vid = document.createElement("video");
            vid.crossOrigin = "anonymous";
            vid.muted = true;
            vid.src = srcUrl;
            await new Promise((res, rej) => {
              vid.onloadedmetadata = () => { vid.currentTime = Math.max(0, (vid.duration || 1) - 0.1); };
              vid.onseeked = res;
              vid.onerror = rej;
              setTimeout(res, 2500);
            });
            if (vid.videoWidth && vid.videoHeight) {
              const c = document.createElement("canvas");
              c.width = vid.videoWidth;
              c.height = vid.videoHeight;
              c.getContext("2d").drawImage(vid, 0, 0);
              const frameData = c.toDataURL("image/png");
              setAttachedRef({ label: "Extend Last Frame (+" + extSec + "s)", dataUrl: frameData, promptAnchor: "" });
              toast("Last frame captured! Starting +" + extSec + "s Wan 2.2 extension...");
              if ($("btnStartGen")) $("btnStartGen").click();
              return;
            }
          } catch (e) {}
          toast("Set duration to +" + extSec + "s — tap ▶ START to generate extension!");
        });
      } else if (toolId === "lipsync") {
        const mLbl = v4State.lipsyncMediaFile ? v4State.lipsyncMediaFile.name : (v4State.lipsyncMediaServer ? v4State.lipsyncMediaServer.filename : "None");
        const aLbl = v4State.lipsyncAudioFile ? v4State.lipsyncAudioFile.name : "None";
        box.innerHTML =
          '<div class="card-title"><span>🗣️ LipSync Studio</span><span class="badge badge-purple">Audio → Video</span></div>' +
          '<div class="grid-2 mb-8">' +
          '<button id="v4BtnLsMedia" class="btn-sm btn-primary" type="button">📷/🎬 Character Media</button>' +
          '<button id="v4BtnLsAudio" class="btn-sm btn-emerald" type="button">🎙️ Pick Voice Audio</button>' +
          '</div>' +
          '<input id="v4LsMediaIn" type="file" accept="image/*,video/*" class="hidden" />' +
          '<input id="v4LsAudioIn" type="file" accept="audio/*" class="hidden" />' +
          '<div class="muted mb-8" style="font-size:11px;">Media: <b>' + mLbl.replace(/</g, "&lt;") + '</b> • Audio: <b>' + aLbl.replace(/</g, "&lt;") + '</b></div>' +
          '<button id="v4BtnRunLipSync" class="btn-start" style="width:100%;" type="button">🗣️ Generate LipSync Video</button>';

        $("v4BtnLsMedia").addEventListener("click", () => $("v4LsMediaIn").click());
        $("v4BtnLsAudio").addEventListener("click", () => $("v4LsAudioIn").click());
        $("v4LsMediaIn").addEventListener("change", (e) => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          v4State.lipsyncMediaFile = f;
          v4State.lipsyncMediaServer = null;
          renderSpecializedWorkspace("lipsync");
        });
        $("v4LsAudioIn").addEventListener("change", (e) => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          v4State.lipsyncAudioFile = f;
          renderSpecializedWorkspace("lipsync");
        });
        $("v4BtnRunLipSync").addEventListener("click", async () => {
          if ((!v4State.lipsyncMediaFile && !v4State.lipsyncMediaServer) || !v4State.lipsyncAudioFile) {
            toast("Pick both Character photo/video AND a Voice/Audio file");
            return;
          }
          try {
            $("v4BtnRunLipSync").disabled = true;
            $("v4BtnRunLipSync").textContent = "⏳ Running LipSync on Colab...";
            const payload = {
              audio_b64: await fileToBase64(v4State.lipsyncAudioFile),
              audio_name: v4State.lipsyncAudioFile.name
            };
            if (v4State.lipsyncMediaFile) {
              payload.media_b64 = await fileToBase64(v4State.lipsyncMediaFile);
              payload.media_name = v4State.lipsyncMediaFile.name;
              payload.is_video = /^video\//i.test(v4State.lipsyncMediaFile.type);
            } else {
              payload.filename = v4State.lipsyncMediaServer.filename;
              payload.subfolder = v4State.lipsyncMediaServer.subfolder || "";
              payload.type = v4State.lipsyncMediaServer.type || "output";
              payload.is_video = !!v4State.lipsyncMediaServer.isVideo;
            }
            const res = await postHelper("/comfy_studio/lipsync", payload);
            if (res) {
              showServerResultInOutput(res, "LipSync");
              toast("LipSync MP4 ready!");
            }
          } catch (err) {
            toast("LipSync error: " + err.message);
          } finally {
            if ($("v4BtnRunLipSync")) {
              $("v4BtnRunLipSync").disabled = false;
              $("v4BtnRunLipSync").textContent = "🗣️ Generate LipSync Video";
            }
          }
        });
      } else if (toolId === "faceswap") {
        const chars = await (idbGetAllChars ? idbGetAllChars() : Promise.resolve([]));
        const charOpts = '<option value="">-- Or pick saved Character --</option>' +
          (chars || []).map((c) => '<option value="' + String(c.id).replace(/"/g, "&quot;") + '">' + String(c.name || "Character").replace(/</g, "&lt;") + "</option>").join("");
        box.innerHTML =
          '<div class="card-title"><span>🎭 Head &amp; Face Swap</span><span class="badge">' + v4State.faceSwapTargets.length + ' target(s)</span></div>' +
          '<div class="grid-2 mb-8">' +
          '<button id="v4BtnFsSrc" class="btn-sm btn-primary" type="button">🙂 Source Face</button>' +
          '<button id="v4BtnFsTgt" class="btn-sm btn-emerald" type="button">🎯 Target Photo(s)</button>' +
          '</div>' +
          '<select id="v4FsCharSel" class="mb-8">' + charOpts + '</select>' +
          '<input id="v4FsSrcIn" type="file" accept="image/*" class="hidden" />' +
          '<input id="v4FsTgtIn" type="file" accept="image/*" multiple class="hidden" />' +
          '<div class="muted mb-8" style="font-size:11px;">Source: <b>' + (v4State.faceSwapSourceLabel || "None").replace(/</g, "&lt;") + '</b> • Targets: <b>' + (v4State.faceSwapTargets.map((t) => t.name).join(", ") || "None").replace(/</g, "&lt;") + '</b></div>' +
          '<div id="v4FsHintBox" class="muted mb-8 hidden" style="font-size:11px;"></div>' +
          '<button id="v4BtnRunFs" class="btn-start" style="width:100%;" type="button">🎭 Run Face Swap on Colab</button>';

        $("v4BtnFsSrc").addEventListener("click", () => $("v4FsSrcIn").click());
        $("v4BtnFsTgt").addEventListener("click", () => $("v4FsTgtIn").click());
        $("v4FsSrcIn").addEventListener("change", async (e) => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          v4State.faceSwapSourceB64 = await fileToBase64(f);
          v4State.faceSwapSourceLabel = f.name;
          renderSpecializedWorkspace("faceswap");
        });
        $("v4FsCharSel").addEventListener("change", () => {
          const cid = $("v4FsCharSel").value;
          const ch = (chars || []).find((c) => String(c.id) === String(cid));
          if (ch && ch.photos && ch.photos[0]) {
            v4State.faceSwapSourceB64 = ch.photos[0];
            v4State.faceSwapSourceLabel = "Cast: " + ch.name;
            renderSpecializedWorkspace("faceswap");
          }
        });
        $("v4FsTgtIn").addEventListener("change", async (e) => {
          const files = Array.from(e.target.files || []);
          v4State.faceSwapTargets = [];
          for (const f of files) {
            v4State.faceSwapTargets.push({ name: f.name, data_b64: await fileToBase64(f) });
          }
          renderSpecializedWorkspace("faceswap");
        });
        $("v4BtnRunFs").addEventListener("click", async () => {
          if (!v4State.faceSwapSourceB64 || !v4State.faceSwapTargets.length) {
            toast("Pick a Source Face and at least 1 Target Photo");
            return;
          }
          try {
            $("v4BtnRunFs").disabled = true;
            $("v4BtnRunFs").textContent = "⏳ Swapping Face(s)...";
            let lastHint = "";
            for (const tgt of v4State.faceSwapTargets) {
              const payload = { source_b64: v4State.faceSwapSourceB64 };
              if (tgt.data_b64) payload.target_b64 = tgt.data_b64;
              else if (tgt.serverItem) {
                payload.target_filename = tgt.serverItem.filename;
                payload.target_subfolder = tgt.serverItem.subfolder || "";
                payload.target_type = tgt.serverItem.type || "output";
              }
              const res = await postHelper("/comfy_studio/face_swap", payload);
              if (res) {
                showServerResultInOutput(res, "Face Swap (" + res.engine + ")");
                if (res.install_hint) lastHint = res.install_hint;
              }
            }
            if (lastHint && $("v4FsHintBox")) {
              $("v4FsHintBox").classList.remove("hidden");
              $("v4FsHintBox").innerHTML = 'Tip: Used blend fallback. For pro InsightFace swap on Colab, <button id="v4CopyInsHint" class="btn-sm" type="button">📋 Copy 1-Line InsightFace Install</button>';
              $("v4CopyInsHint").addEventListener("click", () => copyText(lastHint, "InsightFace Colab install"));
            }
            toast("Face Swap complete!");
          } catch (err) {
            toast("Face Swap error: " + err.message);
          } finally {
            if ($("v4BtnRunFs")) {
              $("v4BtnRunFs").disabled = false;
              $("v4BtnRunFs").textContent = "🎭 Run Face Swap on Colab";
            }
          }
        });
      } else if (toolId === "photoshoot") {
        const styles = ["Editorial", "Cyberpunk", "Streetwear", "Studio Portrait", "Golden Hour", "Luxury Fashion"];
        box.innerHTML =
          '<div class="card-title"><span>📸 Photoshoot Studio</span><span class="badge badge-purple">Face + Body</span></div>' +
          '<div class="grid-2 mb-8">' +
          '<button id="v4BtnPsFace" class="btn-sm btn-primary" type="button">🙂 Face Ref' + (v4State.photoshootFaceDataUrl ? " ✓" : "") + '</button>' +
          '<button id="v4BtnPsBody" class="btn-sm" type="button">🧍 Body Ref' + (v4State.photoshootBodyDataUrl ? " ✓" : "") + '</button>' +
          '</div>' +
          '<input id="v4PsFaceIn" type="file" accept="image/*" class="hidden" />' +
          '<input id="v4PsBodyIn" type="file" accept="image/*" class="hidden" />' +
          '<div class="v4-chip-row">' + styles.map((s) => '<button class="pill' + (v4State.photoshootStyle === s ? " active" : "") + '" data-ps="' + s + '" type="button">' + s + "</button>").join("") + '</div>' +
          '<div class="row mb-8"><label style="margin:0;">Batch</label><select id="v4PsBatch" class="grow"><option value="1">1 Photo</option><option value="2" selected>2 Photos</option><option value="4">4 Photos</option></select></div>' +
          '<button id="v4BtnRunPs" class="btn-start" style="width:100%;" type="button">📸 Apply Photoshoot Setup &amp; Start</button>';

        $("v4BtnPsFace").addEventListener("click", () => $("v4PsFaceIn").click());
        $("v4BtnPsBody").addEventListener("click", () => $("v4PsBodyIn").click());
        $("v4PsFaceIn").addEventListener("change", async (e) => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          v4State.photoshootFaceDataUrl = await fileToBase64(f);
          renderSpecializedWorkspace("photoshoot");
        });
        $("v4PsBodyIn").addEventListener("change", async (e) => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          v4State.photoshootBodyDataUrl = await fileToBase64(f);
          renderSpecializedWorkspace("photoshoot");
        });
        box.querySelectorAll("[data-ps]").forEach((b) => {
          b.addEventListener("click", () => {
            v4State.photoshootStyle = b.dataset.ps;
            box.querySelectorAll("[data-ps]").forEach((p) => p.classList.toggle("active", p === b));
          });
        });
        $("v4BtnRunPs").addEventListener("click", () => {
          selectModelByHint("zimage");
          const batch = $("v4PsBatch").value || "2";
          if ($("batchSlider")) {
            $("batchSlider").value = batch;
            $("batchSlider").dispatchEvent(new Event("input"));
          }
          if (v4State.photoshootFaceDataUrl) {
            setAttachedRef({ label: "Photoshoot Face Ref" + (v4State.photoshootBodyDataUrl ? " + Body Ref" : ""), dataUrl: v4State.photoshootFaceDataUrl, promptAnchor: "" });
          }
          const baseP = ($("promptInput") && $("promptInput").value.trim()) || "professional fashion subject";
          if ($("promptInput")) {
            $("promptInput").value = baseP + ", " + v4State.photoshootStyle + " photoshoot, studio lighting, 85mm portrait lens, editorial magazine quality";
            $("promptInput").dispatchEvent(new Event("input"));
          }
          if ($("btnStartGen")) $("btnStartGen").click();
        });
      } else if (toolId === "collabs") {
        const chars = await (idbGetAllChars ? idbGetAllChars() : Promise.resolve([]));
        const opts = '<option value="">-- Select Character --</option>' +
          (chars || []).map((c) => '<option value="' + String(c.id).replace(/"/g, "&quot;") + '">' + String(c.name || "Character").replace(/</g, "&lt;") + "</option>").join("");
        box.innerHTML =
          '<div class="card-title"><span>👥 Collabs (2 Characters)</span><span class="badge badge-purple">Cast Duo</span></div>' +
          '<div class="grid-2 mb-8">' +
          '<div><label>Character A</label><select id="v4CollabA">' + opts + '</select></div>' +
          '<div><label>Character B</label><select id="v4CollabB">' + opts + '</select></div>' +
          '</div>' +
          '<input id="v4CollabScene" type="text" class="mb-8" placeholder="Scene prompt (e.g., walking together in neon Tokyo at night)" />' +
          '<button id="v4BtnApplyCollab" class="btn-start" style="width:100%;" type="button">👥 Combine Cast Anchors &amp; Generate</button>';

        $("v4BtnApplyCollab").addEventListener("click", () => {
          const a = (chars || []).find((c) => String(c.id) === String($("v4CollabA").value));
          const b = (chars || []).find((c) => String(c.id) === String($("v4CollabB").value));
          if (!a || !b) { toast("Pick both Character A and Character B from your Cast"); return; }
          const scene = $("v4CollabScene").value.trim() || "standing together in a cinematic scene";
          const combined = (a.promptAnchor || a.name) + " together with " + (b.promptAnchor || b.name) + ", " + scene;
          if ($("promptInput")) {
            $("promptInput").value = combined;
            $("promptInput").dispatchEvent(new Event("input"));
          }
          if (a.photos && a.photos[0]) {
            setAttachedRef({ label: "Collab: " + a.name + " + " + b.name, dataUrl: a.photos[0], promptAnchor: "" });
          }
          toast("Combined " + a.name + " + " + b.name + "!");
          if ($("btnStartGen")) $("btnStartGen").click();
        });
      } else if (toolId === "restore") {
        box.innerHTML =
          '<div class="card-title"><span>💎 Upscale &amp; Photo Restorer</span><span class="badge badge-purple">2x / 4K</span></div>' +
          '<div class="row mb-8"><button id="v4BtnPickRestore" class="btn-primary grow" type="button">📷 Pick Photo to Restore</button><span class="muted" style="font-size:11px;">' + (v4State.restoreLabel || "None").replace(/</g, "&lt;") + '</span></div>' +
          '<input id="v4RestoreInput" type="file" accept="image/*" class="hidden" />' +
          '<div class="v4-chip-row">' +
          '<button class="pill" data-up="1x" type="button">Restore Only</button>' +
          '<button class="pill active" data-up="2x" type="button">2x Upscale</button>' +
          '<button class="pill" data-up="4k" type="button">4K Upscale</button>' +
          '</div>' +
          '<div class="toggle-row mb-8"><div><div style="font-weight:700;font-size:13px;">Safe-Face Preserve</div><div class="muted" style="font-size:11px;">Gentler denoise &amp; unsharp to protect facial identity</div></div><label class="switch"><input id="v4SafeFace" type="checkbox" checked /><span class="switch-slider"></span></label></div>' +
          '<button id="v4BtnRunRestore" class="btn-start" style="width:100%;" type="button">💎 Restore &amp; Upscale on Colab</button>';

        let upMode = "2x";
        box.querySelectorAll("[data-up]").forEach((b) => {
          b.addEventListener("click", () => {
            upMode = b.dataset.up;
            box.querySelectorAll("[data-up]").forEach((p) => p.classList.toggle("active", p === b));
          });
        });
        $("v4BtnPickRestore").addEventListener("click", () => $("v4RestoreInput").click());
        $("v4RestoreInput").addEventListener("change", async (e) => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          v4State.restoreB64 = await fileToBase64(f);
          v4State.restoreServerItem = null;
          v4State.restoreLabel = f.name;
          renderSpecializedWorkspace("restore");
        });
        $("v4BtnRunRestore").addEventListener("click", async () => {
          if (!v4State.restoreB64 && !v4State.restoreServerItem) { toast("Pick a photo (or send one from Gallery)"); return; }
          try {
            $("v4BtnRunRestore").disabled = true;
            $("v4BtnRunRestore").textContent = "⏳ Restoring & Upscaling (" + upMode + ")...";
            const payload = {
              upscale: upMode,
              safe_face: !!($("v4SafeFace") && $("v4SafeFace").checked),
              denoise: true,
              deblur: true
            };
            if (v4State.restoreB64) {
              payload.image_b64 = v4State.restoreB64;
              payload.name = v4State.restoreLabel || "photo.png";
            } else {
              payload.filename = v4State.restoreServerItem.filename;
              payload.subfolder = v4State.restoreServerItem.subfolder || "";
              payload.type = v4State.restoreServerItem.type || "output";
            }
            const res = await postHelper("/comfy_studio/restore", payload);
            if (res) {
              showServerResultInOutput(res, "Restored " + upMode.toUpperCase());
              toast("Photo restored & upscaled (" + upMode.toUpperCase() + ")!");
            }
          } catch (err) {
            toast("Restore error: " + err.message);
          } finally {
            if ($("v4BtnRunRestore")) {
              $("v4BtnRunRestore").disabled = false;
              $("v4BtnRunRestore").textContent = "💎 Restore & Upscale on Colab";
            }
          }
        });
      }
    }

    function selectModelByHint(hint) {
      const sel = $("modelSelect");
      if (!sel || !hint) return;
      const opts = Array.from(sel.options);
      const match = opts.find((o) => {
        const s = (o.value + " " + o.textContent).toLowerCase();
        if (hint === "wan_animate") return s.includes("animate");
        if (hint === "wan2.2") return s.includes("wan") && !s.includes("animate");
        if (hint === "zimage") return s.includes("z-image") || s.includes("zimage") || s.includes("flux");
        return false;
      });
      if (match) {
        sel.value = match.value;
        sel.dispatchEvent(new Event("change"));
      }
    }

    function openTool(toolId) {
      if (toolId === "filmmaker") {
        switchTab("generate");
        if ($("btnOpenStoryboard")) $("btnOpenStoryboard").click();
        injectFilmMakerCastSelector();
        return;
      }
      if (toolId === "lora") {
        switchTab("learning");
        if ($("v4LoraLibraryCard")) $("v4LoraLibraryCard").scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      if (toolId === "cloud") {
        switchTab("learning");
        if ($("btnManageCloudModels")) $("btnManageCloudModels").click();
        else if ($("cloudModelsModal")) $("cloudModelsModal").classList.add("open");
        return;
      }
      if (toolId === "grabber") {
        switchTab("videoref");
        return;
      }

      activeTool = toolId;
      const meta = TOOL_META[toolId] || TOOL_META.i2v;
      if ($("v4ToolTitle")) $("v4ToolTitle").textContent = meta.title;
      if ($("v4ToolSub")) $("v4ToolSub").textContent = meta.sub;
      if (meta.modelHint) selectModelByHint(meta.modelHint);
      if (toolId === "editor" && $("denoiseSlider")) {
        $("denoiseSlider").value = "0.65";
        $("denoiseSlider").dispatchEvent(new Event("input"));
      }
      setParamsOpen(false);
      renderSpecializedWorkspace(toolId);
      switchTab("generate");
    }

    // ---------- LoRA Effects Library Renderer ----------
    function renderLoraLibrary() {
      const grid = $("v4LoraGrid");
      if (!grid) return;
      grid.innerHTML = "";
      LORA_LIBRARY.forEach((l) => {
        const el = document.createElement("div");
        el.className = "v4-lora-card";
        el.innerHTML =
          '<div class="v4-lora-title">' + l.name + '</div>' +
          '<div class="v4-lora-meta">' + l.kind + ' • str ' + l.strength + '</div>' +
          '<div class="v4-lora-meta" style="color:#a5b4fc;">' + l.file + '</div>' +
          '<div class="row" style="gap:6px;margin-top:auto;">' +
          '<button class="btn-sm btn-primary grow" data-apply="1" type="button">Apply</button>' +
          '<button class="btn-sm" data-wget="1" type="button">📋 wget</button>' +
          '</div>';
        el.querySelector("[data-apply]").addEventListener("click", () => {
          if ($("promptInput")) {
            const cur = $("promptInput").value.trim();
            $("promptInput").value = cur ? cur + ", " + l.trigger : l.trigger;
            $("promptInput").dispatchEvent(new Event("input"));
          }
          if ($("charLoraInput")) $("charLoraInput").value = l.file;
          toast("Applied LoRA: " + l.name + " (" + l.file + ")");
          openTool("t2i");
        });
        el.querySelector("[data-wget]").addEventListener("click", () => {
          copyText(l.cmd, l.name + " Colab wget");
        });
        grid.appendChild(el);
      });
    }

    // ---------- Film Maker 2-Character Cast Selector inside Storyboard Modal ----------
    async function injectFilmMakerCastSelector() {
      const modal = $("storyboardModal");
      if (!modal || $("v4SbCastWrap")) return;
      const sheet = modal.querySelector(".modal-sheet");
      if (!sheet) return;
      const chars = await (idbGetAllChars ? idbGetAllChars() : Promise.resolve([]));
      const opts = '<option value="">None</option>' +
        (chars || []).map((c) => '<option value="' + String(c.promptAnchor || c.name).replace(/"/g, "&quot;") + '">' + String(c.name || "Char").replace(/</g, "&lt;") + "</option>").join("");
      const wrap = document.createElement("div");
      wrap.id = "v4SbCastWrap";
      wrap.className = "grid-2 mb-8";
      wrap.innerHTML =
        '<div><label>Cast A</label><select id="v4SbCastA">' + opts + '</select></div>' +
        '<div><label>Cast B</label><select id="v4SbCastB">' + opts + '</select></div>';
      const title = sheet.querySelector(".card-title");
      if (title && title.nextSibling) sheet.insertBefore(wrap, title.nextSibling);
      else sheet.prepend(wrap);
    }

    // ---------- Bind Tools Hub & Nav ----------
    document.querySelectorAll(".v4-tool-card[data-tool]").forEach((btn) => {
      btn.addEventListener("click", () => openTool(btn.dataset.tool));
    });
    if ($("btnBackToTools")) $("btnBackToTools").addEventListener("click", () => switchTab("tools"));
    if ($("btnVideoRefBackTools")) $("btnVideoRefBackTools").addEventListener("click", () => switchTab("tools"));
    if ($("btnOpenCollabFromCast")) $("btnOpenCollabFromCast").addEventListener("click", () => openTool("collabs"));

    // Refresh gallery whenever Gallery tab is tapped
    document.querySelectorAll(".nav-btn[data-tab='gallery']").forEach((b) => {
      b.addEventListener("click", () => renderGallery());
    });

    // Initial v4 setup: collapse parameters drawer on Create, render LoRA library & Gallery, land on Tools Hub
    setParamsOpen(false);
    renderLoraLibrary();
    renderGallery();
    switchTab("tools");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(boot, 160));
  } else {
    setTimeout(boot, 160);
  }
})();
