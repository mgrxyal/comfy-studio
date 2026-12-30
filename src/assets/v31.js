/* Comfy Studio v3.1.0 — video attach, fullscreen viewfinder, offline Start alert */
(function () {
  "use strict";

  function boot() {
    const cs = window.__cs;
    if (!cs) return;
    const { state, $, toast, cleanUrl } = cs;

    function invalidUrl(url) {
      return /huggingface\.co|github\.com|colab\.research\.google\.com|youtube\.com/i.test(String(url || ""));
    }

    function clearInvalidSaved() {
      const saved = localStorage.getItem("cs_server_url") || state.serverUrl || "";
      if (saved && invalidUrl(saved)) {
        cs.setServerUrl("", true);
        state.connected = false;
        if ($("statusPill")) $("statusPill").textContent = "Not connected";
        if ($("activeUrlDisplay")) $("activeUrlDisplay").textContent = "Not connected — tap 🚀 Launch Colab GPU";
      } else if (!saved && $("activeUrlDisplay") && (!$("activeUrlDisplay").textContent || /No Pinggy/i.test($("activeUrlDisplay").textContent))) {
        $("activeUrlDisplay").textContent = "Not connected";
      }
    }
    clearInvalidSaved();

    // Video button beside Photo
    const videoBtn = $("btnPickRefVideo");
    const videoInput = $("refVideoInput");
    if (videoBtn && videoInput) {
      videoBtn.addEventListener("click", () => videoInput.click());
      videoInput.addEventListener("change", () => {
        const f = videoInput.files && videoInput.files[0];
        if (!f) return;
        const objUrl = URL.createObjectURL(f);
        const drivingInput = $("drivingVideoInput");
        if (drivingInput) {
          try {
            const dt = new DataTransfer();
            dt.items.add(f);
            drivingInput.files = dt.files;
            drivingInput.dispatchEvent(new Event("change"));
          } catch (e) {}
        }
        const preview = $("refVideoPreview");
        if (preview) preview.src = objUrl;
        if ($("refVideoPillLabel")) $("refVideoPillLabel").textContent = "🎬 " + f.name;
        if ($("refVideoPill")) $("refVideoPill").classList.remove("hidden");
        if ($("drivingVideoLabel")) $("drivingVideoLabel").textContent = "Driving Video: " + f.name;
        toast("Driving video attached: " + f.name);
        videoInput.value = "";
      });
    }
    if ($("btnRemoveRefVideo")) {
      $("btnRemoveRefVideo").addEventListener("click", () => {
        if ($("refVideoPill")) $("refVideoPill").classList.add("hidden");
        if ($("refVideoPreview")) $("refVideoPreview").removeAttribute("src");
        if ($("btnClearDrivingVideo")) $("btnClearDrivingVideo").click();
        toast("Driving video removed");
      });
    }

    // Fullscreen viewfinder
    const card = $("quickPreviewCard");
    if (card && !$("vfFsControls")) {
      const controls = document.createElement("div");
      controls.id = "vfFsControls";
      controls.className = "vf-fs-controls";
      controls.innerHTML =
        '<div id="vfFsChips" class="pill-group mb-8"></div>' +
        '<div class="slider-row"><div class="slider-head"><label for="vfFsMotion">Motion Intensity</label><span id="vfFsMotionVal" class="badge">5</span></div>' +
        '<div class="slider-ctrl"><input id="vfFsMotion" type="range" min="1" max="10" step="1" value="5" /></div></div>' +
        '<div class="grid-2"><button id="btnVfFsDraft" class="btn-primary" type="button">⚡ 2s Draft</button>' +
        '<button id="btnExitVfFs" class="btn-danger" type="button">✕ Exit Fullscreen</button></div>';
      card.appendChild(controls);
      const chipSrc = $("cameraChips");
      if (chipSrc) {
        $("vfFsChips").innerHTML = chipSrc.innerHTML;
        $("vfFsChips").querySelectorAll(".pill").forEach((b) => {
          b.addEventListener("click", () => {
            const cam = b.getAttribute("data-cam");
            const orig = chipSrc.querySelector('.pill[data-cam="' + cam + '"]');
            if (orig) orig.click();
            $("vfFsChips").querySelectorAll(".pill").forEach((p) => p.classList.toggle("active", p === b));
          });
        });
      }
      $("vfFsMotion").addEventListener("input", (e) => {
        if ($("motionSlider")) {
          $("motionSlider").value = e.target.value;
          $("motionSlider").dispatchEvent(new Event("input"));
        }
        $("vfFsMotionVal").textContent = e.target.value;
      });
      $("btnVfFsDraft").addEventListener("click", () => {
        if ($("btnDraftPreview")) $("btnDraftPreview").click();
      });
      $("btnExitVfFs").addEventListener("click", () => exitFs());
    }

    function enterFs() {
      if (!card) return;
      card.classList.add("vf-fullscreen");
      if ($("btnVfFullscreen")) $("btnVfFullscreen").textContent = "✕ Exit Fullscreen";
      document.body.style.overflow = "hidden";
    }
    function exitFs() {
      if (!card) return;
      card.classList.remove("vf-fullscreen");
      if ($("btnVfFullscreen")) $("btnVfFullscreen").textContent = "⛶ Fullscreen";
      document.body.style.overflow = "";
    }
    if ($("btnVfFullscreen")) {
      $("btnVfFullscreen").addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (card.classList.contains("vf-fullscreen")) exitFs();
        else enterFs();
      });
    }

    const OFFLINE_MSG = "Not connected to Colab GPU yet — tap 🚀 Launch Colab GPU at the top, hit Play, then tap the green Auto-Connect button.";

    function isCloudSelected() {
      const sel = $("modelSelect");
      if (!sel || !sel.selectedOptions[0]) return false;
      return /\[Cloud API\]/i.test(sel.selectedOptions[0].textContent || "");
    }

    function hasValidServer() {
      const url = cleanUrl(($("serverUrlInput") && $("serverUrlInput").value) || state.serverUrl || "");
      if (!url || invalidUrl(url)) return false;
      return /^https?:\/\//i.test(url);
    }

    function showOfflineAlert() {
      const box = $("startInlineAlert");
      if (box) {
        box.textContent = OFFLINE_MSG;
        box.classList.remove("hidden");
      }
      toast(OFFLINE_MSG);
    }

    function guardOffline(ev) {
      if (isCloudSelected()) {
        if ($("startInlineAlert")) $("startInlineAlert").classList.add("hidden");
        return;
      }
      if (!hasValidServer()) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        showOfflineAlert();
      } else if ($("startInlineAlert")) {
        $("startInlineAlert").classList.add("hidden");
      }
    }

    if ($("btnStartGen")) $("btnStartGen").addEventListener("click", guardOffline, true);
    if ($("btnDraftPreview")) $("btnDraftPreview").addEventListener("click", guardOffline, true);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(boot, 120));
  } else {
    setTimeout(boot, 120);
  }
})();
