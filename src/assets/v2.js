/* Comfy Studio v2.0.0 — Cloud API, Auto-Chain, Updater, Photo URLs */
(function () {
  "use strict";

  function boot() {
    const cs = window.__cs;
    if (!cs) {
      console.error("Comfy Studio core not ready");
      return;
    }
    const { state, $, toast, copyText, loadJson, saveJson, cleanUrl } = cs;

    const FAL_T2V = "https://queue.fal.run/fal-ai/wan/v3/text-to-video";
    const FAL_I2V = "https://queue.fal.run/fal-ai/wan/v3/image-to-video";
    const DASH_URL = "https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis";

    const DEFAULT_CLOUD = [
      {
        id: "cloud_zencreator_api",
        name: "ZenCreator Public API",
        provider: "custom",
        type: "video",
        baseUrl: "https://api.zencreator.pro/v1/generations",
        i2vUrl: "https://api.zencreator.pro/v1/generations",
        modelId: "zencreator-video-v1",
        authScheme: "Bearer",
        template: '{\n  "model": "{{model}}",\n  "prompt": "{{prompt}}",\n  "negative_prompt": "{{negative_prompt}}",\n  "duration": {{duration}},\n  "width": {{width}},\n  "height": {{height}},\n  "audio": {{audio}},\n  "seed": {{seed}},\n  "image": "{{image}}"\n}',
        preset: true
      },
      {
        id: "cloud_wan3_fal",
        name: "Wan 3.0 Video (fal.ai)",
        provider: "fal",
        type: "video",
        baseUrl: FAL_T2V,
        i2vUrl: FAL_I2V,
        modelId: "fal-ai/wan/v3",
        authScheme: "Key",
        template: "",
        preset: true
      },
      {
        id: "cloud_wan3_dashscope",
        name: "Wan 3.0 Video (Alibaba Cloud Model Studio / DashScope)",
        provider: "dashscope",
        type: "video",
        baseUrl: DASH_URL,
        i2vUrl: DASH_URL,
        modelId: "wan3.0-video",
        authScheme: "Bearer",
        template: "",
        preset: true
      },
      {
        id: "cloud_wan3_openrouter",
        name: "Wan 3.0 Video (OpenRouter / Custom REST)",
        provider: "custom",
        type: "video",
        baseUrl: "https://openrouter.ai/api/v1",
        i2vUrl: "",
        modelId: "wan-3.0",
        authScheme: "Bearer",
        template: '{\n  "model": "{{model}}",\n  "prompt": "{{prompt}}",\n  "negative_prompt": "{{negative_prompt}}",\n  "duration": {{duration}},\n  "resolution": "{{resolution}}",\n  "width": {{width}},\n  "height": {{height}},\n  "audio": {{audio}},\n  "seed": {{seed}},\n  "image": "{{image}}"\n}',
        preset: true
      }
    ];

    let cloudModels = loadJson("cs_cloud_models", null);
    if (!Array.isArray(cloudModels) || !cloudModels.length) {
      cloudModels = DEFAULT_CLOUD.map((m) => Object.assign({}, m));
      saveJson("cs_cloud_models", cloudModels);
    } else {
      DEFAULT_CLOUD.forEach((p) => {
        if (!cloudModels.some((m) => m.id === p.id)) cloudModels.push(Object.assign({}, p));
      });
    }
    let cloudKeys = loadJson("cs_cloud_keys", {});
    let editingCloudId = null;
    let chainClips = [];
    let chainStop = false;
    let pendingUpdate = null;
    let updateBusy = false;

    function bridge() {
      return typeof window.AndroidBridge !== "undefined" ? window.AndroidBridge : null;
    }

    function nativeHttp(method, url, headers, body) {
      const b = bridge();
      if (b && b.httpRequest) {
        const raw = b.httpRequest(method, url, JSON.stringify(headers || {}), body == null ? "" : String(body));
        return JSON.parse(raw);
      }
      return fetch(url, {
        method: method,
        headers: headers || {},
        body: method === "GET" || method === "HEAD" ? undefined : body
      }).then(async (r) => ({
        ok: r.ok,
        status: r.status,
        contentType: r.headers.get("content-type") || "",
        body: await r.text()
      }));
    }

    async function http(method, url, headers, body) {
      const res = await nativeHttp(method, url, headers, body);
      return res;
    }

    function persistCloud() {
      saveJson("cs_cloud_models", cloudModels);
      saveJson("cs_cloud_keys", cloudKeys);
    }

    function cloudById(id) {
      return cloudModels.find((m) => m.id === id) || null;
    }

    function isCloudId(id) {
      return !!cloudById(id);
    }

    function refreshModelDropdown() {
      const sel = $("modelSelect");
      const prev = sel.value;
      const local = cs.getAllModels();
      const opts = [];
      local.forEach((m) => {
        const tag = m.type === "video" ? "🎬 " : "🖼️ ";
        const customTag = m.builtin ? "" : " [Custom]";
        opts.push('<option value="' + csEscape(m.id) + '">' + escapeHtml(tag + m.name + customTag) + "</option>");
      });
      cloudModels.forEach((m) => {
        opts.push('<option value="' + csEscape(m.id) + '">☁ ' + escapeHtml(m.name) + " [Cloud API]</option>");
      });
      sel.innerHTML = opts.join("");
      if (prev && (local.some((m) => m.id === prev) || isCloudId(prev))) sel.value = prev;
      updateCloudUi();
      updateChainPlan();
      renderCloudLists();
    }

    function escapeHtml(s) {
      return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }
    function csEscape(s) {
      return escapeHtml(s).replace(/'/g, "&#39;");
    }

    function selectedCloud() {
      return cloudById($("modelSelect").value);
    }

    function updateCloudUi() {
      const cloud = selectedCloud();
      $("cloudVideoOpts").classList.toggle("hidden", !cloud);
      if (cloud) {
        $("videoVarsSection").classList.remove("hidden");
        $("fluxQuantRow").classList.add("hidden");
      }
    }

    function targetDuration() {
      let secs = parseFloat($("durationInput").value);
      if (isNaN(secs)) secs = 3;
      return Math.max(2, Math.min(180, secs));
    }

    function chunkLength() {
      let c = parseFloat($("chunkLengthInput").value);
      if (isNaN(c)) c = 5;
      return Math.max(2, Math.min(15, c));
    }

    function wanFramesForSeconds(secs, fps) {
      const raw = Math.round(secs * fps);
      const k = Math.max(1, Math.round(raw / 4));
      return 4 * k + 1;
    }

    function updateChainPlan() {
      const cloud = selectedCloud();
      const model = cloud ? null : cs.getSelectedModel();
      const isVideo = cloud ? cloud.type === "video" : model && model.type === "video";
      const secs = targetDuration();
      const chunk = chunkLength();
      const fps = parseInt($("fpsSelect").value, 10) || 24;
      if (!isVideo) {
        $("chainPlanLabel").textContent = "Image model";
        return;
      }
      if (cloud) {
        const d = Math.max(2, Math.min(30, secs));
        $("frameCountLabel").textContent = d + "s cloud clip";
        $("chainPlanLabel").textContent = "Cloud API · " + d + "s (2–30s)";
        return;
      }
      if (secs > chunk) {
        const segments = Math.ceil(secs / chunk);
        const frames = wanFramesForSeconds(chunk, fps);
        $("frameCountLabel").textContent = frames + " frames/clip · " + segments + " segments";
        $("chainPlanLabel").textContent = "Auto-Chain " + segments + " × " + chunk + "s";
      } else {
        const frames = wanFramesForSeconds(secs, fps);
        $("frameCountLabel").textContent = frames + " frames (4k+1)";
        $("chainPlanLabel").textContent = "Single clip";
      }
    }

    function renderCloudLists() {
      const html = cloudModels.map((m) => {
        const hasKey = !!(cloudKeys[m.id] && String(cloudKeys[m.id]).length);
        return (
          '<div class="char-card" style="flex-direction:column;gap:6px;">' +
          '<div class="row"><strong class="grow">' + escapeHtml(m.name) + '</strong><span class="badge">' + (hasKey ? "Key saved" : "No key") + "</span></div>" +
          '<div class="muted" style="font-size:11px;">' + escapeHtml(m.provider + " · " + (m.modelId || "")) + "</div>" +
          '<div class="row">' +
          '<button class="btn-sm btn-primary" data-cloud-edit="' + csEscape(m.id) + '">Edit</button>' +
          '<button class="btn-sm btn-danger" data-cloud-del="' + csEscape(m.id) + '">Delete</button>' +
          "</div></div>"
        );
      }).join("");
      $("cloudModelsList").innerHTML = html || '<div class="muted">No cloud models.</div>';
      $("cloudModelsSummary").textContent = cloudModels.length + " cloud model(s). Tap Manage to add keys or custom endpoints.";
      $("cloudModelsList").querySelectorAll("[data-cloud-edit]").forEach((b) => {
        b.addEventListener("click", () => fillCloudForm(b.getAttribute("data-cloud-edit")));
      });
      $("cloudModelsList").querySelectorAll("[data-cloud-del]").forEach((b) => {
        b.addEventListener("click", () => {
          const id = b.getAttribute("data-cloud-del");
          cloudModels = cloudModels.filter((m) => m.id !== id);
          delete cloudKeys[id];
          persistCloud();
          refreshModelDropdown();
          toast("Cloud model deleted");
        });
      });
    }

    function fillCloudForm(id) {
      const m = cloudById(id);
      if (!m) return;
      editingCloudId = id;
      $("cloudEditTitle").textContent = "Edit: " + m.name;
      $("cloudName").value = m.name || "";
      $("cloudProvider").value = m.provider || "custom";
      $("cloudType").value = m.type || "video";
      $("cloudBaseUrl").value = m.baseUrl || "";
      $("cloudI2vUrl").value = m.i2vUrl || "";
      $("cloudModelId").value = m.modelId || "";
      $("cloudAuthScheme").value = m.authScheme || "Bearer";
      $("cloudApiKey").value = cloudKeys[id] || "";
      $("cloudTemplate").value = m.template || "";
    }

    function clearCloudForm() {
      editingCloudId = null;
      $("cloudEditTitle").textContent = "Add / Edit Cloud Model";
      $("cloudName").value = "";
      $("cloudProvider").value = "custom";
      $("cloudType").value = "video";
      $("cloudBaseUrl").value = "";
      $("cloudI2vUrl").value = "";
      $("cloudModelId").value = "";
      $("cloudAuthScheme").value = "Bearer";
      $("cloudApiKey").value = "";
      $("cloudTemplate").value = DEFAULT_CLOUD[2].template;
    }

    function saveCloudModel() {
      const name = $("cloudName").value.trim();
      const baseUrl = $("cloudBaseUrl").value.trim();
      if (!name || !baseUrl) {
        toast("Name and Base URL are required");
        return;
      }
      const id = editingCloudId || "cloud_" + Date.now();
      const obj = {
        id,
        name,
        provider: $("cloudProvider").value,
        type: $("cloudType").value,
        baseUrl,
        i2vUrl: $("cloudI2vUrl").value.trim(),
        modelId: $("cloudModelId").value.trim(),
        authScheme: $("cloudAuthScheme").value,
        template: $("cloudTemplate").value,
        preset: false
      };
      const idx = cloudModels.findIndex((m) => m.id === id);
      if (idx >= 0) {
        obj.preset = !!cloudModels[idx].preset;
        cloudModels[idx] = obj;
      } else {
        cloudModels.push(obj);
      }
      const key = $("cloudApiKey").value.trim();
      if (key) cloudKeys[id] = key;
      persistCloud();
      refreshModelDropdown();
      $("modelSelect").value = id;
      updateCloudUi();
      toast("Saved cloud model: " + name);
    }

    function openCloudModal() {
      renderCloudLists();
      $("cloudModelsModal").classList.add("open");
    }

    async function loadImageUrlToDataUrl(url) {
      const b = bridge();
      if (b && b.fetchUrlBytes) {
        const metaRaw = b.fetchUrlMeta ? b.fetchUrlMeta(url) : null;
        if (metaRaw) {
          const meta = JSON.parse(metaRaw);
          if (meta.ok && meta.base64 && (meta.type === "image" || (meta.mimeType && String(meta.mimeType).startsWith("image/")))) {
            return "data:" + (meta.mimeType || "image/jpeg") + ";base64," + meta.base64;
          }
          if (meta.ok && meta.base64 && meta.type === "webpage") {
            return "data:" + (meta.mimeType || "image/jpeg") + ";base64," + meta.base64;
          }
        }
        const raw = b.fetchUrlBytes(url);
        const data = JSON.parse(raw);
        if (!data.ok) throw new Error(data.error || "Could not fetch image");
        const mime = data.mimeType && String(data.mimeType).startsWith("image/") ? data.mimeType : "image/jpeg";
        if (data.mimeType && String(data.mimeType).startsWith("text/")) {
          throw new Error("That URL did not return an image");
        }
        return "data:" + mime + ";base64," + data.base64;
      }
      const resp = await fetch(url);
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const blob = await resp.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }

    async function loadRefImageUrl() {
      const url = $("refImageUrlInput").value.trim();
      if (!url) {
        toast("Paste an image URL first");
        return;
      }
      try {
        toast("Loading image URL...");
        const dataUrl = await loadImageUrlToDataUrl(url);
        cs.setAttachedRef({
          dataUrl,
          label: "Image URL",
          characterId: null,
          anchor: "",
          lora: "",
          loraStrength: 0.85
        });
        toast("Reference image loaded from URL");
      } catch (e) {
        toast("Image URL failed: " + (e.message || e));
      }
    }

    async function addCharPhotoUrl() {
      const url = $("charPhotoUrlInput").value.trim();
      if (!url) {
        toast("Paste a photo URL first");
        return;
      }
      try {
        const dataUrl = await loadImageUrlToDataUrl(url);
        // draft photos live in core closure; append via preview click path by storing on the preview container dataset is not accessible.
        // Use a custom event hook if present; otherwise push into the visible preview and a side array consumed on save.
        window.__v2CharUrlPhotos = window.__v2CharUrlPhotos || [];
        window.__v2CharUrlPhotos.push(dataUrl);
        const img = document.createElement("img");
        img.src = dataUrl;
        img.style.cssText = "width:48px;height:48px;object-fit:cover;border-radius:8px;border:1px solid #28314f;";
        img.title = "URL photo";
        $("charPhotoPreview").appendChild(img);
        $("charPhotosCount").textContent = $("charPhotoPreview").querySelectorAll("img").length + " selected";
        $("charPhotoUrlInput").value = "";
        toast("Photo added from URL");
      } catch (e) {
        toast("Photo URL failed: " + (e.message || e));
      }
    }

    function authHeaders(model) {
      const key = cloudKeys[model.id] || "";
      const scheme = model.authScheme === "Key" ? "Key" : "Bearer";
      const headers = { "Content-Type": "application/json", Accept: "application/json" };
      if (key) headers.Authorization = scheme + " " + key;
      if (model.provider === "dashscope") headers["X-DashScope-Async"] = "enable";
      return headers;
    }

    function fillTemplate(tpl, vars) {
      let out = tpl || "";
      Object.keys(vars).forEach((k) => {
        out = out.split("{{" + k + "}}").join(String(vars[k]));
      });
      return out;
    }

    function findMediaUrl(obj) {
      if (!obj) return null;
      if (typeof obj === "string" && /^https?:\/\//i.test(obj) && /\.(mp4|webm|mov|png|jpe?g|webp)(\?|$)/i.test(obj)) return obj;
      if (typeof obj !== "object") return null;
      const keys = ["video_url", "url", "image_url", "output_url"];
      for (const k of keys) {
        if (typeof obj[k] === "string" && /^https?:\/\//i.test(obj[k])) {
          if (k !== "url" || /\.(mp4|webm|mov|png|jpe?g|webp)(\?|$)/i.test(obj[k]) || /video|image|fal|aliyuncs|dashscope/i.test(obj[k])) {
            if (k === "url" && /status|response|cancel/i.test(obj[k]) && !/\.(mp4|webm|png|jpe?g|webp)/i.test(obj[k])) continue;
            return obj[k];
          }
        }
      }
      if (obj.video && typeof obj.video === "object" && obj.video.url) return obj.video.url;
      if (Array.isArray(obj.videos) && obj.videos[0]) return obj.videos[0].url || obj.videos[0];
      if (Array.isArray(obj.images) && obj.images[0]) return obj.images[0].url || obj.images[0];
      if (obj.output) {
        const nested = findMediaUrl(obj.output);
        if (nested) return nested;
      }
      if (obj.data) {
        const nested = findMediaUrl(obj.data);
        if (nested) return nested;
      }
      for (const k of Object.keys(obj)) {
        const v = obj[k];
        if (typeof v === "string" && /^https?:\/\//i.test(v) && /\.(mp4|webm|mov|png|jpe?g|webp)(\?|$)/i.test(v)) return v;
        if (v && typeof v === "object") {
          const nested = findMediaUrl(v);
          if (nested) return nested;
        }
      }
      return null;
    }

    function parseJsonSafe(text) {
      try { return JSON.parse(text); } catch (e) { return null; }
    }

    async function pollFal(submitJson, headers) {
      const statusUrl = submitJson.status_url;
      const responseUrl = submitJson.response_url;
      if (!statusUrl) {
        const direct = findMediaUrl(submitJson);
        if (direct) return direct;
        throw new Error("fal.ai did not return a status URL");
      }
      for (let i = 0; i < 180; i++) {
        if (chainStop || state.abortPoll) throw new Error("Stopped");
        await new Promise((r) => setTimeout(r, 2500));
        const st = await http("GET", statusUrl, headers, "");
        const sj = parseJsonSafe(st.body) || {};
        const status = String(sj.status || "").toUpperCase();
        cs.setProgress("Cloud job: " + (status || "polling") + " (" + ((i + 1) * 2.5).toFixed(0) + "s)", Math.min(90, 30 + i));
        if (status === "COMPLETED" || status === "OK") {
          const rr = await http("GET", responseUrl || statusUrl, headers, "");
          const rj = parseJsonSafe(rr.body) || {};
          const media = findMediaUrl(rj);
          if (!media) throw new Error("fal.ai finished but no video URL was returned");
          return media;
        }
        if (status === "FAILED" || status === "ERROR") {
          throw new Error("fal.ai job failed: " + (sj.error || st.body || "").toString().slice(0, 180));
        }
      }
      throw new Error("Timed out waiting for fal.ai");
    }

    async function pollDashscope(submitJson, headers) {
      const taskId = submitJson.output && submitJson.output.task_id;
      const direct = findMediaUrl(submitJson);
      if (!taskId) {
        if (direct) return direct;
        throw new Error("DashScope did not return a task id: " + JSON.stringify(submitJson).slice(0, 180));
      }
      const taskUrl = "https://dashscope.aliyuncs.com/api/v1/tasks/" + encodeURIComponent(taskId);
      const pollHeaders = Object.assign({}, headers);
      delete pollHeaders["X-DashScope-Async"];
      for (let i = 0; i < 180; i++) {
        if (chainStop || state.abortPoll) throw new Error("Stopped");
        await new Promise((r) => setTimeout(r, 3000));
        const st = await http("GET", taskUrl, pollHeaders, "");
        const sj = parseJsonSafe(st.body) || {};
        const status = String((sj.output && sj.output.task_status) || "").toUpperCase();
        cs.setProgress("DashScope: " + (status || "polling"), Math.min(90, 30 + i));
        if (status === "SUCCEEDED") {
          const media = findMediaUrl(sj);
          if (!media) throw new Error("DashScope succeeded but no video URL was returned");
          return media;
        }
        if (status === "FAILED" || status === "CANCELED" || status === "UNKNOWN") {
          throw new Error("DashScope task " + status + ": " + ((sj.output && sj.output.message) || "").slice(0, 160));
        }
      }
      throw new Error("Timed out waiting for DashScope");
    }

    async function pollGeneric(submitJson, headers, baseUrl) {
      const direct = findMediaUrl(submitJson);
      if (direct) return direct;
      const id = submitJson.id || submitJson.task_id || (submitJson.data && submitJson.data.id);
      const statusUrl = submitJson.status_url || submitJson.polling_url;
      if (!id && !statusUrl) {
        throw new Error("Cloud API response had no media URL or job id: " + JSON.stringify(submitJson).slice(0, 200));
      }
      for (let i = 0; i < 120; i++) {
        if (chainStop || state.abortPoll) throw new Error("Stopped");
        await new Promise((r) => setTimeout(r, 3000));
        const url = statusUrl || (baseUrl.replace(/\/+$/, "") + "/" + encodeURIComponent(id));
        const st = await http("GET", url, headers, "");
        const sj = parseJsonSafe(st.body) || {};
        const media = findMediaUrl(sj);
        const status = String(sj.status || sj.state || "").toLowerCase();
        cs.setProgress("Cloud job: " + (status || "polling"), Math.min(90, 30 + i));
        if (media && (!status || /succeed|success|complete|done|finished/.test(status))) return media;
        if (/fail|error|cancel/.test(status)) throw new Error("Cloud job failed");
      }
      throw new Error("Timed out waiting for cloud job");
    }

    async function runCloudGeneration() {
      const model = selectedCloud();
      const prompt = $("promptInput").value.trim();
      if (!prompt) {
        toast("Enter a prompt first");
        return;
      }
      const key = cloudKeys[model.id] || "";
      if (!key) {
        toast("Add an API key for " + model.name + " in Cloud API Models");
        openCloudModal();
        fillCloudForm(model.id);
        return;
      }
      state.isGenerating = true;
      state.abortPoll = false;
      chainStop = false;
      $("btnStartGen").disabled = true;
      $("btnStopGen").classList.remove("hidden");
      try {
        let combined = prompt;
        if (state.attachedRef && state.attachedRef.anchor) combined = state.attachedRef.anchor + ", " + combined;
        const styled = cs.applyLearnedStyle(combined, $("negPromptInput").value.trim());
        const duration = Math.max(2, Math.min(30, targetDuration()));
        const resolution = state.activeQuality || "720p";
        const width = parseInt($("widthInput").value, 10) || 1280;
        const height = parseInt($("heightInput").value, 10) || 720;
        const audio = $("cloudAudioToggle").checked;
        let seed = parseInt($("seedInput").value, 10);
        if (isNaN(seed) || seed < 0) seed = Math.floor(Math.random() * 4294967295);
        const image = state.attachedRef && state.attachedRef.dataUrl ? state.attachedRef.dataUrl : "";
        const useI2v = !!image;
        const endpoint = useI2v && model.i2vUrl ? model.i2vUrl : model.baseUrl;
        const headers = authHeaders(model);
        let bodyObj;

        if (model.provider === "fal") {
          bodyObj = {
            prompt: styled.prompt,
            negative_prompt: styled.negPrompt,
            resolution: resolution,
            duration: duration,
            enable_audio: audio,
            audio: audio,
            seed: seed
          };
          if (useI2v) bodyObj.image_url = image;
        } else if (model.provider === "dashscope") {
          bodyObj = {
            model: model.modelId || "wan3.0-video",
            input: {
              prompt: styled.prompt,
              negative_prompt: styled.negPrompt
            },
            parameters: {
              resolution: resolution.toUpperCase(),
              duration: duration,
              audio: audio,
              seed: seed
            }
          };
          if (useI2v) bodyObj.input.img_url = image;
        } else {
          const tpl = model.template || DEFAULT_CLOUD[2].template;
          const filled = fillTemplate(tpl, {
            prompt: styled.prompt.replace(/\\/g, "\\\\").replace(/"/g, '\\"'),
            negative_prompt: (styled.negPrompt || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"'),
            duration: duration,
            resolution: resolution,
            width: width,
            height: height,
            audio: audio ? "true" : "false",
            image: image.replace(/"/g, ""),
            seed: seed,
            model: model.modelId || ""
          });
          bodyObj = JSON.parse(filled);
        }

        cs.setProgress("Calling " + model.name + "...", 15);
        const submitted = await http("POST", endpoint, headers, JSON.stringify(bodyObj));
        const sj = parseJsonSafe(submitted.body);
        if (!submitted.ok && !(sj && (sj.request_id || (sj.output && sj.output.task_id)))) {
          throw new Error("Cloud API HTTP " + submitted.status + ": " + String(submitted.body || submitted.error || "").slice(0, 220));
        }
        if (!sj) throw new Error("Cloud API returned non-JSON: " + String(submitted.body || "").slice(0, 180));

        let mediaUrl;
        if (model.provider === "fal") mediaUrl = await pollFal(sj, headers);
        else if (model.provider === "dashscope") mediaUrl = await pollDashscope(sj, headers);
        else mediaUrl = await pollGeneric(sj, headers, model.baseUrl);

        const lower = mediaUrl.toLowerCase();
        const isVideo = model.type === "video" || /\.(mp4|webm|mov)(\?|$)/.test(lower);
        const filename = "ComfyStudio_Cloud_" + Date.now() + (isVideo ? (lower.includes(".webm") ? ".webm" : ".mp4") : ".png");
        const mimeType = filename.endsWith(".webm") ? "video/webm" : isVideo ? "video/mp4" : "image/png";
        state.lastOutput = {
          url: mediaUrl,
          filename,
          mimeType,
          isVideo,
          prompt,
          negPrompt: $("negPromptInput").value.trim(),
          settings: { width, height, steps: 0, cfg: 0, seed, aspect: state.activeAspect, modelName: model.name }
        };
        cs.renderOutput(state.lastOutput);
        if (state.autoSave) {
          cs.setProgress("Auto-saving cloud output to phone...", 96);
          await cs.saveOutputToPhone(state.lastOutput);
        }
        cs.setProgress("Done! " + model.name, 100);
      } catch (e) {
        cs.setProgress("Error: " + (e.message || e), 0);
        toast("Error: " + (e.message || e));
      } finally {
        state.isGenerating = false;
        $("btnStartGen").disabled = false;
        $("btnStopGen").classList.add("hidden");
      }
    }

    async function fetchBlobUrl(url) {
      const b = bridge();
      if (b && b.fetchUrlBase64Large) {
        const raw = b.fetchUrlBase64Large(url);
        const data = JSON.parse(raw);
        if (!data.ok) throw new Error(data.error || "Could not download clip");
        const bin = atob(data.base64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return URL.createObjectURL(new Blob([arr]));
      }
      const resp = await fetch(url);
      const blob = await resp.blob();
      return URL.createObjectURL(blob);
    }

    async function extractLastFrame(videoUrl) {
      const blobUrl = await fetchBlobUrl(videoUrl);
      try {
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.preload = "auto";
        video.src = blobUrl;
        await new Promise((resolve, reject) => {
          video.onloadedmetadata = () => resolve();
          video.onerror = () => reject(new Error("Could not read segment video"));
        });
        const t = Math.max(0, (video.duration || 0) - 0.05);
        await new Promise((resolve, reject) => {
          video.onseeked = () => resolve();
          video.onerror = () => reject(new Error("Could not seek to last frame"));
          video.currentTime = t;
        });
        const c = document.createElement("canvas");
        c.width = video.videoWidth || 832;
        c.height = video.videoHeight || 480;
        c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
        return c.toDataURL("image/jpeg", 0.92);
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    }

    async function runComfySegment(opts) {
      const baseUrl = cleanUrl($("serverUrlInput").value || state.serverUrl);
      if (!baseUrl) throw new Error("Not connected to Colab GPU yet — tap 🚀 Launch Colab GPU");
      const model = cs.getSelectedModel();
      let uploadedRefName = null;
      if (opts.refDataUrl) {
        uploadedRefName = await cs.uploadRefImageToComfy(baseUrl, opts.refDataUrl);
      }
      const workflow = cs.buildWorkflow({
        model,
        prompt: opts.prompt,
        negPrompt: opts.negPrompt,
        width: opts.width,
        height: opts.height,
        frames: opts.frames,
        fps: opts.fps,
        videoNode: $("videoNodeSelect").value,
        steps: opts.steps,
        cfg: opts.cfg,
        denoise: opts.denoise,
        sampler: $("samplerSelect").value,
        scheduler: $("schedulerSelect").value,
        seed: opts.seed,
        batch: 1,
        uploadedRefName,
        loraName: state.attachedRef ? state.attachedRef.lora : "",
        loraStrength: state.attachedRef ? state.attachedRef.loraStrength : 0.85,
        fluxFile: $("fluxFileSelect").value
      });
      const submitRes = await fetch(baseUrl + "/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: workflow, client_id: "cs_" + Math.random().toString(36).slice(2, 10) })
      });
      if (!submitRes.ok) throw new Error("ComfyUI rejected workflow: " + (await submitRes.text()).slice(0, 200));
      const submitJson = await submitRes.json();
      const promptId = submitJson.prompt_id;
      if (!promptId) throw new Error("No prompt_id returned");

      let outputItem = null;
      let polls = 0;
      while (!chainStop && !state.abortPoll && polls < 450) {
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
        cs.setProgress(opts.progressLabel + " (" + polls * 2 + "s)", opts.progressPct);
      }
      if (chainStop || state.abortPoll) return null;
      if (!outputItem) throw new Error("Timed out waiting for segment output");
      const viewUrl =
        baseUrl +
        "/view?filename=" + encodeURIComponent(outputItem.filename) +
        "&subfolder=" + encodeURIComponent(outputItem.subfolder || "") +
        "&type=" + encodeURIComponent(outputItem.type || "output");
      const lowerName = (outputItem.filename || "").toLowerCase();
      const isVideo = lowerName.endsWith(".mp4") || lowerName.endsWith(".webm") || lowerName.endsWith(".mov") || lowerName.endsWith(".webp");
      const mimeType = lowerName.endsWith(".mp4") ? "video/mp4" : lowerName.endsWith(".webm") ? "video/webm" : lowerName.endsWith(".webp") ? "image/webp" : "image/png";
      return { url: viewUrl, filename: outputItem.filename, mimeType, isVideo };
    }

    function renderChainGallery() {
      const card = $("chainGalleryCard");
      if (!chainClips.length) {
        card.classList.add("hidden");
        return;
      }
      card.classList.remove("hidden");
      $("chainGalleryMeta").textContent = chainClips.length + " clip(s)";
      $("chainGallery").innerHTML = chainClips.map((c, i) => {
        const media = c.isVideo
          ? '<video class="output-media" controls playsinline src="' + csEscape(c.url) + '"></video>'
          : '<img class="output-media" src="' + csEscape(c.url) + '" alt="clip" />';
        return '<div class="mb-8"><div class="muted">Segment ' + (i + 1) + " · " + escapeHtml(c.filename) + "</div>" + media +
          '<button class="btn-sm btn-emerald" data-save-clip="' + i + '">💾 Save to Phone</button></div>';
      }).join("");
      $("chainGallery").querySelectorAll("[data-save-clip]").forEach((b) => {
        b.addEventListener("click", () => cs.saveOutputToPhone(chainClips[parseInt(b.getAttribute("data-save-clip"), 10)]));
      });
    }

    async function runChain() {
      const baseUrl = cleanUrl($("serverUrlInput").value || state.serverUrl);
      if (!baseUrl) {
        toast("Not connected to Colab GPU yet — tap 🚀 Launch Colab GPU");
        return;
      }
      const rawPrompt = $("promptInput").value.trim();
      if (!rawPrompt) {
        toast("Enter a prompt first");
        return;
      }
      const secs = targetDuration();
      const chunk = chunkLength();
      const segments = Math.ceil(secs / chunk);
      const fps = parseInt($("fpsSelect").value, 10) || 24;
      const width = cs.snap16(parseInt($("widthInput").value, 10) || 832);
      const height = cs.snap16(parseInt($("heightInput").value, 10) || 480);
      const steps = parseInt($("stepsInput").value, 10) || 20;
      const cfg = parseFloat($("cfgInput").value) || 5.0;
      const denoise = parseFloat($("denoiseInput").value) || 1.0;
      let seed = parseInt($("seedInput").value, 10);
      if (isNaN(seed) || seed < 0) seed = Math.floor(Math.random() * 4294967295);

      let combined = rawPrompt;
      if (state.attachedRef && state.attachedRef.anchor) combined = state.attachedRef.anchor + ", " + combined;
      const styled = cs.applyLearnedStyle(combined, $("negPromptInput").value.trim());

      chainClips = [];
      chainStop = false;
      state.abortPoll = false;
      state.isGenerating = true;
      $("btnStartGen").disabled = true;
      $("btnStopChain").classList.remove("hidden");
      $("btnStopGen").classList.remove("hidden");
      renderChainGallery();

      let nextRef = state.attachedRef && state.attachedRef.dataUrl ? state.attachedRef.dataUrl : null;
      try {
        for (let i = 0; i < segments; i++) {
          if (chainStop || state.abortPoll) break;
          const remaining = secs - i * chunk;
          const segSecs = Math.min(chunk, remaining);
          const frames = wanFramesForSeconds(segSecs, fps);
          cs.setProgress("Chaining Segment " + (i + 1) + " / " + segments + "...", Math.round((i / segments) * 90) + 5);
          const clip = await runComfySegment({
            prompt: styled.prompt,
            negPrompt: styled.negPrompt,
            width, height, frames, fps, steps, cfg,
            denoise: 1.0,
            seed: seed + i,
            refDataUrl: nextRef,
            progressLabel: "Chaining Segment " + (i + 1) + " / " + segments,
            progressPct: Math.round(((i + 0.5) / segments) * 90)
          });
          if (!clip) break;
          chainClips.push(clip);
          renderChainGallery();
          state.lastOutput = Object.assign({}, clip, {
            prompt: rawPrompt,
            negPrompt: $("negPromptInput").value.trim(),
            settings: { width, height, steps, cfg, seed, aspect: state.activeAspect, modelName: cs.getSelectedModel().name }
          });
          cs.renderOutput(state.lastOutput);
          if (state.autoSave) await cs.saveOutputToPhone(clip);
          if (i < segments - 1 && !chainStop) {
            cs.setProgress("Extracting last frame of segment " + (i + 1) + "...", Math.round(((i + 1) / segments) * 90));
            nextRef = await extractLastFrame(clip.url);
          }
        }
        if (chainStop || state.abortPoll) {
          cs.setProgress("Chain stopped after " + chainClips.length + " / " + segments + " segments.", 0);
        } else {
          cs.setProgress("Chain complete: " + chainClips.length + " segments.", 100);
          toast("Auto-chain finished: " + chainClips.length + " clips");
        }
      } catch (e) {
        cs.setProgress("Chain error: " + (e.message || e), 0);
        toast("Chain error: " + (e.message || e));
      } finally {
        state.isGenerating = false;
        $("btnStartGen").disabled = false;
        $("btnStopChain").classList.add("hidden");
        $("btnStopGen").classList.add("hidden");
      }
    }

    function shouldChain() {
      if (selectedCloud()) return false;
      const model = cs.getSelectedModel();
      if (!model || model.type !== "video") return false;
      return targetDuration() > chunkLength();
    }

    function onStartClick(ev) {
      if (selectedCloud()) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        runCloudGeneration();
        return;
      }
      if (shouldChain()) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        runChain();
      }
    }

    function stopChain() {
      chainStop = true;
      state.abortPoll = true;
      const baseUrl = cleanUrl(state.serverUrl);
      if (baseUrl) fetch(baseUrl + "/interrupt", { method: "POST" }).catch(() => {});
      toast("Stopping chain...");
    }

    function stitchCommand() {
      if (!chainClips.length) return "";
      const lines = chainClips.map((c, i) => "file 'segment_" + String(i + 1).padStart(2, "0") + "_" + c.filename + "'");
      return "# Save each downloaded clip using the names below, then run:\n" +
        lines.join("\n") +
        "\n\nffmpeg -f concat -safe 0 -i clips.txt -c copy ComfyStudio_stitched.mp4\n" +
        "# Put the file lines above into clips.txt first.";
    }

    // ---------- Updates ----------
    function compareVersions(a, b) {
      const pa = String(a || "0").replace(/^v/i, "").split(/[^\d]+/).filter(Boolean).map((n) => parseInt(n, 10) || 0);
      const pb = String(b || "0").replace(/^v/i, "").split(/[^\d]+/).filter(Boolean).map((n) => parseInt(n, 10) || 0);
      const n = Math.max(pa.length, pb.length);
      for (let i = 0; i < n; i++) {
        const x = pa[i] || 0;
        const y = pb[i] || 0;
        if (x > y) return 1;
        if (x < y) return -1;
      }
      return 0;
    }

    function currentVersion() {
      const b = bridge();
      if (b && b.getAppVersionInfo) {
        try { return JSON.parse(b.getAppVersionInfo()); } catch (e) {}
      }
      return { versionCode: 17, versionName: "4.3.4", packageName: "com.mgrxyal.comfystudio" };
    }

    function showVersion() {
      const v = currentVersion();
      $("appVersionLabel").textContent = "v" + v.versionName + " (build " + v.versionCode + ")";
    }

    window.onUpdateProgress = function (pct, status) {
      if (pct >= 0) $("updateProgressBar").style.width = Math.min(100, pct) + "%";
      $("updateStatus").textContent = status || "";
      if (pct >= 100) updateBusy = false;
      if (pct < 0) updateBusy = false;
    };

    async function checkForUpdate(manual) {
      const feed = $("updateFeedInput").value.trim();
      if (!feed) {
        if (manual) toast("Enter an update feed URL first");
        return;
      }
      localStorage.setItem("cs_update_feed", feed);
      $("updateStatus").textContent = "Checking for updates...";
      try {
        const res = await http("GET", feed, { Accept: "application/json" }, "");
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = parseJsonSafe(res.body);
        if (!data) throw new Error("Update feed was not JSON");
        const cur = currentVersion();
        let found = null;
        if (Array.isArray(data.assets) || data.tag_name) {
          const assets = data.assets || [];
          const apk = assets.find((a) => /\.apk$/i.test(a.name || "") || /package-archive/i.test(a.content_type || ""));
          const tag = data.tag_name || data.name || "";
          found = {
            versionName: String(tag).replace(/^v/i, ""),
            versionCode: null,
            apkUrl: apk ? (apk.browser_download_url || apk.url) : "",
            notes: data.body || ""
          };
          const newer = compareVersions(found.versionName, cur.versionName) > 0;
          if (!newer) found = Object.assign(found, { upToDate: true });
        } else {
          found = {
            versionCode: data.versionCode,
            versionName: data.versionName || "",
            apkUrl: data.apkUrl || data.url || "",
            notes: data.notes || ""
          };
          const newerCode = found.versionCode != null && Number(found.versionCode) > Number(cur.versionCode);
          const newerName = found.versionName && compareVersions(found.versionName, cur.versionName) > 0;
          if (!newerCode && !newerName) found.upToDate = true;
        }
        if (!found.apkUrl && !found.upToDate) throw new Error("No .apk asset found in the update feed");
        if (found.upToDate) {
          pendingUpdate = null;
          $("btnInstallUpdate").disabled = true;
          $("updateBadge").classList.add("hidden");
          $("updateStatus").textContent = "You are on the latest version (v" + cur.versionName + ").";
          if (manual) toast("Already up to date");
          return;
        }
        pendingUpdate = found;
        $("btnInstallUpdate").disabled = false;
        $("updateBadge").classList.remove("hidden");
        $("updateBadge").textContent = "Update " + (found.versionName || "");
        $("updateStatus").textContent = "Update available: v" + (found.versionName || found.versionCode);
        if (found.notes) {
          $("updateNotes").classList.remove("hidden");
          $("updateNotes").textContent = found.notes;
        }
        toast("Update available: v" + (found.versionName || found.versionCode));
      } catch (e) {
        $("updateStatus").textContent = "Update check failed: " + (e.message || e);
        if (manual) toast("Update check failed");
      }
    }

    function installUpdate() {
      if (!pendingUpdate || !pendingUpdate.apkUrl) {
        toast("Check for an update first");
        return;
      }
      const b = bridge();
      if (!b || !b.downloadAndInstallApk) {
        toast("Updater is only available inside the Android app");
        return;
      }
      if (b.canInstallPackages && !b.canInstallPackages()) {
        toast("Allow installs from Comfy Studio, then tap Install Update again");
        if (b.openInstallPermissionSettings) b.openInstallPermissionSettings();
        return;
      }
      updateBusy = true;
      $("updateStatus").textContent = "Downloading update...";
      b.downloadAndInstallApk(pendingUpdate.apkUrl);
    }

    // Merge URL photos into character save by wrapping the save button.
    function hookCharacterSave() {
      const btn = $("btnSaveChar");
      btn.addEventListener("click", async () => {
        const extras = window.__v2CharUrlPhotos || [];
        if (!extras.length) return;
        // Core save runs on the same click and clears the form afterwards.
        // Persist extras shortly after core save by attaching them to the newest matching character.
        const name = $("charNameInput").value.trim();
        setTimeout(async () => {
          try {
            const chars = await cs.idbGetAllChars();
            const match = chars.filter((c) => c.name === name).sort((a, b) => String(b.id).localeCompare(String(a.id)))[0];
            if (!match) return;
            match.photos = (match.photos || []).concat(extras);
            const db = await new Promise((resolve, reject) => {
              const req = indexedDB.open("ComfyStudioDB", 1);
              req.onsuccess = () => resolve(req.result);
              req.onerror = () => reject(req.error);
            });
            await new Promise((resolve, reject) => {
              const tx = db.transaction("characters", "readwrite");
              tx.objectStore("characters").put(match);
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error);
            });
            window.__v2CharUrlPhotos = [];
          } catch (e) {
            console.error(e);
          }
        }, 250);
      }, true);
    }

    function hookBackup() {
      $("btnExportBackup").addEventListener("click", async () => {
        // Core export already saved a backup without cloud data. Save a v2 companion that includes cloud models.
        setTimeout(async () => {
          const includeKeys = $("backupIncludeKeysToggle").checked;
          const payload = {
            app: "ComfyStudio",
            version: 2,
            cloudModels,
            cloudKeys: includeKeys ? cloudKeys : undefined,
            updateFeed: $("updateFeedInput").value.trim(),
            autoCheckUpdate: $("autoCheckUpdateToggle").checked
          };
          const jsonStr = JSON.stringify(payload, null, 2);
          const b64 = btoa(unescape(encodeURIComponent(jsonStr)));
          await cs.saveBase64ToPhone("ComfyStudio_CloudBackup_v2.json", "application/json", b64);
        }, 400);
      });
      $("importBackupInput").addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        f.text().then((text) => {
          const data = JSON.parse(text);
          if (Array.isArray(data.cloudModels)) {
            cloudModels = data.cloudModels;
            saveJson("cs_cloud_models", cloudModels);
          }
          if (data.cloudKeys && typeof data.cloudKeys === "object") {
            cloudKeys = data.cloudKeys;
            saveJson("cs_cloud_keys", cloudKeys);
          }
          if (data.updateFeed) {
            $("updateFeedInput").value = data.updateFeed;
            localStorage.setItem("cs_update_feed", data.updateFeed);
          }
          refreshModelDropdown();
        }).catch(() => {});
      });
    }

    // Init bindings
    $("btnStartGen").addEventListener("click", onStartClick, true);
    $("btnStopChain").addEventListener("click", stopChain);
    $("btnStopGen").addEventListener("click", () => { chainStop = true; });

    $("btnOpenCloudModels").addEventListener("click", openCloudModal);
    $("btnOpenCloudModels2").addEventListener("click", openCloudModal);
    $("btnOpenCloudModels3").addEventListener("click", openCloudModal);
    $("btnSaveCloudModel").addEventListener("click", saveCloudModel);
    $("btnNewCloudModel").addEventListener("click", clearCloudForm);

    $("modelSelect").addEventListener("change", () => {
      setTimeout(() => {
        updateCloudUi();
        updateChainPlan();
      }, 0);
    });

    document.querySelectorAll("#durationPills .pill").forEach((b) => {
      b.addEventListener("click", () => {
        const sec = b.getAttribute("data-sec");
        $("durationInput").value = sec;
        $("durationSlider").value = sec;
        document.querySelectorAll("#durationPills .pill").forEach((p) => p.classList.toggle("active", p === b));
        updateChainPlan();
      });
    });
    $("durationInput").addEventListener("input", updateChainPlan);
    $("durationSlider").addEventListener("input", updateChainPlan);
    $("chunkLengthInput").addEventListener("input", updateChainPlan);
    $("fpsSelect").addEventListener("change", updateChainPlan);

    $("btnLoadRefImageUrl").addEventListener("click", loadRefImageUrl);
    $("btnAddCharPhotoUrl").addEventListener("click", addCharPhotoUrl);

    $("btnCopyStitch").addEventListener("click", () => {
      if (!chainClips.length) {
        toast("No chained clips yet");
        return;
      }
      copyText(stitchCommand(), "ffmpeg stitch command");
    });
    $("btnDownloadAllClips").addEventListener("click", async () => {
      if (!chainClips.length) {
        toast("No chained clips yet");
        return;
      }
      for (const clip of chainClips) {
        await cs.saveOutputToPhone(clip);
      }
      toast("Saved " + chainClips.length + " clips to phone");
    });

    const DEFAULT_UPDATE_FEED = "https://api.github.com/repos/mgrxyal/comfy-studio/releases/latest";
    const savedFeed = localStorage.getItem("cs_update_feed") || DEFAULT_UPDATE_FEED;
    $("updateFeedInput").value = savedFeed;
    const autoCheck = localStorage.getItem("cs_auto_check_update");
    $("autoCheckUpdateToggle").checked = autoCheck == null ? true : autoCheck === "1";
    $("autoCheckUpdateToggle").addEventListener("change", (e) => {
      localStorage.setItem("cs_auto_check_update", e.target.checked ? "1" : "0");
    });
    $("updateFeedInput").addEventListener("change", () => {
      localStorage.setItem("cs_update_feed", $("updateFeedInput").value.trim());
    });
    $("btnCheckUpdate").addEventListener("click", () => checkForUpdate(true));
    $("btnInstallUpdate").addEventListener("click", installUpdate);
    $("updateBadge").addEventListener("click", () => {
      cs.switchTab("learning");
      $("updatesCard").scrollIntoView({ behavior: "smooth" });
    });

    hookCharacterSave();
    hookBackup();
    refreshModelDropdown();
    showVersion();
    updateChainPlan();

    if ($("autoCheckUpdateToggle").checked && savedFeed) {
      setTimeout(() => checkForUpdate(false), 800);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(boot, 0));
  } else {
    setTimeout(boot, 0);
  }

  function bootV21() {
    const cs = window.__cs;
    if (!cs) return;
    const { state, $, toast, cleanUrl } = cs;
    const TIP = "Run the updated Setup Cell in Colab to unlock 1,800+ video sites via yt-dlp";
    let grabbedVideoUrl = "";
    let grabbedLocalFile = null;

    function absUrl(path) {
      if (!path) return "";
      if (/^https?:\/\//i.test(path) || path.startsWith("blob:") || path.startsWith("data:")) return path;
      const base = cleanUrl($("serverUrlInput").value || state.serverUrl);
      return base + (path.startsWith("/") ? path : "/" + path);
    }

    async function fetchFrameDataUrl(url) {
      const full = absUrl(url);
      const b = window.AndroidBridge;
      if (b && b.fetchUrlBytes) {
        const data = JSON.parse(b.fetchUrlBytes(full));
        if (data.ok && data.base64) return "data:" + (data.mimeType || "image/jpeg") + ";base64," + data.base64;
      }
      const resp = await fetch(full);
      const blob = await resp.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }


    async function fallbackFetch(url) {
      try {
        const b = window.AndroidBridge;
        if (b && b.fetchUrlMeta) {
          const meta = JSON.parse(b.fetchUrlMeta(url));
          if (!meta.ok) throw new Error(meta.error || "Fetch failed");
          if ((meta.type === "video" && meta.videoUrl) || meta.videoUrl) {
            grabbedVideoUrl = meta.videoUrl;
            $("refVideoPlayer").src = meta.videoUrl;
            $("videoPlayerWrap").classList.remove("hidden");
            $("videoRefStatus").textContent = "Loaded video. " + TIP;
            return;
          }
          if (meta.base64) {
            state.capturedFrames.unshift({
              dataUrl: "data:" + (meta.mimeType || "image/jpeg") + ";base64," + meta.base64,
              label: (meta.title || "Web reference").slice(0, 40)
            });
            refreshFrames();
            $("videoRefStatus").textContent = "Extracted reference image. " + TIP;
            return;
          }
          $("videoRefStatus").textContent = "No video or thumbnail found. " + TIP;
          return;
        }
        $("refVideoPlayer").src = url;
        $("videoPlayerWrap").classList.remove("hidden");
        grabbedVideoUrl = url;
        $("videoRefStatus").textContent = "Loaded URL into player.";
      } catch (e) {
        $("videoRefStatus").textContent = "Error: " + (e.message || e) + ". " + TIP;
      }
    }

    async function tryYtDlp(url) {
      const base = cleanUrl($("serverUrlInput").value || state.serverUrl);
      if (!base) return false;
      try {
        const res = await fetch(base + "/comfy_studio/grab_url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: url, frames: 6 })
        });
        if (!res.ok) return false;
        const data = await res.json();
        if (!data || !data.ok) return false;
        grabbedVideoUrl = absUrl(data.video_url);
        window.__csLastGrabbedVideo = {
          video_url: grabbedVideoUrl,
          input_filename: data.input_filename || "",
          filename: data.filename || "",
          subfolder: data.subfolder || "",
          width: data.width || 0,
          height: data.height || 0,
          duration: data.duration || 0,
          title: data.title || ""
        };
        grabbedLocalFile = null;
        if (grabbedVideoUrl) {
          $("refVideoPlayer").src = grabbedVideoUrl;
          $("videoPlayerWrap").classList.remove("hidden");
        }
        const frames = Array.isArray(data.frames) ? data.frames : [];
        for (const fr of frames) {
          try {
            const dataUrl = await fetchFrameDataUrl(fr.url);
            state.capturedFrames.unshift({ dataUrl: dataUrl, label: (data.title || "yt-dlp") + " · " + (fr.filename || "frame") });
          } catch (e) {}
        }
        if (state.capturedFrames.length > 24) state.capturedFrames.length = 24;
        // re-render via existing clear? call render by clicking isn't available. Dispatch a custom refresh:
        refreshFrames();
        $("videoRefStatus").textContent = "Grabbed with yt-dlp: " + (data.title || url) + " · " + frames.length + " frames";
        $("videoGrabTip").textContent = "";
        toast("Video and frames grabbed");
        return true;
      } catch (e) {
        return false;
      }
    }

    function refreshFrames() {
      const grid = $("capturedFramesGrid");
      const empty = $("framesEmpty");
      if (!state.capturedFrames.length) {
        grid.innerHTML = "";
        empty.classList.remove("hidden");
        return;
      }
      empty.classList.add("hidden");
      grid.innerHTML = state.capturedFrames.map((f, i) =>
        '<div class="frame-item">' +
        '<img src="' + String(f.dataUrl).replace(/"/g, "&quot;") + '" alt="frame" />' +
        '<div class="muted" style="font-size:10px;margin-bottom:4px;">' + String(f.label || "").replace(/</g, "&lt;") + "</div>" +
        '<div class="row">' +
        '<button class="btn-sm btn-emerald grow" onclick="window.__sendFrameToGen(' + i + ')">⚡ Use in Generate</button>' +
        '<button class="btn-sm" onclick="window.__saveFrame(' + i + ')">💾 Save Frame</button>' +
        "</div></div>"
      ).join("");
    }

    const fetchBtn = $("btnFetchVideoUrl");
    fetchBtn.addEventListener("click", async (ev) => {
      const url = $("videoUrlInput").value.trim();
      if (!url) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      $("videoRefStatus").textContent = "Trying yt-dlp on Colab...";
      const ok = await tryYtDlp(url);
      if (ok) return;
      $("videoGrabTip").textContent = TIP;
      $("videoRefStatus").textContent = "Colab yt-dlp helper unavailable — using phone extractor...";
      await fallbackFetch(url);
    }, true);

    $("localVideoInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) {
        grabbedLocalFile = f;
        grabbedVideoUrl = "";
      }
    });

    $("btnSaveRefVideo").addEventListener("click", async () => {
      const b = window.AndroidBridge;
      if (grabbedLocalFile) {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(grabbedLocalFile);
        });
        await cs.saveBase64ToPhone(grabbedLocalFile.name || ("ComfyStudio_ref_" + Date.now() + ".mp4"), grabbedLocalFile.type || "video/mp4", dataUrl);
        return;
      }
      const src = grabbedVideoUrl || $("refVideoPlayer").currentSrc || $("refVideoPlayer").src;
      if (!src) {
        toast("Load a video first");
        return;
      }
      if (src.startsWith("blob:") || src.startsWith("data:")) {
        const resp = await fetch(src);
        const blob = await resp.blob();
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        await cs.saveBase64ToPhone("ComfyStudio_ref_" + Date.now() + ".mp4", blob.type || "video/mp4", dataUrl);
        return;
      }
      const name = "ComfyStudio_ref_" + Date.now() + (src.toLowerCase().includes(".webm") ? ".webm" : ".mp4");
      const mime = name.endsWith(".webm") ? "video/webm" : "video/mp4";
      if (b && b.saveFromUrl) {
        const res = JSON.parse(b.saveFromUrl(src, name, mime));
        toast(res.ok ? "Saved to phone: " + res.path : "Save failed: " + res.error);
        return;
      }
      toast("Save is available inside the Android app");
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(bootV21, 30));
  } else {
    setTimeout(bootV21, 30);
  }

})();
