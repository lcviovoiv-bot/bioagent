# Core tool-runtime image — 2026-11-06

## Build

```bash
docker build -f docs/biomni-rebuild/tool-runtime/Dockerfile.core \
  -t biogenius/biomni-tools:core-20261106 .
```

Result: **success**.

```text
image:  biogenius/biomni-tools:core-20261106
digest: sha256:08ce890cb6e785c4f76c1817351ed1b6c43b6a9b79c5940748a7ab90580e084c
```

Container smoke:

```text
core tool imports ok
biomni core smoke image
```

## Core requirements fixed during build

Added:

```text
tqdm
pydantic
nibabel
beautifulsoup4
PyPDF2
```

Without these, all 23 module imports failed on `tqdm`.

## Module import smoke inside core image

```text
ok     16
failed  7
```

Failed:

```text
bioimaging      No module named 'SimpleITK'
genetics        No module named 'torch'
genomics        No module named 'esm'
literature      No module named 'googlesearch'
flow_cytometry  biomni.tool.flow_cytometry (module absent)
neuroscience    biomni.tool.neuroscience (module absent)
transcriptomics biomni.tool.transcriptomics (module absent)
```

The last three are not present in the upstream module tree; the first four belong to
imaging / ML / network layers, not core.

## Status

```text
core image        built
core import smoke 16/23
full tools image  not built
runnable          0
validated         0
```

This is a real image, not a static claim, but it is **not** the 224-tool runtime and
does not mark any tool runnable.

## Full tools image attempt

`Dockerfile.tools` now has all requirement layers, but the build stalled on:

```text
torch-2.15.0 cp312 manylinux_2_28_x86_64.whl (539.2 MB)
```

No progress for ~10 minutes; build aborted. No full image digest exists.

## CPU torch layer

Instead of the 539 MB PyPI wheel, a CPU-only torch layer was built:

```text
image:  biogenius/biomni-tools:core-torch-20261106
digest: sha256:798bf058e642b69bf0b4bda1212bb7cbc557014deedbcd7a6ee73518e3e5ce9b
```

It adds CPU torch, SimpleITK, googlesearch-python, nnunetv2 and fair-esm.

Module smoke inside it:

```text
ok      18
failed   5
```

Remaining:

```text
bioimaging      No module named 'nnunet' (nnunetv2 installed; legacy nnunet import remains)
genomics        No module named 'gget'
flow_cytometry  upstream module absent
neuroscience    upstream module absent
transcriptomics upstream module absent
```

This is not the full 224-tool image; no tool is runnable.
