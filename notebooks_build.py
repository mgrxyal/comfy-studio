# Comfy Studio v4.1 notebook builder: writes the 3 GPU notebooks from notebook_cell_v410.ipynb
import json, pathlib

root = pathlib.Path(__file__).resolve().parent
src = json.loads((root / "notebook_cell_v410.ipynb").read_text())
assert len(src["cells"]) == 1
code = "".join(src["cells"][0]["source"])
assert "/cs_status" in code and "cs_start_proxy" in code
compile("\n".join("" if l.lstrip().startswith("!") else l for l in code.splitlines()), "cell", "exec")
out = root / "notebooks"
out.mkdir(exist_ok=True)
for gpu in ["G4", "A100", "L4"]:
    nb = json.loads(json.dumps(src))
    nb["metadata"]["colab"]["gpuType"] = gpu
    p = out / ("ComfyStudio-%s.ipynb" % gpu)
    p.write_text(json.dumps(nb, indent=1))
    print(p.name, p.stat().st_size)
