from pathlib import Path

p = Path.home() / "biogenius-agent" / "biogenius-agent.env"
lines = p.read_text().splitlines()
out = []
for line in lines:
    if line.startswith("BIOGENIUS_SCRIPT_BULK_RNASEQ_FASTQ_V1="):
        out.append("BIOGENIUS_SCRIPT_BULK_RNASEQ_FASTQ_V1=/vol8/home/hnyy_lc/biogenius-agent/pipelines/submit_rna_seq.star.sh")
    elif line.startswith("REF_DIR="):
        out.append("REF_DIR=/vol8/home/hnyy_lc/zhisheng-test/ref")
    else:
        out.append(line)
if not any(l.startswith("REF_DIR=") for l in out):
    out.append("REF_DIR=/vol8/home/hnyy_lc/zhisheng-test/ref")
p.write_text("\n".join(out) + "\n")
print("--- updated env ---")
print(p.read_text())
