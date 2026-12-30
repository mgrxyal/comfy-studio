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

  const COLAB_SETUP_CELL = [
    "# Install Pinggy & create model folders",
    "!pip install -q pinggy",
    "!mkdir -p /content/ComfyUI/models/diffusion_models /content/ComfyUI/models/text_encoders /content/ComfyUI/models/vae",
    "",
    "# Wan 2.2 Video (5B Text & Image-to-Video)",
    "!wget -q --show-progress -c https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors -O /content/ComfyUI/models/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors",
    "!wget -q --show-progress -c https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors -O /content/ComfyUI/models/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    "!wget -q --show-progress -c https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/vae/wan2.2_vae.safetensors -O /content/ComfyUI/models/vae/wan2.2_vae.safetensors",
    "",
    "# Z-Image Turbo BF16 + Qwen 3 4B + VAE",
    "!wget -q --show-progress -c https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/diffusion_models/z_image_turbo_bf16.safetensors -O /content/ComfyUI/models/diffusion_models/z_image_turbo_bf16.safetensors",
    "!wget -q --show-progress -c https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors -O /content/ComfyUI/models/text_encoders/qwen_3_4b.safetensors",
    "!wget -q --show-progress -c https://huggingface.co/cocktailpeanut/xulf-dev/resolve/main/ae.safetensors -O /content/ComfyUI/models/vae/ae.safetensors",
    "",
    "",
    "# Comfy Studio helper: yt-dlp grabs videos from 1,800+ sites + ffmpeg frames",
    "!pip install -q yt-dlp",
    "!mkdir -p /content/ComfyUI/custom_nodes/comfy_studio_helper /content/ComfyUI/output/comfy_studio_refs",
    "import base64",
    "open('/content/ComfyUI/custom_nodes/comfy_studio_helper/__init__.py','wb').write(base64.b64decode('aW1wb3J0IG9zCmltcG9ydCB1dWlkCmltcG9ydCBiYXNlNjQKaW1wb3J0IHN1YnByb2Nlc3MKZnJvbSBhaW9odHRwIGltcG9ydCB3ZWIKZnJvbSBzZXJ2ZXIgaW1wb3J0IFByb21wdFNlcnZlcgoKTk9ERV9DTEFTU19NQVBQSU5HUyA9IHt9Ck5PREVfRElTUExBWV9OQU1FX01BUFBJTkdTID0ge30KClJPT1QgPSAiL2NvbnRlbnQvQ29tZnlVSSIKT1VUX0RJUiA9IG9zLnBhdGguam9pbihST09ULCAib3V0cHV0IikKUkVGX0RJUiA9IG9zLnBhdGguam9pbihPVVRfRElSLCAiY29tZnlfc3R1ZGlvX3JlZnMiKQpQT1NUX0RJUiA9IG9zLnBhdGguam9pbihPVVRfRElSLCAiY29tZnlfc3R1ZGlvX3Bvc3QiKQpJTl9ESVIgPSBvcy5wYXRoLmpvaW4oUk9PVCwgImlucHV0IikKCgpkZWYgX3J1bihjbWQsIHRpbWVvdXQ9NjAwKToKICAgIHJldHVybiBzdWJwcm9jZXNzLnJ1bihjbWQsIHN0ZG91dD1zdWJwcm9jZXNzLlBJUEUsIHN0ZGVycj1zdWJwcm9jZXNzLlBJUEUsIHRleHQ9VHJ1ZSwgdGltZW91dD10aW1lb3V0KQoKCmRlZiBfcmVzb2x2ZV9tZWRpYShmaWxlbmFtZSwgc3ViZm9sZGVyPSIiLCBtZWRpYV90eXBlPSJvdXRwdXQiKToKICAgIGJhc2UgPSBJTl9ESVIgaWYgbWVkaWFfdHlwZSA9PSAiaW5wdXQiIGVsc2UgT1VUX0RJUgogICAgY2xlYW5fbmFtZSA9IG9zLnBhdGguYmFzZW5hbWUoc3RyKGZpbGVuYW1lIG9yICIiKSkKICAgIGNsZWFuX3N1YiA9IHN0cihzdWJmb2xkZXIgb3IgIiIpLnN0cmlwKCkuc3RyaXAoIi8iKS5yZXBsYWNlKCIuLiIsICIiKQogICAgcCA9IG9zLnBhdGguam9pbihiYXNlLCBjbGVhbl9zdWIsIGNsZWFuX25hbWUpIGlmIGNsZWFuX3N1YiBlbHNlIG9zLnBhdGguam9pbihiYXNlLCBjbGVhbl9uYW1lKQogICAgaWYgb3MucGF0aC5leGlzdHMocCk6CiAgICAgICAgcmV0dXJuIHAKICAgIGZvciBhbHQgaW4gKE9VVF9ESVIsIFJFRl9ESVIsIFBPU1RfRElSLCBJTl9ESVIpOgogICAgICAgIGNhbmQgPSBvcy5wYXRoLmpvaW4oYWx0LCBjbGVhbl9uYW1lKQogICAgICAgIGlmIG9zLnBhdGguZXhpc3RzKGNhbmQpOgogICAgICAgICAgICByZXR1cm4gY2FuZAogICAgcmV0dXJuIE5vbmUKCgpAUHJvbXB0U2VydmVyLmluc3RhbmNlLnJvdXRlcy5wb3N0KCIvY29tZnlfc3R1ZGlvL2dyYWJfdXJsIikKYXN5bmMgZGVmIGNvbWZ5X3N0dWRpb19ncmFiX3VybChyZXF1ZXN0KToKICAgIHRyeToKICAgICAgICBkYXRhID0gYXdhaXQgcmVxdWVzdC5qc29uKCkKICAgIGV4Y2VwdCBFeGNlcHRpb246CiAgICAgICAgZGF0YSA9IHt9CiAgICB1cmwgPSBzdHIoZGF0YS5nZXQoInVybCIpIG9yICIiKS5zdHJpcCgpCiAgICB0cnk6CiAgICAgICAgZnJhbWVzX24gPSBpbnQoZGF0YS5nZXQoImZyYW1lcyIpIG9yIDYpCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIGZyYW1lc19uID0gNgogICAgZnJhbWVzX24gPSBtYXgoMSwgbWluKDEyLCBmcmFtZXNfbikpCiAgICBpZiBub3QgdXJsLnN0YXJ0c3dpdGgoImh0dHA6Ly8iKSBhbmQgbm90IHVybC5zdGFydHN3aXRoKCJodHRwczovLyIpOgogICAgICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogRmFsc2UsICJlcnJvciI6ICJNaXNzaW5nIG9yIGludmFsaWQgdXJsIn0sIHN0YXR1cz00MDApCgogICAgb3MubWFrZWRpcnMoUkVGX0RJUiwgZXhpc3Rfb2s9VHJ1ZSkKICAgIG9zLm1ha2VkaXJzKElOX0RJUiwgZXhpc3Rfb2s9VHJ1ZSkKICAgIHRva2VuID0gdXVpZC51dWlkNCgpLmhleFs6MTBdCiAgICBvdXR0bXBsID0gb3MucGF0aC5qb2luKFJFRl9ESVIsICJyZWZfIiArIHRva2VuICsgIi4lKGV4dClzIikKICAgIGNtZCA9IFsKICAgICAgICAieXQtZGxwIiwKICAgICAgICAiLWYiLCAiYnYqW2V4dD1tcDRdK2JhW2V4dD1tNGFdL2JbZXh0PW1wNF0vYnYqK2JhL2IiLAogICAgICAgICItLW1lcmdlLW91dHB1dC1mb3JtYXQiLCAibXA0IiwKICAgICAgICAiLS1uby1wbGF5bGlzdCIsCiAgICAgICAgIi1vIiwgb3V0dG1wbCwKICAgICAgICAiLS1wcmludCIsICJhZnRlcl9tb3ZlOiUodGl0bGUpcyIsCiAgICAgICAgIi0tbm8tc2ltdWxhdGUiLAogICAgICAgIHVybCwKICAgIF0KICAgIHByb2MgPSBfcnVuKGNtZCwgdGltZW91dD0zMDApCiAgICBpZiBwcm9jLnJldHVybmNvZGUgIT0gMDoKICAgICAgICBwcm9jID0gX3J1bihbInl0LWRscCIsICItLW5vLXBsYXlsaXN0IiwgIi1vIiwgb3V0dG1wbCwgdXJsXSwgdGltZW91dD0zMDApCgogICAgZmlsZXMgPSBzb3J0ZWQoW2YgZm9yIGYgaW4gb3MubGlzdGRpcihSRUZfRElSKSBpZiBmLnN0YXJ0c3dpdGgoInJlZl8iICsgdG9rZW4gKyAiLiIpIGFuZCBub3QgZi5lbmRzd2l0aCgiLnBhcnQiKV0pCiAgICBpZiBub3QgZmlsZXM6CiAgICAgICAgZXJyID0gKHByb2Muc3RkZXJyIG9yIHByb2Muc3Rkb3V0IG9yICJ5dC1kbHAgZmFpbGVkIilbLTUwMDpdCiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogZXJyfSwgc3RhdHVzPTUwMCkKCiAgICB2aWRlb19uYW1lID0gZmlsZXNbMF0KICAgIGZvciBmIGluIGZpbGVzOgogICAgICAgIGlmIGYubG93ZXIoKS5lbmRzd2l0aCgiLm1wNCIpOgogICAgICAgICAgICB2aWRlb19uYW1lID0gZgogICAgICAgICAgICBicmVhawogICAgdmlkZW9fcGF0aCA9IG9zLnBhdGguam9pbihSRUZfRElSLCB2aWRlb19uYW1lKQogICAgdGl0bGUgPSB2aWRlb19uYW1lCiAgICBpZiBwcm9jLnN0ZG91dDoKICAgICAgICBsaW5lcyA9IFtsbi5zdHJpcCgpIGZvciBsbiBpbiBwcm9jLnN0ZG91dC5zcGxpdGxpbmVzKCkgaWYgbG4uc3RyaXAoKV0KICAgICAgICBpZiBsaW5lczoKICAgICAgICAgICAgdGl0bGUgPSBsaW5lc1stMV0KCiAgICBkdXJhdGlvbiA9IDAuMAogICAgcHJvYmUgPSBfcnVuKFsiZmZwcm9iZSIsICItdiIsICJlcnJvciIsICItc2hvd19lbnRyaWVzIiwgImZvcm1hdD1kdXJhdGlvbiIsICItb2YiLCAiZGVmYXVsdD1udz0xOm5rPTEiLCB2aWRlb19wYXRoXSwgdGltZW91dD02MCkKICAgIHRyeToKICAgICAgICBkdXJhdGlvbiA9IGZsb2F0KChwcm9iZS5zdGRvdXQgb3IgIjAiKS5zdHJpcCgpKQogICAgZXhjZXB0IEV4Y2VwdGlvbjoKICAgICAgICBkdXJhdGlvbiA9IDAuMAoKICAgIGZyYW1lcyA9IFtdCiAgICBmb3IgaSBpbiByYW5nZShmcmFtZXNfbik6CiAgICAgICAgdCA9IGR1cmF0aW9uICogKGkgKyAwLjUpIC8gZnJhbWVzX24gaWYgZHVyYXRpb24gPiAwLjIgZWxzZSBmbG9hdChpKQogICAgICAgIGZuYW1lID0gImNzX3JlZl8iICsgdG9rZW4gKyAiXyIgKyBzdHIoaSArIDEpICsgIi5qcGciCiAgICAgICAgZnBhdGggPSBvcy5wYXRoLmpvaW4oSU5fRElSLCBmbmFtZSkKICAgICAgICBfcnVuKFsiZmZtcGVnIiwgIi15IiwgIi1zcyIsICIlLjNmIiAlIHQsICItaSIsIHZpZGVvX3BhdGgsICItZnJhbWVzOnYiLCAiMSIsICItcTp2IiwgIjIiLCBmcGF0aF0sIHRpbWVvdXQ9MTIwKQogICAgICAgIGlmIG9zLnBhdGguZXhpc3RzKGZwYXRoKSBhbmQgb3MucGF0aC5nZXRzaXplKGZwYXRoKSA+IDA6CiAgICAgICAgICAgIGZyYW1lcy5hcHBlbmQoewogICAgICAgICAgICAgICAgImZpbGVuYW1lIjogZm5hbWUsCiAgICAgICAgICAgICAgICAidXJsIjogIi92aWV3P2ZpbGVuYW1lPSIgKyBmbmFtZSArICImdHlwZT1pbnB1dCIsCiAgICAgICAgICAgIH0pCgogICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsKICAgICAgICAib2siOiBUcnVlLAogICAgICAgICJ0aXRsZSI6IHRpdGxlLAogICAgICAgICJ2aWRlb191cmwiOiAiL3ZpZXc/ZmlsZW5hbWU9IiArIHZpZGVvX25hbWUgKyAiJnN1YmZvbGRlcj1jb21meV9zdHVkaW9fcmVmcyZ0eXBlPW91dHB1dCIsCiAgICAgICAgImZpbGVuYW1lIjogdmlkZW9fbmFtZSwKICAgICAgICAic3ViZm9sZGVyIjogImNvbWZ5X3N0dWRpb19yZWZzIiwKICAgICAgICAiZnJhbWVzIjogZnJhbWVzLAogICAgfSkKCgpAUHJvbXB0U2VydmVyLmluc3RhbmNlLnJvdXRlcy5wb3N0KCIvY29tZnlfc3R1ZGlvL3N0aXRjaCIpCmFzeW5jIGRlZiBjb21meV9zdHVkaW9fc3RpdGNoKHJlcXVlc3QpOgogICAgdHJ5OgogICAgICAgIGRhdGEgPSBhd2FpdCByZXF1ZXN0Lmpzb24oKQogICAgZXhjZXB0IEV4Y2VwdGlvbjoKICAgICAgICBkYXRhID0ge30KICAgIGNsaXBzID0gZGF0YS5nZXQoImNsaXBzIikgb3IgW10KICAgIGlmIG5vdCBpc2luc3RhbmNlKGNsaXBzLCBsaXN0KSBvciBsZW4oY2xpcHMpID09IDA6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogIk5vIGNsaXBzIHByb3ZpZGVkIn0sIHN0YXR1cz00MDApCgogICAgb3MubWFrZWRpcnMoUE9TVF9ESVIsIGV4aXN0X29rPVRydWUpCiAgICB0b2tlbiA9IHV1aWQudXVpZDQoKS5oZXhbOjEwXQogICAgbm9ybV9wYXRocyA9IFtdCiAgICBmb3IgaWR4LCBjIGluIGVudW1lcmF0ZShjbGlwcyk6CiAgICAgICAgaWYgaXNpbnN0YW5jZShjLCBkaWN0KToKICAgICAgICAgICAgc3JjID0gX3Jlc29sdmVfbWVkaWEoYy5nZXQoImZpbGVuYW1lIiksIGMuZ2V0KCJzdWJmb2xkZXIiLCAiIiksIGMuZ2V0KCJ0eXBlIiwgIm91dHB1dCIpKQogICAgICAgIGVsc2U6CiAgICAgICAgICAgIHNyYyA9IF9yZXNvbHZlX21lZGlhKHN0cihjKSkKICAgICAgICBpZiBub3Qgc3JjOgogICAgICAgICAgICBjb250aW51ZQogICAgICAgIG5vcm0gPSBvcy5wYXRoLmpvaW4oUE9TVF9ESVIsICJzZWdfJXNfJTAyZC5tcDQiICUgKHRva2VuLCBpZHgpKQogICAgICAgIHAgPSBfcnVuKFsKICAgICAgICAgICAgImZmbXBlZyIsICIteSIsICItaSIsIHNyYywKICAgICAgICAgICAgIi12ZiIsICJzY2FsZT10cnVuYyhpdy8yKSoyOnRydW5jKGloLzIpKjIsZnBzPTI0IiwKICAgICAgICAgICAgIi1jOnYiLCAibGlieDI2NCIsICItcGl4X2ZtdCIsICJ5dXY0MjBwIiwgIi1wcmVzZXQiLCAiZmFzdCIsICItY3JmIiwgIjE4IiwKICAgICAgICAgICAgIi1hbiIsIG5vcm0KICAgICAgICBdLCB0aW1lb3V0PTMwMCkKICAgICAgICBpZiBwLnJldHVybmNvZGUgPT0gMCBhbmQgb3MucGF0aC5leGlzdHMobm9ybSk6CiAgICAgICAgICAgIG5vcm1fcGF0aHMuYXBwZW5kKG5vcm0pCgogICAgaWYgbm90IG5vcm1fcGF0aHM6CiAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogIkNvdWxkIG5vdCByZXNvbHZlIG9yIG5vcm1hbGl6ZSBjbGlwcyJ9LCBzdGF0dXM9NTAwKQoKICAgIGxpc3RfZmlsZSA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgImxpc3RfJXMudHh0IiAlIHRva2VuKQogICAgd2l0aCBvcGVuKGxpc3RfZmlsZSwgInciLCBlbmNvZGluZz0idXRmLTgiKSBhcyBmOgogICAgICAgIGZvciBucCBpbiBub3JtX3BhdGhzOgogICAgICAgICAgICBmLndyaXRlKCJmaWxlICclcydcbiIgJSBucC5yZXBsYWNlKCInIiwgIidcXCcnIikpCgogICAgb3V0X25hbWUgPSAiQ29tZnlTdHVkaW9fTW92aWVfJXMubXA0IiAlIHRva2VuCiAgICBvdXRfcGF0aCA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgb3V0X25hbWUpCiAgICBwcm9jID0gX3J1bihbImZmbXBlZyIsICIteSIsICItZiIsICJjb25jYXQiLCAiLXNhZmUiLCAiMCIsICItaSIsIGxpc3RfZmlsZSwgIi1jIiwgImNvcHkiLCBvdXRfcGF0aF0sIHRpbWVvdXQ9MzAwKQogICAgaWYgcHJvYy5yZXR1cm5jb2RlICE9IDAgb3Igbm90IG9zLnBhdGguZXhpc3RzKG91dF9wYXRoKToKICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IEZhbHNlLCAiZXJyb3IiOiAocHJvYy5zdGRlcnIgb3IgInN0aXRjaCBmYWlsZWQiKVstNDAwOl19LCBzdGF0dXM9NTAwKQoKICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7CiAgICAgICAgIm9rIjogVHJ1ZSwKICAgICAgICAiZmlsZW5hbWUiOiBvdXRfbmFtZSwKICAgICAgICAic3ViZm9sZGVyIjogImNvbWZ5X3N0dWRpb19wb3N0IiwKICAgICAgICAidHlwZSI6ICJvdXRwdXQiLAogICAgICAgICJ2aWRlb191cmwiOiAiL3ZpZXc/ZmlsZW5hbWU9IiArIG91dF9uYW1lICsgIiZzdWJmb2xkZXI9Y29tZnlfc3R1ZGlvX3Bvc3QmdHlwZT1vdXRwdXQiLAogICAgICAgICJjbGlwX2NvdW50IjogbGVuKG5vcm1fcGF0aHMpLAogICAgfSkKCgpAUHJvbXB0U2VydmVyLmluc3RhbmNlLnJvdXRlcy5wb3N0KCIvY29tZnlfc3R1ZGlvL3Bvc3Rwcm9jZXNzIikKYXN5bmMgZGVmIGNvbWZ5X3N0dWRpb19wb3N0cHJvY2VzcyhyZXF1ZXN0KToKICAgIHRyeToKICAgICAgICBkYXRhID0gYXdhaXQgcmVxdWVzdC5qc29uKCkKICAgIGV4Y2VwdCBFeGNlcHRpb246CiAgICAgICAgZGF0YSA9IHt9CiAgICBvcCA9IHN0cihkYXRhLmdldCgib3AiKSBvciAiIikuc3RyaXAoKS5sb3dlcigpCiAgICBzcmMgPSBfcmVzb2x2ZV9tZWRpYShkYXRhLmdldCgiZmlsZW5hbWUiKSwgZGF0YS5nZXQoInN1YmZvbGRlciIsICIiKSwgZGF0YS5nZXQoInR5cGUiLCAib3V0cHV0IikpCiAgICBpZiBub3Qgc3JjOgogICAgICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogRmFsc2UsICJlcnJvciI6ICJTb3VyY2UgbWVkaWEgbm90IGZvdW5kIG9uIENvbGFiIn0sIHN0YXR1cz00MDQpCgogICAgb3MubWFrZWRpcnMoUE9TVF9ESVIsIGV4aXN0X29rPVRydWUpCiAgICB0b2tlbiA9IHV1aWQudXVpZDQoKS5oZXhbOjhdCiAgICBsb3dlciA9IHNyYy5sb3dlcigpCiAgICBpc192aWRlbyA9IGxvd2VyLmVuZHN3aXRoKCgiLm1wNCIsICIud2VibSIsICIubW92IiwgIi5ta3YiLCAiLmdpZiIpKQoKICAgIGlmIG9wID09ICJ1cHNjYWxlIjoKICAgICAgICBzY2FsZSA9IGludChkYXRhLmdldCgic2NhbGUiKSBvciAyKQogICAgICAgIHNjYWxlID0gNCBpZiBzY2FsZSA+PSA0IGVsc2UgMgogICAgICAgIHZmID0gInNjYWxlPWl3KiVkOmloKiVkOmZsYWdzPWxhbmN6b3MsdW5zaGFycD01OjU6MC44OjM6MzowLjQiICUgKHNjYWxlLCBzY2FsZSkKICAgICAgICBpZiBpc192aWRlbzoKICAgICAgICAgICAgb3V0X25hbWUgPSAiQ1NfVXBzY2FsZSVkeF8lcy5tcDQiICUgKHNjYWxlLCB0b2tlbikKICAgICAgICAgICAgb3V0X3BhdGggPSBvcy5wYXRoLmpvaW4oUE9TVF9ESVIsIG91dF9uYW1lKQogICAgICAgICAgICBjbWQgPSBbImZmbXBlZyIsICIteSIsICItaSIsIHNyYywgIi12ZiIsIHZmICsgIixzY2FsZT10cnVuYyhpdy8yKSoyOnRydW5jKGloLzIpKjIiLCAiLWM6diIsICJsaWJ4MjY0IiwgIi1waXhfZm10IiwgInl1djQyMHAiLCAiLXByZXNldCIsICJmYXN0IiwgIi1jcmYiLCAiMTciLCAiLWM6YSIsICJjb3B5Iiwgb3V0X3BhdGhdCiAgICAgICAgZWxzZToKICAgICAgICAgICAgb3V0X25hbWUgPSAiQ1NfVXBzY2FsZSVkeF8lcy5wbmciICUgKHNjYWxlLCB0b2tlbikKICAgICAgICAgICAgb3V0X3BhdGggPSBvcy5wYXRoLmpvaW4oUE9TVF9ESVIsIG91dF9uYW1lKQogICAgICAgICAgICBjbWQgPSBbImZmbXBlZyIsICIteSIsICItaSIsIHNyYywgIi12ZiIsIHZmLCBvdXRfcGF0aF0KICAgICAgICBwcm9jID0gX3J1bihjbWQsIHRpbWVvdXQ9NDIwKQogICAgZWxpZiBvcCA9PSAiZnBzX3Ntb290aCI6CiAgICAgICAgZnBzID0gaW50KGRhdGEuZ2V0KCJmcHMiKSBvciA2MCkKICAgICAgICBmcHMgPSAzMiBpZiBmcHMgPD0gMzYgZWxzZSA2MAogICAgICAgIG91dF9uYW1lID0gIkNTX1Ntb290aCVkZnBzXyVzLm1wNCIgJSAoZnBzLCB0b2tlbikKICAgICAgICBvdXRfcGF0aCA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgb3V0X25hbWUpCiAgICAgICAgdmYgPSAibWludGVycG9sYXRlPWZwcz0lZDptaV9tb2RlPW1jaTptY19tb2RlPWFvYm1jOm1lX21vZGU9YmlkaXI6dnNibWM9MSxzY2FsZT10cnVuYyhpdy8yKSoyOnRydW5jKGloLzIpKjIiICUgZnBzCiAgICAgICAgcHJvYyA9IF9ydW4oWyJmZm1wZWciLCAiLXkiLCAiLWkiLCBzcmMsICItdmYiLCB2ZiwgIi1jOnYiLCAibGlieDI2NCIsICItcGl4X2ZtdCIsICJ5dXY0MjBwIiwgIi1wcmVzZXQiLCAiZmFzdCIsICItY3JmIiwgIjE4IiwgIi1jOmEiLCAiY29weSIsIG91dF9wYXRoXSwgdGltZW91dD01NDApCiAgICAgICAgaXNfdmlkZW8gPSBUcnVlCiAgICBlbGlmIG9wID09ICJmYWNlX2ZpeCI6CiAgICAgICAgdmYgPSAiaHFkbjNkPTEuNToxLjU6Njo2LHVuc2hhcnA9NTo1OjEuMDo1OjU6MC41LGVxPWNvbnRyYXN0PTEuMDU6c2F0dXJhdGlvbj0xLjA2IgogICAgICAgIGlmIGlzX3ZpZGVvOgogICAgICAgICAgICBvdXRfbmFtZSA9ICJDU19GYWNlRml4XyVzLm1wNCIgJSB0b2tlbgogICAgICAgICAgICBvdXRfcGF0aCA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgb3V0X25hbWUpCiAgICAgICAgICAgIGNtZCA9IFsiZmZtcGVnIiwgIi15IiwgIi1pIiwgc3JjLCAiLXZmIiwgdmYgKyAiLHNjYWxlPXRydW5jKGl3LzIpKjI6dHJ1bmMoaWgvMikqMiIsICItYzp2IiwgImxpYngyNjQiLCAiLXBpeF9mbXQiLCAieXV2NDIwcCIsICItcHJlc2V0IiwgImZhc3QiLCAiLWNyZiIsICIxNyIsICItYzphIiwgImNvcHkiLCBvdXRfcGF0aF0KICAgICAgICBlbHNlOgogICAgICAgICAgICBvdXRfbmFtZSA9ICJDU19GYWNlRml4XyVzLnBuZyIgJSB0b2tlbgogICAgICAgICAgICBvdXRfcGF0aCA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgb3V0X25hbWUpCiAgICAgICAgICAgIGNtZCA9IFsiZmZtcGVnIiwgIi15IiwgIi1pIiwgc3JjLCAiLXZmIiwgdmYsIG91dF9wYXRoXQogICAgICAgIHByb2MgPSBfcnVuKGNtZCwgdGltZW91dD0zNjApCiAgICBlbGlmIG9wID09ICJhdWRpb19tdXgiOgogICAgICAgIGF1ZGlvX2I2NCA9IHN0cihkYXRhLmdldCgiYXVkaW9fYmFzZTY0Iikgb3IgIiIpCiAgICAgICAgaWYgbm90IGF1ZGlvX2I2NDoKICAgICAgICAgICAgcmV0dXJuIHdlYi5qc29uX3Jlc3BvbnNlKHsib2siOiBGYWxzZSwgImVycm9yIjogIk1pc3NpbmcgYXVkaW9fYmFzZTY0In0sIHN0YXR1cz00MDApCiAgICAgICAgaWYgIiwiIGluIGF1ZGlvX2I2NDoKICAgICAgICAgICAgYXVkaW9fYjY0ID0gYXVkaW9fYjY0LnNwbGl0KCIsIiwgMSlbMV0KICAgICAgICBhdWRpb19leHQgPSBzdHIoZGF0YS5nZXQoImF1ZGlvX2V4dCIpIG9yICJtcDMiKS5yZXBsYWNlKCIuIiwgIiIpWzo2XQogICAgICAgIGF1ZGlvX3BhdGggPSBvcy5wYXRoLmpvaW4oUE9TVF9ESVIsICJhdWRfJXMuJXMiICUgKHRva2VuLCBhdWRpb19leHQpKQogICAgICAgIHdpdGggb3BlbihhdWRpb19wYXRoLCAid2IiKSBhcyBmOgogICAgICAgICAgICBmLndyaXRlKGJhc2U2NC5iNjRkZWNvZGUoYXVkaW9fYjY0KSkKICAgICAgICBvdXRfbmFtZSA9ICJDU19BdWRpb18lcy5tcDQiICUgdG9rZW4KICAgICAgICBvdXRfcGF0aCA9IG9zLnBhdGguam9pbihQT1NUX0RJUiwgb3V0X25hbWUpCiAgICAgICAgcHJvYyA9IF9ydW4oWwogICAgICAgICAgICAiZmZtcGVnIiwgIi15IiwgIi1pIiwgc3JjLCAiLWkiLCBhdWRpb19wYXRoLAogICAgICAgICAgICAiLW1hcCIsICIwOnY6MCIsICItbWFwIiwgIjE6YTowIiwKICAgICAgICAgICAgIi1jOnYiLCAibGlieDI2NCIsICItcGl4X2ZtdCIsICJ5dXY0MjBwIiwgIi1jOmEiLCAiYWFjIiwgIi1iOmEiLCAiMTkyayIsICItc2hvcnRlc3QiLCBvdXRfcGF0aAogICAgICAgIF0sIHRpbWVvdXQ9MzYwKQogICAgICAgIGlzX3ZpZGVvID0gVHJ1ZQogICAgZWxzZToKICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IEZhbHNlLCAiZXJyb3IiOiAiVW5rbm93biBvcDogIiArIG9wfSwgc3RhdHVzPTQwMCkKCiAgICBpZiBwcm9jLnJldHVybmNvZGUgIT0gMCBvciBub3Qgb3MucGF0aC5leGlzdHMob3V0X3BhdGgpOgogICAgICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogRmFsc2UsICJlcnJvciI6IChwcm9jLnN0ZGVyciBvciAicG9zdHByb2Nlc3MgZmFpbGVkIilbLTQwMDpdfSwgc3RhdHVzPTUwMCkKCiAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoewogICAgICAgICJvayI6IFRydWUsCiAgICAgICAgIm9wIjogb3AsCiAgICAgICAgImZpbGVuYW1lIjogb3V0X25hbWUsCiAgICAgICAgInN1YmZvbGRlciI6ICJjb21meV9zdHVkaW9fcG9zdCIsCiAgICAgICAgInR5cGUiOiAib3V0cHV0IiwKICAgICAgICAiaXNfdmlkZW8iOiBpc192aWRlbywKICAgICAgICAidXJsIjogIi92aWV3P2ZpbGVuYW1lPSIgKyBvdXRfbmFtZSArICImc3ViZm9sZGVyPWNvbWZ5X3N0dWRpb19wb3N0JnR5cGU9b3V0cHV0IiwKICAgIH0pCgoKQFByb21wdFNlcnZlci5pbnN0YW5jZS5yb3V0ZXMucG9zdCgiL2NvbWZ5X3N0dWRpby9lbmhhbmNlX3Byb21wdCIpCmFzeW5jIGRlZiBjb21meV9zdHVkaW9fZW5oYW5jZV9wcm9tcHQocmVxdWVzdCk6CiAgICB0cnk6CiAgICAgICAgZGF0YSA9IGF3YWl0IHJlcXVlc3QuanNvbigpCiAgICBleGNlcHQgRXhjZXB0aW9uOgogICAgICAgIGRhdGEgPSB7fQogICAgcHJvbXB0ID0gc3RyKGRhdGEuZ2V0KCJwcm9tcHQiKSBvciAiIikuc3RyaXAoKQogICAgaXNfdmlkZW8gPSBib29sKGRhdGEuZ2V0KCJpc192aWRlbyIpKQogICAgaWYgbm90IHByb21wdDoKICAgICAgICByZXR1cm4gd2ViLmpzb25fcmVzcG9uc2UoeyJvayI6IEZhbHNlLCAiZXJyb3IiOiAiRW1wdHkgcHJvbXB0In0sIHN0YXR1cz00MDApCgogICAgZXh0cmFzID0gWwogICAgICAgICJjaW5lbWF0aWMgdm9sdW1ldHJpYyBsaWdodGluZyIsCiAgICAgICAgInNob3Qgb24gMzVtbSBhbmFtb3JwaGljIGxlbnMiLAogICAgICAgICJyaWNoIG1pY3JvLXRleHR1cmVzIGFuZCBuYXR1cmFsIHNraW4gZGV0YWlsIiwKICAgICAgICAiZGVlcCBhdG1vc3BoZXJpYyBkZXB0aCBvZiBmaWVsZCIsCiAgICAgICAgIm1hc3RlcnBpZWNlIGNvbG9yIGdyYWRpbmciCiAgICBdCiAgICBpZiBpc192aWRlbzoKICAgICAgICBleHRyYXMuYXBwZW5kKCJmbHVpZCBwaHlzaWNhbGx5IGFjY3VyYXRlIG1vdGlvbiwgdGVtcG9yYWwgY29uc2lzdGVuY3ksIHNtb290aCBmaWxtaWMgY2FkZW5jZSIpCiAgICBsb3cgPSBwcm9tcHQubG93ZXIoKQogICAgYWRkID0gW2UgZm9yIGUgaW4gZXh0cmFzIGlmIGUuc3BsaXQoKVswXSBub3QgaW4gbG93XQogICAgZW5oYW5jZWQgPSBwcm9tcHQucnN0cmlwKCIsLiAiKSArICIsICIgKyAiLCAiLmpvaW4oYWRkKSBpZiBhZGQgZWxzZSBwcm9tcHQKICAgIHJldHVybiB3ZWIuanNvbl9yZXNwb25zZSh7Im9rIjogVHJ1ZSwgImVuaGFuY2VkIjogZW5oYW5jZWR9KQo='))",
    "print('Comfy Studio yt-dlp helper installed')",
    "# Start ComfyUI in the background and wait until it is ready",
    "import os, sys, time, json, subprocess, collections, urllib.request",
    "from urllib.parse import quote",
    "",
    "comfy_log_path = \"/content/comfyui.log\"",
    "",
    "def cs_log_tail(n=40):",
    "    try:",
    "        with open(comfy_log_path, \"r\", errors=\"replace\") as f:",
    "            return \"\".join(collections.deque(f, maxlen=n))",
    "    except OSError:",
    "        return \"(no ComfyUI log available)\"",
    "",
    "def cs_probe(url):",
    "    try:",
    "        req = urllib.request.Request(url, headers={\"User-Agent\": \"ComfyStudio/4.0.1\"})",
    "        with urllib.request.urlopen(req, timeout=5) as resp:",
    "            if resp.status == 200:",
    "                json.loads(resp.read().decode(\"utf-8\"))",
    "                return True",
    "    except Exception:",
    "        pass",
    "    return False",
    "",
    "comfy_proc = globals().get(\"comfy_proc\")",
    "if comfy_proc is not None and comfy_proc.poll() is None:",
    "    print(\"Stopping the previous ComfyUI process before restarting...\", flush=True)",
    "    comfy_proc.terminate()",
    "    try:",
    "        comfy_proc.wait(timeout=10)",
    "    except subprocess.TimeoutExpired:",
    "        comfy_proc.kill()",
    "        comfy_proc.wait()",
    "",
    "comfy_log = open(comfy_log_path, \"w\")",
    "comfy_proc = subprocess.Popen(",
    "    [sys.executable, \"-u\", \"main.py\", \"--listen\", \"0.0.0.0\", \"--port\", \"8188\", \"--enable-cors-header\", \"*\"],",
    "    cwd=\"/content/ComfyUI\",",
    "    stdout=comfy_log,",
    "    stderr=subprocess.STDOUT,",
    "    start_new_session=True,",
    ")",
    "",
    "cs_started = time.monotonic()",
    "cs_last_report = cs_started",
    "print(\"Starting ComfyUI. Waiting for the server before opening the tunnel...\", flush=True)",
    "while True:",
    "    if comfy_proc.poll() is not None:",
    "        raise RuntimeError(\"ComfyUI exited during startup (code \" + str(comfy_proc.returncode) + \"). Last log lines:\\n\" + cs_log_tail())",
    "    if cs_probe(\"http://127.0.0.1:8188/system_stats\"):",
    "        print(\"ComfyUI is ready.\", flush=True)",
    "        break",
    "    cs_now = time.monotonic()",
    "    if cs_now - cs_started >= 15 * 60:",
    "        comfy_proc.terminate()",
    "        raise TimeoutError(\"ComfyUI did not become ready within 15 minutes. Last log lines:\\n\" + cs_log_tail())",
    "    if cs_now - cs_last_report >= 10:",
    "        print(\"Still waiting for ComfyUI... \" + str(int(cs_now - cs_started)) + \"s elapsed\", flush=True)",
    "        cs_last_report = cs_now",
    "    time.sleep(2)",
    "",
    "# Start Pinggy tunnel only after ComfyUI is ready",
    "import pinggy",
    "from IPython.display import display, HTML",
    "",
    "tunnel = globals().get(\"tunnel\")",
    "if tunnel is not None:",
    "    try:",
    "        tunnel.stop()",
    "    except Exception:",
    "        pass",
    "tunnel = pinggy.start_tunnel(forwardto=\"localhost:8188\")",
    "urls = tunnel.urls if isinstance(tunnel.urls, (list, tuple)) else [tunnel.urls]",
    "https_url = next((str(u) for u in urls if str(u).startswith(\"https://\")), None)",
    "if not https_url:",
    "    raise RuntimeError(\"Pinggy did not return a public HTTPS URL: \" + str(urls))",
    "https_url = https_url.rstrip(\"/\")",
    "",
    "print(\"Checking public tunnel: \" + https_url, flush=True)",
    "for cs_attempt in range(1, 11):",
    "    if comfy_proc.poll() is not None:",
    "        raise RuntimeError(\"ComfyUI stopped while checking the tunnel. Last log lines:\\n\" + cs_log_tail())",
    "    if cs_probe(https_url + \"/system_stats\"):",
    "        print(\"Public tunnel is ready.\", flush=True)",
    "        break",
    "    print(\"Tunnel not ready yet (attempt \" + str(cs_attempt) + \"/10).\", flush=True)",
    "    if cs_attempt < 10:",
    "        time.sleep(3)",
    "else:",
    "    raise RuntimeError(\"The public Pinggy tunnel did not answer /system_stats after 10 attempts: \" + https_url + \"\\nLast ComfyUI log lines:\\n\" + cs_log_tail())",
    "",
    "print(\"OPEN THIS LINK:\", https_url, flush=True)",
    "deep_link = \"comfystudio://connect?url=\" + quote(https_url, safe=\"\")",
    "display(HTML(f'<div style=\"margin:12px 0;\"><a href=\"{deep_link}\" style=\"display:inline-block;padding:16px 24px;background:linear-gradient(135deg,#10b981,#059669);color:#ffffff;font-weight:900;border-radius:14px;text-decoration:none;font-size:17px;box-shadow:0 4px 14px rgba(16,185,129,0.4);\">⚡ OPEN COMFY STUDIO &amp; AUTO-CONNECT</a></div>'))",
    "",
    "# Keep the cell alive and stream ComfyUI logs",
    "print(\"Comfy Studio is running. Leave this cell running while using the app. Log: \" + comfy_log_path, flush=True)",
    "with open(comfy_log_path, \"r\", errors=\"replace\") as cs_tail:",
    "    cs_tail.seek(0, os.SEEK_END)",
    "    try:",
    "        while True:",
    "            cs_chunk = cs_tail.read()",
    "            if cs_chunk:",
    "                print(cs_chunk, end=\"\", flush=True)",
    "            if comfy_proc.poll() is not None:",
    "                raise RuntimeError(\"ComfyUI stopped unexpectedly (code \" + str(comfy_proc.returncode) + \"). Last log lines:\\n\" + cs_log_tail())",
    "            time.sleep(3)",
    "    except KeyboardInterrupt:",
    "        print(\"Stopped watching the log.\", flush=True)"
  ].join("\n");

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

  async function testConnection() {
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
    return 4 * k + 1;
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
    state.attachedRef = refObj;
    if (!refObj) {
      $("refThumb").classList.add("hidden");
      $("btnClearRef").classList.add("hidden");
      $("refLabel").textContent = "No character or reference attached";
      $("refSub").textContent = "Pick a photo, Character, or Video Frame";
      return;
    }
    if (refObj.dataUrl) {
      $("refThumb").src = refObj.dataUrl;
      $("refThumb").classList.remove("hidden");
    } else {
      $("refThumb").classList.add("hidden");
    }
    $("btnClearRef").classList.remove("hidden");
    $("refLabel").textContent = refObj.label || "Reference Image Attached";
    const subParts = [];
    if (refObj.lora) subParts.push("LoRA: " + refObj.lora + " (" + (refObj.loraStrength || 0.85) + ")");
    if (refObj.anchor) subParts.push("Anchor added");
    $("refSub").textContent = subParts.length ? subParts.join(" • ") : "Ready for Img2Img / Wan I2V";
  }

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

  function applyLearnedStyle(prompt, negPrompt) {
    if (!state.learning.autoApply) return { prompt, negPrompt };
    const topLiked = getTopTokens(state.learning.likedTokens, 5);
    const topDisliked = getTopTokens(state.learning.dislikedTokens, 6);
    let p = prompt.trim();
    const pLower = p.toLowerCase();
    const toAdd = topLiked.filter((t) => !pLower.includes(t));
    if (toAdd.length) {
      p = p ? p + ", " + toAdd.join(", ") : toAdd.join(", ");
    }
    let n = negPrompt.trim();
    const nLower = n.toLowerCase();
    const negAdd = topDisliked.filter((t) => !nLower.includes(t));
    if (negAdd.length) {
      n = n ? n + ", " + negAdd.join(", ") : negAdd.join(", ");
    }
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
      loraName,
      loraStrength,
      fluxFile
    } = opts;

    const wf = {};
    const prefix = "ComfyStudio_" + Date.now();

    const attachLora = (modelRef) => {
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

      wf["4"] = { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: clipOut } };
      wf["5"] = { class_type: "CLIPTextEncode", inputs: { text: negPrompt, clip: clipOut } };

      const latentInputs = {
        vae: vaeOut,
        width: width,
        height: height,
        length: frames,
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
          denoise: denoise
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
      wf["4"] = { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["2", 0] } };
      wf["41"] = { class_type: "FluxGuidance", inputs: { conditioning: ["4", 0], guidance: cfg } };
      wf["5"] = { class_type: "CLIPTextEncode", inputs: { text: negPrompt, clip: ["2", 0] } };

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

    wf["4"] = { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: clipOut } };
    wf["5"] = { class_type: "CLIPTextEncode", inputs: { text: negPrompt, clip: clipOut } };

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

    const rawPrompt = $("promptInput").value.trim();
    if (!rawPrompt) {
      toast("Enter a prompt first");
      return;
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
      if (state.attachedRef && state.attachedRef.dataUrl) {
        setProgress("Uploading reference image to Colab...", 12);
        uploadedRefName = await uploadRefImageToComfy(baseUrl, state.attachedRef.dataUrl);
      }

      const width = snap16(parseInt($("widthInput").value, 10) || 832);
      const height = snap16(parseInt($("heightInput").value, 10) || 480);
      const frames = computeWanFrames();
      const fps = parseInt($("fpsSelect").value, 10) || 24;
      const steps = parseInt($("stepsInput").value, 10) || 20;
      const cfg = parseFloat($("cfgInput").value) || 3.5;
      const denoise = parseFloat($("denoiseInput").value) || 1.0;
      const sampler = $("samplerSelect").value;
      const scheduler = $("schedulerSelect").value;
      let seed = parseInt($("seedInput").value, 10);
      if (isNaN(seed) || seed < 0) {
        seed = Math.floor(Math.random() * 4294967295);
      }
      const batch = Math.max(1, Math.min(4, parseInt($("batchInput").value, 10) || 1));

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
    bindSliderPair("cfg");
    bindSliderPair("denoise");

    $("btnRandomSeed").addEventListener("click", () => {
      $("seedInput").value = Math.floor(Math.random() * 4294967295);
    });

    $("btnPickRefPhoto").addEventListener("click", () => $("refPhotoInput").click());
    $("refPhotoInput").addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const dataUrl = await fileToCompressedDataUrl(f, 1280);
      setAttachedRef({ dataUrl, label: "Photo: " + f.name, characterId: null, anchor: "", lora: "", loraStrength: 0.85 });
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
    buildWorkflow, uploadRefImageToComfy, saveOutputToPhone, saveBase64ToPhone,
    setProgress, applyLearnedStyle, snap16, renderOutput, setAttachedRef,
    dataUrlToBlob, idbGetAllChars, renderLearningTab, renderPresets, switchTab
  };
  document.addEventListener("DOMContentLoaded", init);
})();
