/* Comfy Studio v3.0.0 — Deep Link, Live Camera Viewfinder, Quick Preview + WS, First+Last Frame, Wan-Animate-2, Storyboard, Post-Processing, Prompt Enhancer, A/B Seed Grid */
(function () {
  "use strict";

  const WAN_ANIMATE_MODEL = {
    id: "wan_animate_2_14b",
    name: "Wan-Animate 14B (Video-to-Video / Motion Transfer)",
    type: "video",
    loader: "UNETLoader",
    unet: "Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors",
    clip: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    clipType: "wan",
    vae: "wan_2.1_vae.safetensors",
    clipVision: "clip_vision_h.safetensors",
    fastLora: "lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors",
    defaultSteps: 6,
    defaultCfg: 1.0,
    defaultSampler: "euler",
    defaultScheduler: "simple",
    builtin: true
  };

  const WAN_ANIMATE_DL_CMD =
    "!mkdir -p /content/ComfyUI/models/diffusion_models && wget -q --show-progress -c https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled/resolve/main/Wan22Animate/Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors -O /content/ComfyUI/models/diffusion_models/wan2.2_animate_14B_fp8_e4m3fn_scaled_KJ.safetensors";

  const NEG_PRESETS = {
    cinematic: "blurry, lowres, overexposed, watermark, text, logo, jpeg artifacts, bad framing, distorted anatomy, plastic skin",
    portrait: "deformed face, asymmetrical eyes, extra fingers, mutated hands, uncanny valley, airbrushed skin, blurry, watermark, low quality",
    anime: "3d render, photorealistic, bad hands, blurry, messy lineart, watermark, text, cropped, lowres, extra limbs",
    video: "flickering, temporal jitter, warping, morphing faces, frozen background, ghosting, motion blur artifacts, low fps, watermark, text"
  };

  const CAM_PROMPTS = {
    "Static Lock": "locked-off tripod shot, steady composition",
    "Pan Left": "smooth cinematic camera pan left",
    "Pan Right": "smooth cinematic camera pan right",
    "Zoom In": "slow dramatic camera zoom in",
    "Zoom Out": "smooth revealing camera zoom out",
    "Dolly In": "cinematic forward dolly-in tracking shot",
    "Orbit": "360-degree orbital camera circling subject",
    "Tilt Up": "cinematic camera tilt up reveal",
    "Drone Aerial": "sweeping aerial drone shot",
    "Handheld": "organic handheld cinema camera movement"
  };

  function bootV3() {
    const cs = window.__cs;
    if (!cs) return;
    const { state, $, toast, copyText, loadJson, saveJson, cleanUrl } = cs;

    const v3 = {
      camera: "Static Lock",
      camClass: "cam-static",
      camArrow: "● Static Lock",
      motion: 5,
      endFrameDataUrl: null,
      draftDataUrl: null,
      drivingVideoName: null,
      drivingVideoUrl: null,
      drivingVideoFile: null,
      drivingVideoServerName: null,
      drivingVideoMeta: null,
      abCount: 1,
      undoPrompt: "",
      scenes: loadJson("cs_storyboard_scenes", [
        { id: "sc_1", prompt: "", duration: 5, charId: "" },
        { id: "sc_2", prompt: "", duration: 5, charId: "" }
      ]),
      ws: null,
      wsBlobUrl: null,
      stitchedMovie: null
    };

    // ---------- 1. Deep Link Auto-Connect ----------
    window.onDeepLinkConnect = function (url, relay) {
      if (relay && cs.setRelayTopic) cs.setRelayTopic(relay);
      if (!url) return;
      const cleaned = cleanUrl(url);
      if (!cleaned) return;
      cs.setServerUrl(cleaned, true);
      toast("Connected via 1-Tap Link!");
      const btn = $("btnTestConn");
      if (btn) btn.click();
    };
    window.__csHasEndFrame = function () { return !!v3.endFrameDataUrl; };
    cs.getDrivingVideoState = function () {
      return {
        name: v3.drivingVideoName,
        url: v3.drivingVideoUrl,
        file: v3.drivingVideoFile,
        serverName: v3.drivingVideoServerName,
        meta: v3.drivingVideoMeta
      };
    };

    // ---------- 2. Inject Wan-Animate-2 14B into Model Selector ----------
    function ensureWanAnimateOption() {
      const sel = $("modelSelect");
      if (!sel) return;
      if (!sel.querySelector('option[value="wan_animate_2_14b"]')) {
        const opt = document.createElement("option");
        opt.value = "wan_animate_2_14b";
        opt.textContent = "🎬 " + WAN_ANIMATE_MODEL.name;
        const firstCustom = sel.querySelector('option[value^="custom_"], option[value^="cloud_"]');
        if (firstCustom) sel.insertBefore(opt, firstCustom);
        else sel.appendChild(opt);
      }
      updateWanAnimateVisibility();
    }

    function updateWanAnimateVisibility() {
      const sel = $("modelSelect");
      const bar = $("wanAnimateBar");
      if (!sel || !bar) return;
      const isAnim = sel.value === "wan_animate_2_14b";
      bar.classList.toggle("hidden", !isAnim);
      if (isAnim) {
        $("videoVarsSection").classList.remove("hidden");
        $("fluxQuantRow").classList.add("hidden");
      }
    }

    // Wrap getSelectedModel so Wan-Animate-2 works seamlessly with ComfyUI workflow builder
    const origGetSelectedModel = cs.getSelectedModel;
    cs.getSelectedModel = function () {
      if ($("modelSelect") && $("modelSelect").value === "wan_animate_2_14b") return WAN_ANIMATE_MODEL;
      return origGetSelectedModel();
    };

    // ---------- 3. Camera Direction + Motion Intensity + Live Animated Viewfinder ----------
    function motionDescriptor(m) {
      if (m <= 2) return "very subtle gentle motion";
      if (m <= 4) return "calm controlled motion";
      if (m <= 6) return "natural cinematic motion";
      if (m <= 8) return "energetic dynamic motion";
      return "high-energy intense cinematic action motion";
    }

    function updateViewfinderVisual() {
      const vf = $("vfMedia");
      const ph = $("vfPlaceholder");
      const arrow = $("vfArrowBadge");
      const mb = $("motionBadge");
      if (!vf) return;

      const bgUrl = v3.wsBlobUrl || v3.draftDataUrl || (state.attachedRef && state.attachedRef.dataUrl) || "";
      if (bgUrl) {
        vf.style.backgroundImage = 'url("' + bgUrl.replace(/"/g, "") + '")';
        if (ph) ph.classList.add("hidden");
      } else {
        vf.style.backgroundImage = "none";
        if (ph) ph.classList.remove("hidden");
      }

      const amp = (0.35 + (v3.motion - 1) * 0.12).toFixed(2);
      const dur = (7.2 - (v3.motion - 1) * 0.54).toFixed(2) + "s";
      vf.style.setProperty("--cam-amp", amp);
      vf.style.setProperty("--cam-dur", dur);

      vf.className = "vf-media " + v3.camClass;
      if (arrow) arrow.textContent = v3.camArrow + " • Motion " + v3.motion + "/10";
      if (mb) mb.textContent = "Motion " + v3.motion + " / 10";
    }

    // Wrap applyLearnedStyle so camera direction + motion intensity are injected into every prompt
    const origApplyStyle = cs.applyLearnedStyle;
    cs.applyLearnedStyle = function (prompt, negPrompt) {
      const base = origApplyStyle(prompt, negPrompt);
      const extras = [];
      const camCue = CAM_PROMPTS[v3.camera];
      if (camCue && v3.camera !== "Static Lock") extras.push(camCue);
      const mCue = motionDescriptor(v3.motion);
      if (v3.motion !== 5) extras.push(mCue);
      let finalP = base.prompt;
      if (extras.length) {
        const low = finalP.toLowerCase();
        const add = extras.filter((x) => !low.includes(x.slice(0, 12)));
        if (add.length) finalP = finalP ? finalP + ", " + add.join(", ") : add.join(", ");
      }
      return { prompt: finalP, negPrompt: base.negPrompt };
    };

    // ---------- 4. Live Assembled Prompt Preview ----------
    function updateAssembledPreview() {
      const box = $("assembledPromptBox");
      if (!box) return;
      const rawP = ($("promptInput") && $("promptInput").value.trim()) || "";
      const rawN = ($("negPromptInput") && $("negPromptInput").value.trim()) || "";
      let combined = rawP;
      if (state.attachedRef && state.attachedRef.anchor) {
        const anc = state.attachedRef.anchor.trim();
        if (anc && !combined.toLowerCase().includes(anc.toLowerCase().slice(0, 16))) {
          combined = anc + (combined ? ", " + combined : "");
        }
      }
      const styled = cs.applyLearnedStyle(combined, rawN);
      const sel = $("modelSelect");
      const modelLabel = sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : "Model";
      const w = $("widthInput") ? $("widthInput").value : "832";
      const h = $("heightInput") ? $("heightInput").value : "480";
      const dur = $("durationInput") ? $("durationInput").value : "3";
      const framesTxt = $("frameCountLabel") ? $("frameCountLabel").textContent : "";

      const lines = [
        "<strong>Model:</strong> " + esc(modelLabel) + " &nbsp;|&nbsp; <strong>Res:</strong> " + esc(w + "×" + h) + (framesTxt ? " &nbsp;|&nbsp; <strong>Dur:</strong> " + esc(dur + "s (" + framesTxt + ")") : ""),
        "<strong>Positive:</strong> " + esc(styled.prompt || "(empty)"),
        "<strong>Negative:</strong> " + esc(styled.negPrompt || "(none)"),
        "<strong>Keyframes:</strong> Start=" + (state.attachedRef && state.attachedRef.dataUrl ? "Yes" : "None") + " • End=" + (v3.endFrameDataUrl ? "Yes" : "None") + (v3.drivingVideoName ? " • DrivingVideo=" + esc(v3.drivingVideoName) : "")
      ];
      box.innerHTML = lines.join("<br/>");
      updateViewfinderVisual();
    }

    // Wrap setAttachedRef so viewfinder + preview update immediately when user picks a photo/character/frame
    const origSetAttachedRef = cs.setAttachedRef;
    cs.setAttachedRef = function (refObj) {
      origSetAttachedRef(refObj);
      updateAssembledPreview();
    };

    // ---------- 5. Live WebSocket Denoising Preview ----------
    function connectComfyWs(clientId) {
      disconnectComfyWs();
      const base = cleanUrl($("serverUrlInput").value || state.serverUrl);
      if (!base) return;
      try {
        const wsUrl = base.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:") + "/ws?clientId=" + encodeURIComponent(clientId);
        const ws = new WebSocket(wsUrl);
        ws.binaryType = "blob";
        v3.ws = ws;
        const badge = $("wsLiveBadge");
        const stepBadge = $("vfStepBadge");

        ws.onopen = () => {
          if (badge) badge.textContent = "WS Live";
        };
        ws.onmessage = (ev) => {
          if (ev.data instanceof Blob) {
            if (ev.data.size <= 8) return;
            const imgBlob = ev.data.slice(8);
            if (v3.wsBlobUrl) URL.revokeObjectURL(v3.wsBlobUrl);
            v3.wsBlobUrl = URL.createObjectURL(imgBlob);
            if ($("vfModeBadge")) $("vfModeBadge").textContent = "Live Denoising Preview";
            updateViewfinderVisual();
            return;
          }
          try {
            const msg = JSON.parse(ev.data);
            if (msg.type === "progress" && msg.data) {
              const val = msg.data.value || 0;
              const max = msg.data.max || 0;
              if (stepBadge) {
                stepBadge.textContent = "Step " + val + "/" + max;
                stepBadge.classList.remove("hidden");
              }
              if (max > 0) {
                const pct = Math.round(30 + (val / max) * 60);
                cs.setProgress("Denoising Step " + val + " / " + max + "...", pct);
              }
            }
          } catch (e) {}
        };
        ws.onerror = () => {
          if (badge) badge.textContent = "WS Fallback";
        };
        ws.onclose = () => {
          if (badge) badge.textContent = "WS Ready";
        };
      } catch (e) {
        if ($("wsLiveBadge")) $("wsLiveBadge").textContent = "WS Fallback";
      }
    }

    function disconnectComfyWs() {
      if (v3.ws) {
        try { v3.ws.close(); } catch (e) {}
        v3.ws = null;
      }
      if ($("vfStepBadge")) $("vfStepBadge").classList.add("hidden");
      if ($("vfModeBadge")) $("vfModeBadge").textContent = "Live Camera Preview";
    }

    // ---------- 6. 2-Sec Draft Preview (Fast 4-Step Z-Image Turbo) ----------
    async function runDraftPreview() {
      const baseUrl = cleanUrl($("serverUrlInput").value || state.serverUrl);
      if (!baseUrl) {
        toast("Not connected to Colab GPU yet — tap 🚀 Launch Colab GPU");
        return;
      }
      const rawP = $("promptInput").value.trim();
      if (!rawP) {
        toast("Enter a prompt first");
        return;
      }
      const btn = $("btnDraftPreview");
      btn.disabled = true;
      btn.textContent = "⚡ Drafting...";
      const clientId = "cs_draft_" + Math.random().toString(36).slice(2, 8);
      connectComfyWs(clientId);

      try {
        const w = parseInt($("widthInput").value, 10) || 832;
        const h = parseInt($("heightInput").value, 10) || 480;
        const ratio = w / h;
        const dw = cs.snap16(ratio >= 1 ? 512 : Math.round(512 * ratio));
        const dh = cs.snap16(ratio >= 1 ? Math.round(512 / ratio) : 512);
        const styled = cs.applyLearnedStyle(rawP, $("negPromptInput").value.trim());
        const seed = Math.floor(Math.random() * 4294967295);

        const wf = {
          "1": { class_type: "UNETLoader", inputs: { unet_name: "z_image_turbo_bf16.safetensors", weight_dtype: "default" } },
          "2": { class_type: "CLIPLoader", inputs: { clip_name: "qwen_3_4b.safetensors", type: "lumina2" } },
          "3": { class_type: "VAELoader", inputs: { vae_name: "ae.safetensors" } },
          "4": { class_type: "CLIPTextEncode", inputs: { text: styled.prompt, clip: ["2", 0] } },
          "5": { class_type: "CLIPTextEncode", inputs: { text: styled.negPrompt, clip: ["2", 0] } },
          "6": { class_type: "EmptySD3LatentImage", inputs: { width: dw, height: dh, batch_size: 1 } },
          "7": {
            class_type: "KSampler",
            inputs: {
              model: ["1", 0], positive: ["4", 0], negative: ["5", 0], latent_image: ["6", 0],
              seed: seed, steps: 4, cfg: 1.0, sampler_name: "euler", scheduler: "simple", denoise: 1.0
            }
          },
          "8": { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: ["3", 0] } },
          "9": { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: "CS_Draft_" + Date.now() } }
        };

        const submit = await fetch(baseUrl + "/prompt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: wf, client_id: clientId })
        });
        if (!submit.ok) throw new Error("Draft failed: HTTP " + submit.status);
        const { prompt_id } = await submit.json();

        let outItem = null;
        for (let i = 0; i < 60; i++) {
          await new Promise((r) => setTimeout(r, 1200));
          const hr = await fetch(baseUrl + "/history/" + prompt_id);
          if (hr.ok) {
            const hj = await hr.json();
            const entry = hj[prompt_id];
            if (entry && entry.outputs) {
              for (const k of Object.keys(entry.outputs)) {
                const imgs = entry.outputs[k].images;
                if (imgs && imgs.length) { outItem = imgs[0]; break; }
              }
              if (outItem) break;
            }
          }
        }
        if (!outItem) throw new Error("Draft timed out");
        const viewUrl = baseUrl + "/view?filename=" + encodeURIComponent(outItem.filename) + "&subfolder=" + encodeURIComponent(outItem.subfolder || "") + "&type=" + encodeURIComponent(outItem.type || "output");
        const blob = await (await fetch(viewUrl)).blob();
        v3.draftDataUrl = await blobToDataUrl(blob);
        v3.wsBlobUrl = null;
        $("btnUseDraftStart").disabled = false;
        updateViewfinderVisual();
        toast("Draft ready! Tap 'Use Draft as Start Frame' to animate it.");
      } catch (e) {
        toast("Draft error: " + (e.message || e));
      } finally {
        disconnectComfyWs();
        btn.disabled = false;
        btn.textContent = "⚡ 2-Sec Draft Preview";
      }
    }

    // ---------- 7. First + Last Frame Keyframing ----------
    function setEndFrame(dataUrl, label) {
      v3.endFrameDataUrl = dataUrl;
      const th = $("endFrameThumb");
      const cl = $("btnClearEndFrame");
      if (!dataUrl) {
        th.classList.add("hidden");
        cl.classList.add("hidden");
        $("endFrameLabel").textContent = "No End Frame set";
      } else {
        th.src = dataUrl;
        th.classList.remove("hidden");
        cl.classList.remove("hidden");
        $("endFrameLabel").textContent = label || "End Frame Attached";
      }
      updateAssembledPreview();
    }

    // Wrap buildWorkflow to inject End Frame (Last Frame) when present on Wan video models
    const origBuildWorkflow = cs.buildWorkflow;
    cs.buildWorkflow = function (opts) {
      const wf = origBuildWorkflow(opts);
      if (opts && opts.model && opts.model.type === "video" && opts.uploadedEndName && wf["6"]) {
        wf["14"] = { class_type: "LoadImage", inputs: { image: opts.uploadedEndName } };
        wf["6"].inputs.end_image = ["14", 0];
      }
      return wf;
    };

    // Intercept fetch to /prompt or Cloud API if End Frame is set OR to connect Live WS on regular generation!
    const origFetch = window.fetch.bind(window);
    window.fetch = async function (input, init) {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (url.endsWith("/prompt") && init && init.method === "POST" && typeof init.body === "string") {
        try {
          const payload = JSON.parse(init.body);
          if (payload && payload.client_id) {
            connectComfyWs(payload.client_id);
          }
          if (v3.endFrameDataUrl && payload && payload.prompt && payload.prompt["6"] && payload.prompt["6"].class_type === "Wan22ImageToVideoLatent" && !payload.prompt["14"]) {
            const baseUrl = url.replace(/\/prompt$/, "");
            const endName = await cs.uploadRefImageToComfy(baseUrl, v3.endFrameDataUrl);
            payload.prompt["14"] = { class_type: "LoadImage", inputs: { image: endName } };
            payload.prompt["6"].inputs.end_image = ["14", 0];
            init = Object.assign({}, init, { body: JSON.stringify(payload) });
          }
        } catch (e) {}
      }
      return origFetch(input, init);
    };

    // Also patch AndroidBridge.httpRequest for Cloud API Wan 3.0 End Frame injection
    if (window.AndroidBridge && window.AndroidBridge.httpRequest && !window.AndroidBridge.__v3Wrapped) {
      const origBridgeHttp = window.AndroidBridge.httpRequest.bind(window.AndroidBridge);
      window.AndroidBridge.httpRequest = function (method, url, headersJson, body) {
        if (method === "POST" && v3.endFrameDataUrl && body && body.trim().startsWith("{")) {
          try {
            const obj = JSON.parse(body);
            if (url.includes("fal.run")) {
              obj.end_image_url = v3.endFrameDataUrl;
              obj.last_frame_url = v3.endFrameDataUrl;
              body = JSON.stringify(obj);
            } else if (url.includes("dashscope") && obj.input) {
              obj.input.last_frame_url = v3.endFrameDataUrl;
              body = JSON.stringify(obj);
            }
          } catch (e) {}
        }
        return origBridgeHttp(method, url, headersJson, body);
      };
      window.AndroidBridge.__v3Wrapped = true;
    }

    // ---------- 8. Prompt Enhancer & Negative Presets ----------
    async function enhancePrompt() {
      const inp = $("promptInput");
      const raw = inp.value.trim();
      if (!raw) {
        toast("Type a base prompt first");
        return;
      }
      v3.undoPrompt = raw;
      $("btnUndoPrompt").classList.remove("hidden");
      const model = cs.getSelectedModel();
      const isVideo = model && model.type === "video";
      const baseUrl = cleanUrl($("serverUrlInput").value || state.serverUrl);

      if (baseUrl) {
        try {
          const res = await fetch(baseUrl + "/comfy_studio/enhance_prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prompt: raw, is_video: isVideo })
          });
          if (res.ok) {
            const data = await res.json();
            if (data.ok && data.enhanced) {
              inp.value = data.enhanced;
              updateAssembledPreview();
              toast("Prompt enhanced via Colab!");
              return;
            }
          }
        } catch (e) {}
      }

      // Instant on-device fallback
      const add = [
        "cinematic volumetric lighting",
        "shot on 35mm anamorphic lens",
        "rich micro-textures and crisp detail",
        "atmospheric depth of field",
        "masterpiece color grading"
      ];
      if (isVideo) add.push("fluid physically accurate motion, temporal consistency");
      inp.value = raw.replace(/[,\s]+$/, "") + ", " + add.join(", ");
      updateAssembledPreview();
      toast("Prompt enhanced!");
    }

    // ---------- 9. A/B Seed Grid (2x / 4x Compare) ----------
    async function runAbGrid(count) {
      const baseUrl = cleanUrl($("serverUrlInput").value || state.serverUrl);
      if (!baseUrl) { toast("Not connected to Colab GPU yet — tap 🚀 Launch Colab GPU"); return; }
      const rawP = $("promptInput").value.trim();
      if (!rawP) { toast("Enter a prompt first"); return; }

      state.isGenerating = true;
      state.abortPoll = false;
      $("btnStartGen").disabled = true;
      $("btnStopGen").classList.remove("hidden");

      const wrap = $("abGridWrap");
      wrap.classList.remove("hidden");
      wrap.innerHTML = '<div class="muted" style="grid-column:1/-1;">Generating ' + count + ' A/B seed variations...</div>';

      const results = [];
      try {
        const model = cs.getSelectedModel();
        let combined = rawP;
        if (state.attachedRef && state.attachedRef.anchor) combined = state.attachedRef.anchor + ", " + combined;
        const styled = cs.applyLearnedStyle(combined, $("negPromptInput").value.trim());

        let uploadedRefName = null;
        if (state.attachedRef && state.attachedRef.dataUrl) {
          uploadedRefName = await cs.uploadRefImageToComfy(baseUrl, state.attachedRef.dataUrl);
        }
        let uploadedEndName = null;
        if (v3.endFrameDataUrl && model.type === "video") {
          uploadedEndName = await cs.uploadRefImageToComfy(baseUrl, v3.endFrameDataUrl);
        }

        const width = cs.snap16(parseInt($("widthInput").value, 10) || 832);
        const height = cs.snap16(parseInt($("heightInput").value, 10) || 480);
        const fps = parseInt($("fpsSelect").value, 10) || 24;
        const secs = Math.min(5, parseFloat($("durationInput").value) || 3);
        const frames = Math.min(121, 4 * Math.max(1, Math.round((secs * fps) / 4)) + 1);
        const steps = parseInt($("stepsInput").value, 10) || 20;
        const cfg = parseFloat($("cfgInput").value) || 3.5;
        const denoise = model.type === "video" ? 1.0 : (parseFloat($("denoiseInput").value) || 1.0);

        for (let i = 0; i < count; i++) {
          if (state.abortPoll) break;
          const seed = Math.floor(Math.random() * 4294967295);
          cs.setProgress("A/B Variation " + (i + 1) + " / " + count + " (Seed " + seed + ")...", Math.round(((i + 0.3) / count) * 90));
          const wf = cs.buildWorkflow({
            model,
            prompt: styled.prompt,
            negPrompt: styled.negPrompt,
            width, height, frames, fps,
            videoNode: $("videoNodeSelect").value,
            steps, cfg, denoise,
            sampler: $("samplerSelect").value,
            scheduler: $("schedulerSelect").value,
            seed,
            batch: 1,
            uploadedRefName,
            uploadedEndName,
            loraName: state.attachedRef ? state.attachedRef.lora : "",
            loraStrength: state.attachedRef ? state.attachedRef.loraStrength : 0.85,
            fluxFile: $("fluxFileSelect").value
          });
          const clientId = "cs_ab_" + i + "_" + Math.random().toString(36).slice(2, 7);
          const sRes = await fetch(baseUrl + "/prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prompt: wf, client_id: clientId })
          });
          if (!sRes.ok) throw new Error("HTTP " + sRes.status);
          const { prompt_id } = await sRes.json();

          let outItem = null;
          for (let p = 0; p < 240 && !state.abortPoll; p++) {
            await new Promise((r) => setTimeout(r, 1500));
            const hr = await fetch(baseUrl + "/history/" + prompt_id);
            if (hr.ok) {
              const hj = await hr.json();
              const entry = hj[prompt_id];
              if (entry && entry.outputs) {
                for (const k of Object.keys(entry.outputs)) {
                  const o = entry.outputs[k];
                  const list = o.videos || o.gifs || o.images;
                  if (list && list.length) { outItem = list[0]; break; }
                }
                if (outItem) break;
              }
            }
          }
          if (!outItem) continue;
          const viewUrl = baseUrl + "/view?filename=" + encodeURIComponent(outItem.filename) + "&subfolder=" + encodeURIComponent(outItem.subfolder || "") + "&type=" + encodeURIComponent(outItem.type || "output");
          const lower = outItem.filename.toLowerCase();
          const isVideo = lower.endsWith(".mp4") || lower.endsWith(".webm");
          const mimeType = lower.endsWith(".mp4") ? "video/mp4" : lower.endsWith(".webm") ? "video/webm" : "image/png";
          const item = { url: viewUrl, filename: outItem.filename, subfolder: outItem.subfolder || "", type: outItem.type || "output", mimeType, isVideo, seed };
          results.push(item);
          renderAbGrid(results);
          if (state.autoSave) await cs.saveOutputToPhone(item);
        }
        cs.setProgress("A/B Grid complete (" + results.length + " variations)!", 100);
      } catch (e) {
        cs.setProgress("A/B Grid error: " + (e.message || e), 0);
        toast("A/B error: " + (e.message || e));
      } finally {
        disconnectComfyWs();
        state.isGenerating = false;
        $("btnStartGen").disabled = false;
        $("btnStopGen").classList.add("hidden");
      }
    }

    function renderAbGrid(items) {
      const wrap = $("abGridWrap");
      wrap.innerHTML = items.map((it, idx) => {
        const media = it.isVideo
          ? '<video controls playsinline muted loop src="' + escAttr(it.url) + '"></video>'
          : '<img src="' + escAttr(it.url) + '" alt="ab" />';
        return (
          '<div class="ab-card">' +
          media +
          '<div class="muted" style="font-size:10px;margin-bottom:4px;">Seed ' + it.seed + "</div>" +
          '<div class="row" style="gap:4px;">' +
          '<button class="btn-sm" data-ab-like="' + idx + '">👍</button>' +
          '<button class="btn-sm btn-emerald" data-ab-save="' + idx + '">💾 Save</button>' +
          '<button class="btn-sm btn-primary grow" data-ab-vid="' + idx + '">🎬 Video</button>' +
          "</div></div>"
        );
      }).join("");

      wrap.querySelectorAll("[data-ab-save]").forEach((b) => {
        b.addEventListener("click", () => cs.saveOutputToPhone(items[parseInt(b.getAttribute("data-ab-save"), 10)]));
      });
      wrap.querySelectorAll("[data-ab-like]").forEach((b) => {
        b.addEventListener("click", () => {
          const it = items[parseInt(b.getAttribute("data-ab-like"), 10)];
          $("seedInput").value = it.seed;
          toast("👍 Liked! Seed " + it.seed + " loaded.");
        });
      });
      wrap.querySelectorAll("[data-ab-vid]").forEach((b) => {
        b.addEventListener("click", async () => {
          const it = items[parseInt(b.getAttribute("data-ab-vid"), 10)];
          if (it.isVideo) { toast("Already a video"); return; }
          try {
            const blob = await (await fetch(it.url)).blob();
            const d = await blobToDataUrl(blob);
            cs.setAttachedRef({ dataUrl: d, label: "A/B Seed " + it.seed, characterId: null, anchor: "", lora: "", loraStrength: 0.85 });
            $("modelSelect").value = "wan22_5b";
            cs.onModelChange(true);
            toast("Sent to Wan 2.2 Video as Start Frame!");
          } catch (e) { toast("Could not attach"); }
        });
      });
    }

    // ---------- 10. Storyboard Timeline + Server-Side MP4 Stitch ----------
    async function renderStoryboard() {
      const list = $("storyboardList");
      const chars = await cs.idbGetAllChars();
      list.innerHTML = v3.scenes.map((sc, idx) => {
        const charOpts = '<option value="">-- No Character --</option>' +
          chars.map((c) => '<option value="' + escAttr(c.id) + '"' + (c.id === sc.charId ? " selected" : "") + ">" + esc(c.name) + "</option>").join("");
        return (
          '<div class="sb-scene">' +
          '<div class="row mb-8">' +
          '<strong class="grow">Scene ' + (idx + 1) + "</strong>" +
          '<button class="btn-sm" data-sb-up="' + idx + '">↑</button>' +
          '<button class="btn-sm" data-sb-dn="' + idx + '">↓</button>' +
          '<button class="btn-sm btn-danger" data-sb-del="' + idx + '">✕</button>' +
          "</div>" +
          '<textarea data-sb-prompt="' + idx + '" placeholder="Describe Scene ' + (idx + 1) + '..." style="min-height:52px;margin-bottom:6px;">' + esc(sc.prompt) + "</textarea>" +
          '<div class="grid-2">' +
          '<div><label>Duration (s)</label><input type="number" min="2" max="10" step="1" data-sb-dur="' + idx + '" value="' + (sc.duration || 5) + '" /></div>' +
          '<div><label>Character</label><select data-sb-char="' + idx + '">' + charOpts + "</select></div>" +
          "</div></div>"
        );
      }).join("");

      list.querySelectorAll("[data-sb-prompt]").forEach((el) => {
        el.addEventListener("input", () => {
          v3.scenes[parseInt(el.getAttribute("data-sb-prompt"), 10)].prompt = el.value;
          saveJson("cs_storyboard_scenes", v3.scenes);
        });
      });
      list.querySelectorAll("[data-sb-dur]").forEach((el) => {
        el.addEventListener("input", () => {
          v3.scenes[parseInt(el.getAttribute("data-sb-dur"), 10)].duration = parseFloat(el.value) || 5;
          saveJson("cs_storyboard_scenes", v3.scenes);
        });
      });
      list.querySelectorAll("[data-sb-char]").forEach((el) => {
        el.addEventListener("change", () => {
          v3.scenes[parseInt(el.getAttribute("data-sb-char"), 10)].charId = el.value;
          saveJson("cs_storyboard_scenes", v3.scenes);
        });
      });
      list.querySelectorAll("[data-sb-up]").forEach((b) => {
        b.addEventListener("click", () => {
          const i = parseInt(b.getAttribute("data-sb-up"), 10);
          if (i <= 0) return;
          const tmp = v3.scenes[i - 1]; v3.scenes[i - 1] = v3.scenes[i]; v3.scenes[i] = tmp;
          saveJson("cs_storyboard_scenes", v3.scenes);
          renderStoryboard();
        });
      });
      list.querySelectorAll("[data-sb-dn]").forEach((b) => {
        b.addEventListener("click", () => {
          const i = parseInt(b.getAttribute("data-sb-dn"), 10);
          if (i >= v3.scenes.length - 1) return;
          const tmp = v3.scenes[i + 1]; v3.scenes[i + 1] = v3.scenes[i]; v3.scenes[i] = tmp;
          saveJson("cs_storyboard_scenes", v3.scenes);
          renderStoryboard();
        });
      });
      list.querySelectorAll("[data-sb-del]").forEach((b) => {
        b.addEventListener("click", () => {
          const i = parseInt(b.getAttribute("data-sb-del"), 10);
          v3.scenes.splice(i, 1);
          saveJson("cs_storyboard_scenes", v3.scenes);
          renderStoryboard();
        });
      });
    }

    async function runFullStoryboard() {
      const baseUrl = cleanUrl($("serverUrlInput").value || state.serverUrl);
      if (!baseUrl) { toast("Not connected to Colab GPU yet — tap 🚀 Launch Colab GPU"); return; }
      const validScenes = v3.scenes.filter((s) => s.prompt && s.prompt.trim());
      if (!validScenes.length) { toast("Enter a prompt in at least one scene"); return; }

      const statusEl = $("sbStatus");
      const btn = $("btnRunStoryboard");
      btn.disabled = true;
      $("sbMovieWrap").classList.add("hidden");

      const chars = await cs.idbGetAllChars();
      const clips = [];
      let carryFrame = state.attachedRef && state.attachedRef.dataUrl ? state.attachedRef.dataUrl : null;

      try {
        const width = cs.snap16(parseInt($("widthInput").value, 10) || 832);
        const height = cs.snap16(parseInt($("heightInput").value, 10) || 480);
        const fps = parseInt($("fpsSelect").value, 10) || 24;
        const steps = parseInt($("stepsInput").value, 10) || 20;
        const cfg = parseFloat($("cfgInput").value) || 5.0;
        const videoModel = cs.getAllModels().find((m) => m.id === "wan22_5b") || cs.getSelectedModel();

        for (let i = 0; i < validScenes.length; i++) {
          const sc = validScenes[i];
          statusEl.textContent = "Rendering Scene " + (i + 1) + " / " + validScenes.length + "...";
          const charObj = sc.charId ? chars.find((c) => c.id === sc.charId) : null;
          let pText = sc.prompt.trim();
          if (charObj && charObj.anchor) pText = charObj.anchor + ", " + pText;
          const styled = cs.applyLearnedStyle(pText, $("negPromptInput").value.trim());

          const refToUse = (charObj && charObj.photos && charObj.photos[0] && i === 0) ? charObj.photos[0] : carryFrame;
          let uploadedRefName = null;
          if (refToUse) uploadedRefName = await cs.uploadRefImageToComfy(baseUrl, refToUse);

          const frames = Math.min(121, 4 * Math.max(1, Math.round(((sc.duration || 5) * fps) / 4)) + 1);
          const wf = cs.buildWorkflow({
            model: videoModel,
            prompt: styled.prompt,
            negPrompt: styled.negPrompt,
            width, height, frames, fps,
            videoNode: $("videoNodeSelect").value,
            steps, cfg, denoise: 1.0,
            sampler: $("samplerSelect").value,
            scheduler: $("schedulerSelect").value,
            seed: Math.floor(Math.random() * 4294967295),
            batch: 1,
            uploadedRefName,
            loraName: charObj ? charObj.lora : "",
            loraStrength: charObj ? charObj.loraStrength : 0.85
          });

          const sRes = await fetch(baseUrl + "/prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prompt: wf, client_id: "cs_sb_" + i })
          });
          if (!sRes.ok) throw new Error("Scene " + (i + 1) + " failed");
          const { prompt_id } = await sRes.json();

          let outItem = null;
          for (let p = 0; p < 300; p++) {
            await new Promise((r) => setTimeout(r, 2000));
            const hr = await fetch(baseUrl + "/history/" + prompt_id);
            if (hr.ok) {
              const hj = await hr.json();
              const entry = hj[prompt_id];
              if (entry && entry.outputs) {
                for (const k of Object.keys(entry.outputs)) {
                  const o = entry.outputs[k];
                  const list = o.videos || o.gifs || o.images;
                  if (list && list.length) { outItem = list[0]; break; }
                }
                if (outItem) break;
              }
            }
          }
          if (!outItem) throw new Error("Scene " + (i + 1) + " timed out");
          clips.push({ filename: outItem.filename, subfolder: outItem.subfolder || "", type: outItem.type || "output" });

          // Extract last frame for next scene continuity
          if (i < validScenes.length - 1) {
            const viewUrl = baseUrl + "/view?filename=" + encodeURIComponent(outItem.filename) + "&subfolder=" + encodeURIComponent(outItem.subfolder || "") + "&type=" + encodeURIComponent(outItem.type || "output");
            try { carryFrame = await grabLastFrame(viewUrl); } catch (e) {}
          }
        }

        statusEl.textContent = "Stitching " + clips.length + " scenes into one MP4 on Colab...";
        const stRes = await fetch(baseUrl + "/comfy_studio/stitch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clips })
        });
        if (!stRes.ok) throw new Error("Stitch endpoint failed (run updated Setup Cell in Colab)");
        const stJson = await stRes.json();
        if (!stJson.ok) throw new Error(stJson.error || "Stitch failed");

        const movieUrl = baseUrl + stJson.video_url;
        v3.stitchedMovie = { url: movieUrl, filename: stJson.filename, mimeType: "video/mp4", isVideo: true };
        $("sbMoviePlayer").src = movieUrl;
        $("sbMovieWrap").classList.remove("hidden");
        statusEl.textContent = "Full Movie ready (" + stJson.clip_count + " scenes stitched)!";
        if (state.autoSave) await cs.saveOutputToPhone(v3.stitchedMovie);
        toast("Storyboard movie stitched!");
      } catch (e) {
        statusEl.textContent = "Error: " + (e.message || e);
        toast("Storyboard error: " + (e.message || e));
      } finally {
        btn.disabled = false;
      }
    }

    // ---------- 11. Post-Processing Tools (Upscale 2x, Face Fix, 60 FPS Smooth, Add Audio) ----------
    async function runPostProcess(op, extra) {
      const baseUrl = cleanUrl($("serverUrlInput").value || state.serverUrl);
      if (!baseUrl) { toast("Not connected to Colab GPU yet — tap 🚀 Launch Colab GPU"); return; }
      const out = state.lastOutput;
      if (!out || !out.filename) { toast("Generate an image or video first!"); return; }

      const st = $("ppStatus");
      st.textContent = "Running " + op + " on Colab...";
      try {
        const body = Object.assign({
          op,
          filename: out.filename,
          subfolder: out.subfolder || "",
          type: out.type || "output"
        }, extra || {});
        const res = await fetch(baseUrl + "/comfy_studio/postprocess", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || "HTTP " + res.status);

        const newUrl = baseUrl + data.url;
        state.lastOutput = Object.assign({}, out, {
          url: newUrl,
          filename: data.filename,
          subfolder: data.subfolder || "comfy_studio_post",
          type: data.type || "output",
          isVideo: !!data.is_video,
          mimeType: data.is_video ? "video/mp4" : "image/png"
        });
        cs.renderOutput(state.lastOutput);
        st.textContent = "Done: " + data.filename;
        if (state.autoSave) await cs.saveOutputToPhone(state.lastOutput);
        toast("Post-process complete: " + op);
      } catch (e) {
        st.textContent = "Error: " + (e.message || e) + " (run updated Setup Cell in Colab)";
        toast("Post-process error: " + (e.message || e));
      }
    }

    // ---------- Helpers ----------
    function esc(s) {
      return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }
    function escAttr(s) {
      return esc(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }
    function blobToDataUrl(blob) {
      return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });
    }
    async function grabLastFrame(videoUrl) {
      const resp = await fetch(videoUrl);
      const bUrl = URL.createObjectURL(await resp.blob());
      try {
        const vid = document.createElement("video");
        vid.muted = true; vid.playsInline = true; vid.src = bUrl;
        await new Promise((res, rej) => { vid.onloadedmetadata = res; vid.onerror = rej; });
        await new Promise((res, rej) => { vid.onseeked = res; vid.onerror = rej; vid.currentTime = Math.max(0, (vid.duration || 0) - 0.05); });
        const c = document.createElement("canvas");
        c.width = vid.videoWidth || 832; c.height = vid.videoHeight || 480;
        c.getContext("2d").drawImage(vid, 0, 0, c.width, c.height);
        return c.toDataURL("image/jpeg", 0.9);
      } finally {
        URL.revokeObjectURL(bUrl);
      }
    }

    // ---------- Wire UI Events ----------
    ensureWanAnimateOption();
    $("modelSelect").addEventListener("change", () => {
      updateWanAnimateVisibility();
      updateAssembledPreview();
    });
    if ($("btnCopyWanAnimateCmd")) {
      $("btnCopyWanAnimateCmd").addEventListener("click", () => copyText(WAN_ANIMATE_DL_CMD, "Wan-Animate Colab Download"));
    }
    $("btnPickDrivingVideo").addEventListener("click", () => $("drivingVideoInput").click());
    $("drivingVideoInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      v3.drivingVideoName = f.name;
      v3.drivingVideoUrl = URL.createObjectURL(f);
      v3.drivingVideoFile = f;
      v3.drivingVideoServerName = null;
      v3.drivingVideoMeta = null;
      $("drivingVideoLabel").textContent = "Driving Video: " + f.name;
      $("btnClearDrivingVideo").classList.remove("hidden");
      updateAssembledPreview();
      toast("Driving video selected: " + f.name);
    });
    $("btnPullDrivingVideo").addEventListener("click", () => {
      const g = window.__csLastGrabbedVideo || null;
      const vid = $("refVideoPlayer");
      const src = (g && g.video_url) || (vid && (vid.currentSrc || vid.src));
      if (!src) { toast("Grab a video in Video Ref first"); return; }
      v3.drivingVideoName = (g && g.title) ? g.title : "Video Ref Clip";
      v3.drivingVideoUrl = src;
      v3.drivingVideoFile = null;
      v3.drivingVideoServerName = (g && g.input_filename) ? g.input_filename : null;
      v3.drivingVideoMeta = g ? { width: g.width || 0, height: g.height || 0, duration: g.duration || 0 } : null;
      $("drivingVideoLabel").textContent = "Driving Video: " + v3.drivingVideoName + (v3.drivingVideoServerName ? " (ready on Colab)" : "");
      $("btnClearDrivingVideo").classList.remove("hidden");
      updateAssembledPreview();
      toast("Driving video pulled from Video Ref!");
    });
    $("btnClearDrivingVideo").addEventListener("click", () => {
      v3.drivingVideoName = null;
      v3.drivingVideoUrl = null;
      v3.drivingVideoFile = null;
      v3.drivingVideoServerName = null;
      v3.drivingVideoMeta = null;
      $("drivingVideoLabel").textContent = "Pick a Driving Reference Video below or pull from Video Ref";
      $("btnClearDrivingVideo").classList.add("hidden");
      updateAssembledPreview();
    });

    // End Frame controls
    $("btnPickEndFrame").addEventListener("click", () => $("endFrameInput").click());
    $("endFrameInput").addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const d = await blobToDataUrl(f);
      setEndFrame(d, "End Frame: " + f.name);
      e.target.value = "";
    });
    $("btnClearEndFrame").addEventListener("click", () => setEndFrame(null));
    $("btnLoadEndFrameUrl").addEventListener("click", async () => {
      const url = $("endFrameUrlInput").value.trim();
      if (!url) { toast("Paste an End Frame image URL first"); return; }
      try {
        if (window.AndroidBridge && window.AndroidBridge.fetchUrlBytes) {
          const data = JSON.parse(window.AndroidBridge.fetchUrlBytes(url));
          if (!data.ok) throw new Error(data.error || "Fetch failed");
          setEndFrame("data:" + (data.mimeType || "image/jpeg") + ";base64," + data.base64, "End Frame URL");
        } else {
          const blob = await (await fetch(url)).blob();
          setEndFrame(await blobToDataUrl(blob), "End Frame URL");
        }
        toast("End Frame loaded!");
      } catch (e) { toast("End Frame URL failed: " + (e.message || e)); }
    });

    // Camera chips & Motion slider
    document.querySelectorAll("#cameraChips .pill").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll("#cameraChips .pill").forEach((p) => p.classList.remove("active"));
        b.classList.add("active");
        v3.camera = b.getAttribute("data-cam") || "Static Lock";
        v3.camClass = b.getAttribute("data-cls") || "cam-static";
        v3.camArrow = b.getAttribute("data-arrow") || v3.camera;
        updateAssembledPreview();
      });
    });
    const syncMotion = (val) => {
      v3.motion = Math.max(1, Math.min(10, parseInt(val, 10) || 5));
      $("motionSlider").value = v3.motion;
      $("motionInput").value = v3.motion;
      updateAssembledPreview();
    };
    $("motionSlider").addEventListener("input", (e) => syncMotion(e.target.value));
    $("motionInput").addEventListener("input", (e) => syncMotion(e.target.value));

    // Draft Preview & Use Draft as Start Frame
    $("btnDraftPreview").addEventListener("click", runDraftPreview);
    $("btnUseDraftStart").addEventListener("click", () => {
      if (!v3.draftDataUrl) return;
      cs.setAttachedRef({ dataUrl: v3.draftDataUrl, label: "2-Sec Draft Keyframe", characterId: null, anchor: "", lora: "", loraStrength: 0.85 });
      toast("Draft set as Start Frame!");
    });

    // Prompt Enhancer & Negative Presets
    $("btnEnhancePrompt").addEventListener("click", enhancePrompt);
    $("btnUndoPrompt").addEventListener("click", () => {
      if (!v3.undoPrompt) return;
      $("promptInput").value = v3.undoPrompt;
      v3.undoPrompt = "";
      $("btnUndoPrompt").classList.add("hidden");
      updateAssembledPreview();
    });
    $("negPresetSelect").addEventListener("change", (e) => {
      const k = e.target.value;
      if (k && NEG_PRESETS[k]) {
        $("negPromptInput").value = NEG_PRESETS[k];
        updateAssembledPreview();
        toast("Applied negative preset");
      }
      e.target.value = "";
    });

    // Live Assembled Prompt listeners
    ["promptInput", "negPromptInput", "widthInput", "heightInput", "durationInput"].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener("input", updateAssembledPreview);
    });

    // A/B Seed Grid selector + Start button intercept
    document.querySelectorAll("#abModePills .pill").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll("#abModePills .pill").forEach((p) => p.classList.remove("active"));
        b.classList.add("active");
        v3.abCount = parseInt(b.getAttribute("data-ab"), 10) || 1;
      });
    });
    $("btnStartGen").addEventListener("click", (ev) => {
      if (v3.abCount > 1) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        runAbGrid(v3.abCount);
      }
    }, true);

    // Storyboard modal
    $("btnOpenStoryboard").addEventListener("click", () => {
      renderStoryboard();
      $("storyboardModal").classList.add("open");
    });
    $("btnAddScene").addEventListener("click", () => {
      v3.scenes.push({ id: "sc_" + Date.now(), prompt: "", duration: 5, charId: "" });
      saveJson("cs_storyboard_scenes", v3.scenes);
      renderStoryboard();
    });
    $("btnRunStoryboard").addEventListener("click", runFullStoryboard);
    $("btnSaveSbMovie").addEventListener("click", () => {
      if (v3.stitchedMovie) cs.saveOutputToPhone(v3.stitchedMovie);
    });

    // Post-processing buttons
    $("btnPpUpscale").addEventListener("click", () => runPostProcess("upscale", { scale: 2 }));
    $("btnPpFaceFix").addEventListener("click", () => runPostProcess("face_fix", {}));
    $("btnPpSmooth60").addEventListener("click", () => runPostProcess("fps_smooth", { fps: 60 }));
    $("btnPpAddAudio").addEventListener("click", () => $("ppAudioInput").click());
    $("ppAudioInput").addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const b64 = await blobToDataUrl(f);
      const ext = (f.name.split(".").pop() || "mp3").toLowerCase();
      await runPostProcess("audio_mux", { audio_base64: b64, audio_ext: ext });
      e.target.value = "";
    });

    updateAssembledPreview();
    setTimeout(ensureWanAnimateOption, 120);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(bootV3, 60));
  } else {
    setTimeout(bootV3, 60);
  }
})();
