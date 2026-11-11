# GPU build status — 2026-11-07

User approved a P100 GPU build. The attempt did not create a VM.

## Findings

```text
project        biogenius-preprod
current VM     biomni-a1 (asia-east1-c, e2-standard-8, no GPU)
P100 quota     1 in asia-east1
P100 available no zone in this project offers nvidia-tesla-p100
V100 quota     1 in us-central1
billing        free tier
```

Creating a V100 in `us-central1-a` failed with:

```text
Your billing account is currently in the free tier where non-TPU accelerators
are not available. Please upgrade to a paid billing account.
```

No instance was created, so no GPU cost was incurred.

## Artifact

`Dockerfile.tools.cuda` is ready and passes:

```text
docker build --check ... Check complete, no warnings found.
```

It is **not built** and **not GPU-validated**.

## Tianhe MT is not a CUDA path

`mt_test` is the MT-3000 DSP accelerator partition, not NVIDIA CUDA. The node has
`/dev/mt0-3`, but no MT-3000 cross-compiler, runtime, headers or SDK. The project
also has no NVIDIA partition name. Therefore Tianhe cannot validate torch/CUDA
tools, and `BIOGENIUS_TIANHE_GPU_QUEUE=mt_test` must stay rejected.

## Required to continue

1. Upgrade the GCP billing account to paid.
2. Then create a V100 (P100 is unavailable) in `us-central1-a`:
   ```text
   n1-standard-8 + 1 x nvidia-tesla-v100
   common-cu129-ubuntu-2204-nvidia-580
   install-nvidia-driver=True
   ```
3. Build CUDA image, run:
   ```text
   nvidia-smi
   torch.cuda.is_available()
   7 GPU tool imports/smokes
   ```
4. Delete the VM and record the image ID/logs.
