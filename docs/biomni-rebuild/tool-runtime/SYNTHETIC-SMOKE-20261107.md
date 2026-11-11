# Synthetic 224-tool smoke — 2026-11-07

Harness: `scripts/biomni-tool-smoke.py`
Image: `biogenius/biomni-tools:core-torch-20261106`
Network: disabled (`--network none`)
Timeout: 8 s per tool

## Result

```text
tools                 224
runnable_synthetic    114
blocked               110
validated               0
```

This is **not** the official execution ledger. The official ledger still has
3 synthetic calls with receipts and 0 validated.

## What the harness does

For every module/name in `tool-runtime-matrix.json`:

1. import `biomni.tool.<module>`
2. inspect the signature
3. create temporary scalar/file/list arguments from parameter names and annotations
4. call the function once in a disposable directory, network disabled
5. record the result, stdout, stderr and generated files

`runnable_synthetic` means: no exception and a non-empty result/stdout/file.
It does **not** mean the arguments were scientifically meaningful.

## Blocked reasons

```text
TypeError                 16
ModuleNotFoundError       36
ValueError                17
AttributeError            15
FileNotFoundError          6
NotADirectoryError         4
ConnectionError            4
OSError                    3
TimeoutError               2
UFuncTypeError             1
FileExistsError            1
URLError                   1
RuntimeError               1
KeyError                   1
ImageFileError             1
MissingPythonDependencyError 1
```

Most are generated-argument mismatches or packages intentionally absent from the
core-torch image (cobra, transformers, trackpy, etc.).

## By module

```text
database              39 ok /  1 blocked
pharmacology          11 / 14
molecular_biology     10 /  8
genomics               6 / 13
pathology              6 /  1
physiology             4 /  7
microbiology           4 /  8
biochemistry           3 /  3
bioengineering         3 /  4
biophysics             3 /  0
cancer_biology         3 /  3
genetics               3 /  6
glycoengineering       3 /  0
immunology             3 /  7
lab_automation         3 /  0
cell_biology           2 /  3
literature             2 /  6
protocols              2 /  2
support_tools          2 /  1
synthetic_biology      1 /  7
systems_biology        1 /  6
bioimaging             0 / 10
```

## Next

1. Replace generated args with per-tool fixtures for TypeError/ValueError/FileNotFound.
2. Use the full CPU image (not core-torch) so cobra/transformers/trackpy are present.
3. Promote only calls with an explicit expected-output assertion to `validated`.
```
