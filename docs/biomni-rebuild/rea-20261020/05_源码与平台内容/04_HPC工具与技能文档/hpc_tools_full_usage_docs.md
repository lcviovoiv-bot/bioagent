# AlphaFold v2 (id: alphafold-v2)

AlphaFold v2 predicts 3D protein structures from amino acid sequences with atomic accuracy. Supports monomers, homomers, and heteromers.

## Usage

```
CONTAINER ENVIRONMENT:
- Python: python3 (Python 3.8.16 with AlphaFold dependencies, available in PATH)
- AlphaFold script: /app/alphafold/run_alphafold.py
- Input files: /input (singular, NOT /inputs)
- Output directory: /output (singular, NOT /outputs)
- Writable temp space: /tmp (use for ad-hoc FASTA generation if needed)
- Reference databases: /mnt/fsx/dbs/alphafold2/ (read-only, precomputed MSA and template databases)
- Environment variable: $JOB_ID is automatically set (use for unique file naming if needed)

COMMON ERRORS TO AVOID:
- There is NO bare `alphafold` binary in PATH. ALWAYS invoke as:
    python3 /app/alphafold/run_alphafold.py ...
  Plain `alphafold ...` will fail with "sh: 1: alphafold: not found".
- Relaxation runs on CPU; the server enforces `--use_gpu_relax=false`.
- For `--model_preset=monomer`, `--pdb70_database_path` is REQUIRED. Omitting it
  fails with "pdb70_database_path must be set when running with --model_preset=monomer".
- Always pass file paths to FASTA inputs, not just filenames. Use /input/<file>.fasta
  for uploaded inputs, or create a file under /tmp/ first if you build the FASTA inline.

DATABASE PATHS (available on FSx — uncompressed on disk, no .gz suffix):
- UniRef90:   /mnt/fsx/dbs/alphafold2/uniref90/uniref90.fasta
- MGnify:     /mnt/fsx/dbs/alphafold2/mgnify/mgy_clusters_2022_05.fa
- Small BFD (reduced_dbs): /mnt/fsx/dbs/alphafold2/small_bfd/bfd-first_non_consensus_sequences.fasta
- Full BFD (full_dbs):     /mnt/fsx/dbs/alphafold2/bfd/bfd_metaclust_clu_complete_id30_c90_final_seq.sorted_opt
- PDB70 (monomer only):    /mnt/fsx/dbs/alphafold2/pdb70/pdb70
- PDB seqres (multimer):   /mnt/fsx/dbs/alphafold2/pdb_seqres/pdb_seqres.txt
- UniProt (multimer):      /mnt/fsx/dbs/alphafold2/uniprot/uniprot.fasta
- Template mmCIFs:         /mnt/fsx/dbs/alphafold2/pdb_mmcif/mmcif_files
- Obsolete PDBs:           /mnt/fsx/dbs/alphafold2/pdb_mmcif/obsolete.dat
- Model params:            /mnt/fsx/dbs/alphafold2/params/
NOTE: Do NOT append ".gz" to these paths -- the databases are stored
decompressed on FSx. Using a ".gz" suffix fails with
"Could not find Jackhmmer database ...".

RUNNING ALPHAFOLD (recommended for testing - uses reduced_dbs):
Create FASTA in /tmp, run prediction, output to /tmp:

echo ">test_protein" > /tmp/input.fasta && echo "MKFLKFSLLTAVLLSVVFAFSSCGDDDDTGYLPPSQAIQDLLKRMKV" >> /tmp/input.fasta && python3 /app/alphafold/run_alphafold.py   --fasta_paths=/tmp/input.fasta   --output_dir=/tmp/af_output   --data_dir=/mnt/fsx/dbs/alphafold2   --uniref90_database_path=/mnt/fsx/dbs/alphafold2/uniref90/uniref90.fasta   --mgnify_database_path=/mnt/fsx/dbs/alphafold2/mgnify/mgy_clusters_2022_05.fa   --small_bfd_database_path=/mnt/fsx/dbs/alphafold2/small_bfd/bfd-first_non_consensus_sequences.fasta   --pdb70_database_path=/mnt/fsx/dbs/alphafold2/pdb70/pdb70   --template_mmcif_dir=/mnt/fsx/dbs/alphafold2/pdb_mmcif/mmcif_files   --obsolete_pdbs_path=/mnt/fsx/dbs/alphafold2/pdb_mmcif/obsolete.dat   --max_template_date=2024-01-01   --model_preset=monomer   --db_preset=reduced_dbs   --use_gpu_relax=false

KEY PARAMETERS:
--fasta_paths: Input FASTA file path (create in /tmp)
--output_dir: Output directory (use /tmp for testing)
--data_dir: Base path for databases (/mnt/fsx/dbs/alphafold2)
--db_preset: reduced_dbs (RECOMMENDED for testing: uses small_bfd, faster) | full_dbs (uses full BFD, slower)
--model_preset: monomer | monomer_ptm | monomer_casp14 | multimer
--use_gpu_relax: false (REQUIRED - no GPU available currently)
--max_template_date: YYYY-MM-DD format (prevents data leakage)

IMPORTANT - MULTIMER MODE:
When using --model_preset=multimer, you MUST NOT include --pdb70_database_path (it is incompatible with multimer).
Instead, multimer requires these additional flags:
  --pdb_seqres_database_path=/mnt/fsx/dbs/alphafold2/pdb_seqres/pdb_seqres.txt
  --uniprot_database_path=/mnt/fsx/dbs/alphafold2/uniprot/uniprot.fasta
The --pdb70_database_path flag is ONLY for monomer presets.

FASTA FORMAT:
Monomer:
>sequence_name
MKFLKFSLLTAVLLSVVFAFSSCGDDDDTGYLPPSQAIQDLLKRMKV

Homomer (3 copies):
>sequence_1
<SEQUENCE>
>sequence_2
<SEQUENCE>
>sequence_3
<SEQUENCE>

Heteromer (2xA + 3xB):
>sequence_1
<SEQUENCE_A>
>sequence_2
<SEQUENCE_A>
>sequence_3
<SEQUENCE_B>
>sequence_4
<SEQUENCE_B>
>sequence_5
<SEQUENCE_B>

OUTPUT FILES (in /output/<target_name>/):
- ranked_0.pdb to ranked_4.pdb: Structures ranked by pLDDT confidence (0=best)
- relaxed_model_*.pdb: Amber-relaxed structures
- unrelaxed_model_*.pdb: Raw model predictions
- result_model_*.pkl: Full outputs (pLDDT scores, distograms, predicted aligned errors)
- ranking_debug.json: Ranking metrics
- features.pkl: Input features
- timings.json: Runtime stats
- msas/: Multiple sequence alignment files

RUNTIME (A100 GPU, 3 recycles):
100aa: 5s | 500aa: 29s | 1000aa: 96s | 2000aa: 450s | 5000aa: 18,824s

CONFIDENCE METRICS:
- pLDDT: 0-100 per-residue confidence (stored in PDB B-factor field)
- pTM: Predicted TM-score for domain packing (pTM models only)
- PAE: Predicted aligned error matrix
```

# Bakta (id: bakta)

Rapid and standardized annotation of bacterial genomes and plasmids with comprehensive functional annotation, modern replacement for Prokka with better accuracy and consistent nomenclature.

## Usage

```
Bakta - Rapid Bacterial Genome Annotation

CONTAINER ENVIRONMENT:
- Command: bakta (in PATH)
- Input files: /input (FASTA genome sequences)
- Output files: /output (annotation results)
- Database: /mnt/fsx/dbs/bakta/db-light (1.3 GB light database)

DATABASE SETUP:
Bakta requires a database. The light database (~1.3GB) is pre-mounted on FSx.
Full database (~60GB) provides more comprehensive annotations.

MAIN COMMAND:
bakta /input/genome.fasta   --db /mnt/fsx/dbs/bakta/db-light   --output /output   --prefix PREFIX   --force

IMPORTANT: Always pass --force. The container's /output directory is pre-created
and Bakta refuses to write into an existing directory without it.

REQUIRED PARAMETERS:
input.fasta         Input FASTA file (genome/plasmid)
--db PATH           Database path
--output DIR        Output directory
--prefix STR        Output file prefix

ORGANISM OPTIONS:
--genus STR         Genus name
--species STR       Species name
--strain STR        Strain name
--plasmid STR       Plasmid name (enables plasmid-specific features)
--locus STR         Locus prefix [default: contig]
--locus-tag STR     Locus tag prefix [default: auto-generated]

ANNOTATION OPTIONS:
--proteins FILE     Trusted proteins for annotation priority
--prodigal-tf FILE  Prodigal training file for gene prediction
--translation-table N  Translation table [default: 11]
--gram +/-/?        Gram type for signal peptide prediction
--complete          Complete genome (no truncated genes at edges)
--replicons FILE    Replicon info table (type, topology, name)

COMPUTATION OPTIONS:
--threads N         Number of threads [default: 1]
--keep-contig-headers  Keep original contig headers
--skip-trna         Skip tRNA detection
--skip-tmrna        Skip tmRNA detection
--skip-rrna         Skip rRNA detection
--skip-ncrna        Skip ncRNA detection
--skip-ncrna-region Skip ncRNA region detection
--skip-crispr       Skip CRISPR detection
--skip-cds          Skip CDS prediction
--skip-sorf         Skip sORF detection
--skip-gap          Skip gap detection
--skip-ori          Skip oriC/V/T detection
--skip-plot         Skip plot generation

OUTPUT OPTIONS:
--force             Overwrite existing output
--min-contig-length N  Minimum contig length [default: 1]

INPUT FORMATS:
- FASTA nucleotide (.fa, .fasta, .fna)
- Gzip compressed supported (.gz)

OUTPUT FILES:
.gff3       GFF3 annotation file
.gbff       GenBank format
.embl       EMBL format
.fna        Nucleotide sequences
.faa        Protein sequences
.ffn        Feature nucleotide sequences
.hypotheticals.faa  Hypothetical proteins
.hypotheticals.tsv  Hypothetical proteins info
.tsv        Tab-separated feature table
.txt        Summary statistics
.json       Machine-readable annotation
.png        Circular genome plot (if not skipped)

RUNTIME ESTIMATES (4 threads):
- Bacterial genome (~5 Mbp): 5-10 minutes
- Large genome (~10 Mbp): 10-20 minutes

EXAMPLE - Basic Annotation:
bakta /input/genome.fasta   --db /mnt/fsx/dbs/bakta/db-light   --output /output   --prefix mygenome   --threads 4   --force

EXAMPLE - With Organism Info:
bakta /input/genome.fasta   --db /mnt/fsx/dbs/bakta/db-light   --output /output   --prefix ecoli   --genus Escherichia   --species coli   --strain K-12   --gram -   --threads 4   --force

EXAMPLE - Complete Genome:
bakta /input/complete_genome.fasta   --db /mnt/fsx/dbs/bakta/db-light   --output /output   --prefix complete   --complete   --threads 4   --force

EXAMPLE - Plasmid Annotation:
bakta /input/plasmid.fasta   --db /mnt/fsx/dbs/bakta/db-light   --output /output   --prefix plasmid   --plasmid pXYZ   --threads 4   --force

BAKTA vs PROKKA:
- Better UniProt/UniRef integration
- Consistent INSDC-compliant naming
- More comprehensive functional annotation
- Active development and updates
- Handles plasmids better
```

# BCFtools (id: bcftools)

Comprehensive toolkit for variant calling and manipulating VCF/BCF files including filtering, merging, querying, and format conversion.

## Usage

```
BCFtools - VCF/BCF Manipulation Toolkit

CONTAINER ENVIRONMENT:
- Executable: bcftools (in PATH)
- Version: 1.22
- Compiled with: libdeflate, GSL, Perl filters
- Plugins: polysomy, counts, and standard plugins enabled
- Input files: /input (VCF/BCF files, BAM for calling)
- Output files: /output (VCF/BCF results)
- Working directory: /data

MAIN SUBCOMMANDS:

1. VARIANT CALLING:
   bcftools mpileup -f ref.fa input.bam | bcftools call -mv -o output.vcf

2. VIEW/FILTER:
   bcftools view [OPTIONS] input.vcf
   bcftools filter -i 'QUAL>30 && DP>10' input.vcf

3. QUERY:
   bcftools query -f '%CHROM	%POS	%REF	%ALT
' input.vcf

4. MERGE:
   bcftools merge sample1.vcf.gz sample2.vcf.gz -o merged.vcf.gz

5. STATS:
   bcftools stats input.vcf > stats.txt

6. CONCAT:
   bcftools concat chr1.vcf.gz chr2.vcf.gz -o combined.vcf.gz

7. ANNOTATE:
   bcftools annotate -a annotations.bed.gz -c CHROM,FROM,TO,TAG input.vcf

8. NORM:
   bcftools norm -f ref.fa -m -any input.vcf -o normalized.vcf

KEY PARAMETERS:

View/Filter:
  -i, --include EXPR    Include sites matching expression
  -e, --exclude EXPR    Exclude sites matching expression
  -r, --regions CHR:S-E Restrict to regions
  -R, --regions-file F  Regions from BED file
  -s, --samples LIST    Sample selection
  -v, --types TYPE      snps,indels,mnps,other
  -O, --output-type     b|u|z|v (BCF/uBCF/gzVCF/VCF)

Mpileup (for calling):
  -f, --fasta-ref FILE  Reference FASTA
  -A                    Count anomalous read pairs
  -B                    Disable BAQ computation
  -d, --max-depth INT   Max depth per sample (default: 250)
  -Q, --min-BQ INT      Min base quality (default: 13)
  -q, --min-MQ INT      Min mapping quality (default: 0)

Call:
  -m                    Multiallelic caller
  -v                    Output variant sites only
  -c                    Consensus caller (legacy)
  -p, --pval-threshold  P-value threshold (default: 0.5)
  --ploidy INT          Sample ploidy (default: 2)

FILTER EXPRESSIONS:
  QUAL>30               Quality score filter
  DP>10                 Depth filter
  AF>0.05               Allele frequency filter
  INFO/DP>100           INFO field filter
  FORMAT/GT="0/1"       Genotype filter
  TYPE="snp"            Variant type filter
  FILTER="PASS"         Filter status

INPUT/OUTPUT FORMATS:
- VCF: Text format (.vcf)
- BCF: Binary format (.bcf)
- Compressed: .vcf.gz, .bcf (with tabix/csi index)
- Supports S3 and GCS URLs directly

EXAMPLE COMMANDS:

# Variant calling from BAM
bcftools mpileup -A -d 200 -B -Q 0 -f /input/reference.fasta /input/sample.bam |   bcftools call -mv -Oz -o /output/variants.vcf.gz

# Filter variants
bcftools filter -i 'QUAL>30 && DP>10 && AF>0.05' /input/variants.vcf > /output/filtered.vcf

# Extract specific fields
bcftools query -f '%CHROM	%POS	%REF	%ALT	%QUAL
' /input/variants.vcf > /output/summary.tsv

# Merge multiple samples
bcftools merge /input/sample1.vcf.gz /input/sample2.vcf.gz -Oz -o /output/merged.vcf.gz

# Normalize variants
bcftools norm -f /input/reference.fasta -m -any /input/variants.vcf -Oz -o /output/normalized.vcf.gz

# Calculate statistics
bcftools stats /input/variants.vcf > /output/vcf_stats.txt

# Subset samples
bcftools view -s sample1,sample2 /input/cohort.vcf > /output/subset.vcf

# Index VCF file
bcftools index -t /output/variants.vcf.gz

# Consensus sequence
bcftools consensus -f /input/reference.fasta /input/variants.vcf.gz > /output/consensus.fasta

# Intersect VCF files
bcftools isec -p /output/isec_dir /input/calls1.vcf.gz /input/calls2.vcf.gz

RUNTIME ESTIMATES:
- Most operations: seconds to minutes
- Variant calling (WGS, 30x): 2-4 hours
- Merging large cohorts: 10-30 minutes

NOTES:
- Use -Oz for compressed output
- Always index output files for downstream tools
- Supports cloud URLs (S3, GCS) directly
- Perl filters enabled for complex expressions
```

# Boltz-2 - Biomolecular Structure Prediction (id: boltz-2)

State-of-the-art foundation model for predicting structures of proteins, nucleic acids, small molecules, and their complexes with high accuracy.

## Usage

```
Boltz-2 - Biomolecular Structure Prediction

CONTAINER ENVIRONMENT:
- Command: boltz predict
- Input files: /input (YAML specification files) -- SINGULAR, no trailing "s"
- Output files: /output (predicted structures and confidence scores) -- SINGULAR
- Model cache: /mnt/fsx/dbs/boltz/cache (pre-downloaded models on FSx)

IMPORTANT - PATHS: Always use /input and /output (singular). Using /inputs or
/outputs will fail with "Invalid value for 'DATA': Path '/inputs/input.yaml'
does not exist." because no such directories exist in the container.

MANAGED MSA:
- Keep --use_msa_server to generate alignments through Phylo's shared MSA server.
- The HPC API supplies a job-specific URL through Boltz's native --msa_server_url option after rollout. No MSA credential is required.
- Never put passwords or API keys in commands. Do not fall back to public ColabFold.
- If managed MSA is unavailable, report the failure; supplied alignment files remain supported.

CAPABILITIES:
- Proteins (single and multi-chain)
- Nucleic acids (DNA and RNA)
- Small molecules (via SMILES)
- Protein-protein complexes
- Protein-ligand interactions
- Protein-nucleic acid complexes

INPUT FORMAT:
YAML file with version and sequences:

version: 1
sequences:
  - protein:
      id: A
      sequence: MKFLKFSLLTAVLLSVVFAFSSCGDDDDTGYLPPSQAIQDLLKRMKV

Or with ligands:

version: 1
sequences:
  - protein:
      id: A
      sequence: MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQAPILSRVGDGTQDNLSGAEKAVQVKVKALPDAQFEVVHSLAKWKRQTLGQHDFSAGEGLYTHMKALRPDEDRLSPLHSVYVDQWDWERVMGDGERQFSTLKSTVEAIWAGIKATEAAVSEEFGLAPFLPDQIHFVHSQELLSRYPDLDAKGRERAIAKDLGAVFLVGIGGKLSDGHRHDVRAPDYDDWSTPSELGHAGLNGDILVWNPVLEDAFELSSMGIRVDADTLKHQLALTGDEDRLELEWHQALLRGEMPQTIGGGIGQSRLTMLLLQLPHIGQVQAGVWPAAVRESVPSLL
  - ligand:
      id: B
      smiles: "CC(=O)Oc1ccccc1C(=O)O"

MAIN COMMAND:
HF_HUB_OFFLINE=1 boltz predict /input/input.yaml --out_dir /output --cache /mnt/fsx/dbs/boltz/cache --num_workers 0 --use_msa_server --no_kernels

KEY PARAMETERS:
--use_msa_server: Use MSA generation (REQUIRED for protein sequences - omitting causes "Missing MSA's" error)
--devices: GPU device IDs (default: 0)
--num_workers: Number of data loading workers. MUST be set to 0 to prevent worker OOM crashes.
--accelerator: Accelerator type (default: gpu)
--cache: Cache directory for model weights
--no_kernels: Disable the custom Triton/cuequivariance CUDA kernels and use PyTorch-native triangle attention/multiplication. REQUIRED on this environment's GPUs (L4/L40S, Ada/sm_89): the optimized kernels segfault at the first inference step on Ada hardware. Confirmed by controlled test — identical protein-ligand input segfaults without the flag and completes cleanly with it (complex pLDDT 0.95). See jwohlwend/boltz issues #315/#391/#452.

IMPORTANT: Always use --num_workers 0 in every command to prevent DataLoader worker subprocess OOM crashes.
IMPORTANT: Always use --use_msa_server for protein sequences. Without it, Boltz-2 will fail with "Missing MSA's in input and --use_msa_server flag not set".
IMPORTANT: Always use --no_kernels on this environment. Without it Boltz-2 segfaults (exit 139) at the first GPU inference step on the L4/L40S (Ada sm_89) GPUs. Tradeoff: PyTorch-native ops are slower and use somewhat more VRAM, but produce equivalent results (per boltz #391, RMSD/confidence match with and without the kernels).

OUTPUT FILES:
- predictions/
  - [input_name]/
    - [input_name]_model_0.cif: Predicted structure
    - [input_name]_confidence_0.json: Confidence scores
    - [input_name]_summary.json: Summary metrics

CONFIDENCE METRICS:
- pLDDT: Per-residue confidence (0-100)
- pTM: Predicted TM-score (0-1)
- pAE: Predicted aligned error matrix

NOTES:
- Requires GPU with bfloat16 support (L4, L40S, A10G, A100, H100)
- Models (~6GB) pre-cached on FSx at /mnt/fsx/dbs/boltz/cache
- Use HF_HUB_OFFLINE=1 to prevent model re-downloads
- State-of-the-art performance on PoseBusters benchmark

EXAMPLE COMMANDS:

# Predict protein structure
cat > /input/input.yaml <<'EOF'
version: 1
sequences:
  - protein:
      id: A
      sequence: MKFLKFSLLTAVLLSVVFAFSSCGDDDDTGYLPPSQAIQDLLKRMKV
EOF

HF_HUB_OFFLINE=1 boltz predict /input/input.yaml --out_dir /output --cache /mnt/fsx/dbs/boltz/cache --num_workers 0 --use_msa_server --no_kernels

# Multi-chain protein complex
cat > /input/complex.yaml <<'EOF'
version: 1
sequences:
  - protein:
      id: A
      sequence: MKFLKFSLLTAVLLSVVFAFSSCGDDDDTGYLPPSQAIQDLLKRMKV
  - protein:
      id: B
      sequence: MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQAPILSRVGDGTQD
EOF

HF_HUB_OFFLINE=1 boltz predict /input/complex.yaml --out_dir /output --cache /mnt/fsx/dbs/boltz/cache --num_workers 0 --use_msa_server --no_kernels
```

# BoltzGen - Universal Binder Design (id: boltzgen)

State-of-the-art generative model for designing protein and peptide binders against diverse molecular targets including proteins, peptides, small molecules, DNA, and RNA.

## Usage

```
BoltzGen - Universal Binder Design

CONTAINER ENVIRONMENT:
- Command: boltzgen run, boltzgen check, boltzgen configure, boltzgen execute, boltzgen merge
- Input files: /input (YAML design specification files)
- Output files: /output (designed structures and metrics)
- Model cache: /mnt/fsx/dbs/boltzgen/cache (pre-downloaded models on FSx)
  - datasets--boltzgen--inference-data/
  - models--boltzgen--boltzgen-1/

CAPABILITIES:
- Design proteins to bind proteins or peptides (protein-anything protocol)
- Design peptides to bind proteins (peptide-anything protocol)
- Design proteins to bind small molecules (protein-small_molecule protocol)
- Design antibody CDRs (antibody-anything protocol)
- Design nanobody CDRs (nanobody-anything protocol)

PIPELINE STEPS:
1. design - Generate candidates using diffusion model
2. inverse_folding - Redesign sequences using inverse folding model
3. folding - Re-fold binders with targets using Boltz-2
4. design_folding - Re-fold binders alone (protein protocols only)
5. affinity - Predict binding affinity (small molecule protocols only)
6. analysis - Analyze folded structures with quality metrics
7. filtering - Filter and rank designs by quality and diversity

MAIN COMMANDS:

# Basic binder design (10,000 designs, 60 final)
boltzgen run /input/design_spec.yaml   --output /output   --protocol protein-anything   --num_designs 10000   --budget 60   --num_workers 0   --cache /mnt/fsx/dbs/boltzgen/cache

# Quick test run (50 designs, 5 final)
boltzgen run /input/design_spec.yaml   --output /output   --protocol protein-anything   --num_designs 50   --budget 5   --num_workers 0   --cache /mnt/fsx/dbs/boltzgen/cache

# Check design specification (validate YAML)
boltzgen check /input/design_spec.yaml

# Run only specific steps (e.g., rerun filtering)
boltzgen run /input/design_spec.yaml   --output /output   --protocol protein-anything   --steps filtering   --budget 60   --refolding_rmsd_threshold 3.0   --num_workers 0   --cache /mnt/fsx/dbs/boltzgen/cache

PROTOCOLS:
- protein-anything: Design proteins to bind proteins/peptides (includes design folding)
- peptide-anything: Design peptides to bind proteins (no Cys, no design folding)
- protein-small_molecule: Design proteins to bind small molecules (includes affinity prediction)
- antibody-anything: Design antibody CDRs (no Cys, no design folding)
- nanobody-anything: Design nanobody CDRs (same as antibody-anything)

DESIGN SPECIFICATION YAML FORMAT:

# Simple protein design against a target
entities:
  - protein:
      id: B
      sequence: 80..140  # Design 80-140 residue binder
  - file:
      path: target.cif
      include:
        - chain:
            id: A

# With binding site specification
entities:
  - protein:
      id: B
      sequence: 80..140
  - file:
      path: target.cif
      include:
        - chain:
            id: A
      binding_types:
        - chain:
            id: A
            binding: 5..7,13  # Residues to bind

# Peptide design with staple
entities:
  - protein:
      id: R
      sequence: 3..5C6C3  # Peptide with Cys for staple
  - ligand:
      id: Q
      ccd: WHL  # Staple ligand
  - file:
      path: target.cif

constraints:
  - bond:
      atom1: [R, 4, SG]
      atom2: [Q, 1, CK]
  - bond:
      atom1: [R, 11, SG]
      atom2: [Q, 1, CH]

IMPORTANT NOTES:
- All residue indices in YAML are 1-indexed using label_asym_id (not auth_asym_id)
- File paths in YAML are relative to the YAML file location
- Use boltzgen check to validate and visualize your design spec
- For interrupted runs, use --reuse to continue without losing progress
- ALWAYS pass --num_workers 0. BoltzGen's DataLoaders default to multiple worker
  processes that exhaust the GPU container's small /dev/shm and crash the job
  with a bus error ("DataLoader worker ... killed by signal: Bus error"). Setting
  0 uses single-process loading (negligible cost on GPU-bound design).

KEY PARAMETERS:
--protocol: Design protocol (protein-anything, peptide-anything, etc.)
--num_designs: Number of intermediate designs (10,000-60,000 recommended)
--budget: Number of final diversity-optimized designs
--steps: Run only specific pipeline steps
--reuse: Resume interrupted runs
--cache: Model cache directory
--devices: Number of GPUs to use
--num_workers: Number of DataLoader worker processes. MUST be 0 to prevent worker bus-error/OOM crashes on this environment.
--alpha: Quality vs diversity trade-off (0=quality, 1=diversity)
--refolding_rmsd_threshold: RMSD threshold for filtering

FILTERING PARAMETERS:
--filter_biased: Remove amino acid composition outliers (default: true)
--metrics_override: Per-metric weights (e.g., plip_hbonds_refolded=4)
--additional_filters: Extra filters (e.g., 'ALA_fraction<0.3')
--size_buckets: Size constraints (e.g., 10-20:5 20-30:10)

OUTPUT STRUCTURE:
/output/
├── config/, steps.yaml          # Configuration
├── intermediate_designs/        # Raw designs (CIF + NPZ)
├── intermediate_designs_inverse_folded/
│   ├── *.cif, *.npz            # After inverse folding
│   ├── refold_cif/             # Refolded complexes
│   └── refold_design_cif/      # Refolded binders only
├── final_ranked_designs/
│   ├── intermediate_ranked_N_designs/  # Top-N quality
│   ├── final_budget_designs/           # Quality + diversity
│   ├── all_designs_metrics.csv
│   ├── final_designs_metrics.csv
│   └── results_overview.pdf

TYPICAL WORKFLOWS:

# 1. Pilot run (validate setup)
boltzgen run /input/design.yaml --output /output --protocol protein-anything --num_designs 50 --budget 5 --num_workers 0 --cache /mnt/fsx/dbs/boltzgen/cache

# 2. Full campaign
boltzgen run /input/design.yaml --output /output --protocol protein-anything --num_designs 30000 --budget 100 --num_workers 0 --cache /mnt/fsx/dbs/boltzgen/cache

# 3. Tune filtering (fast, ~15s)
boltzgen run /input/design.yaml --output /output --protocol protein-anything --steps filtering --budget 60 --alpha 0.05 --refolding_rmsd_threshold 2.5 --num_workers 0 --cache /mnt/fsx/dbs/boltzgen/cache
```

# Canu (id: canu)

Long-read genome assembler designed for high-noise PacBio and Oxford Nanopore data using overlap-layout-consensus approach. Note: END OF LIFE - consider Flye, Hifiasm, or Verkko for new projects.

## Usage

```
Canu - Long-Read Genome Assembler

CONTAINER ENVIRONMENT:
- Command: canu
- Input files: /input (FASTQ/FASTA long reads)
- Output files: /output (assembled contigs)

NOTE: Canu reached END OF LIFE (~2021). For new projects, consider:
- Flye (general purpose)
- Hifiasm (HiFi reads)
- Verkko (T2T hybrid assembly)

MAIN COMMAND:
canu -p prefix -d /output genomeSize=5m -pacbio /input/reads.fastq

REQUIRED PARAMETERS:
-p              Output file prefix
-d              Working directory
genomeSize=     Approximate genome size (e.g., 4.8m, 3g)

TECHNOLOGY FLAGS (choose one):
-pacbio         PacBio CLR reads
-pacbio-hifi    PacBio HiFi reads (HiCanu mode)
-nanopore       Oxford Nanopore reads

KEY PARAMETERS:
minReadLength=     Minimum read length (default: 1000)
maxInputCoverage=  Downsample to coverage
corOutCoverage=    Coverage target for correction (default: 40)
maxMemory=         Memory limit in GB
maxThreads=        Thread limit
useGrid=           Grid computing (true/false/remote)

PIPELINE STAGES:
-correct        Run only error correction
-trim           Run only trimming
(no flag)       Run full assembly

INPUT FORMATS:
- FASTA or FASTQ (gzip, bzip2, xz compressed supported)
- .zip files NOT supported

OUTPUT FILES:
- prefix.contigs.fasta    Final assembled contigs
- prefix.unitigs.fasta    Unitigs split at alternate paths
- prefix.unitigs.gfa      Assembly graph (GFA format)
- prefix.unassembled.fasta Unassembled sequences
- prefix.correctedReads.fasta.gz (if saveReads enabled)

MEMORY REQUIREMENTS:
- Bacterial (~5 Mb): 8 GB minimum
- Mammalian (~3 Gb): 64 GB minimum, 500+ GB recommended
- Grid environment strongly recommended for large genomes

RUNTIME:
- E. coli (8 cores): ~1 hour
- Mammalian: 10,000-25,000 CPU hours

EXAMPLE - Bacterial PacBio CLR:
canu -p ecoli -d /output   genomeSize=4.8m   -pacbio /input/pacbio.fastq

EXAMPLE - Bacterial Nanopore:
canu -p ecoli -d /output   genomeSize=4.8m   maxInputCoverage=100   -nanopore /input/nanopore.fastq

EXAMPLE - PacBio HiFi (HiCanu):
canu -p asm -d /output   genomeSize=4.8m   -pacbio-hifi /input/hifi.fastq

EXAMPLE - Low Coverage (20x):
canu -p asm -d /output   genomeSize=12.1m   correctedErrorRate=0.105   -pacbio /input/reads.fastq.gz
```

# CellBender (id: cellbender)

Deep learning tool that removes ambient RNA contamination and barcode-swapped reads from droplet-based single-cell RNA-seq data using variational autoencoders, outputting background-corrected count matrices and cell probability estimates.

## Usage

```
CellBender - Ambient RNA Removal for scRNA-seq

CONTAINER ENVIRONMENT:
- Command: cellbender (in PATH)
- Input files: /input (unfiltered count matrices)
- Output files: /output (corrected count matrices)
- GPU: Required for practical runtimes (CUDA-enabled)

MAIN COMMAND:
cellbender remove-background \
  --cuda \
  --input /input/raw_feature_bc_matrix.h5 \
  --output /output/cellbender_output.h5 \
  --expected-cells 10000 \
  --total-droplets-included 25000 \
  --epochs 150

IMPORTANT: Input must be UNFILTERED (raw) counts including empty droplets.
Do NOT use filtered matrices - CellBender needs empty droplets to learn
the ambient RNA profile.

INPUT FORMATS:
- CellRanger v2/v3 HDF5: raw_feature_bc_matrix.h5
- CellRanger directory: raw_feature_bc_matrix/ (contains matrix.mtx.gz)
- AnnData: .h5ad file
- Loom: .loom file
- Drop-seq DGE: .txt or .txt.gz
- BD Rhapsody: .csv or .csv.gz

BASIC USAGE EXAMPLES:

1. Standard 10x Genomics (auto-detect cells):
cellbender remove-background \
  --cuda \
  --input /input/raw_feature_bc_matrix.h5 \
  --output /output/output.h5

2. With cell count estimate (~10K cells):
cellbender remove-background \
  --cuda \
  --input /input/raw_feature_bc_matrix.h5 \
  --output /output/output.h5 \
  --expected-cells 10000 \
  --total-droplets-included 25000 \
  --epochs 150

3. Conservative filtering (fewer false positives):
cellbender remove-background \
  --cuda \
  --input /input/raw_feature_bc_matrix.h5 \
  --output /output/output.h5 \
  --expected-cells 10000 \
  --total-droplets-included 25000 \
  --fpr 0.01 \
  --epochs 150

4. Aggressive filtering (more ambient removal):
cellbender remove-background \
  --cuda \
  --input /input/raw_feature_bc_matrix.h5 \
  --output /output/output.h5 \
  --expected-cells 10000 \
  --total-droplets-included 25000 \
  --fpr 0.1 \
  --epochs 150

5. Lower GPU memory usage:
cellbender remove-background \
  --cuda \
  --input /input/raw_feature_bc_matrix.h5 \
  --output /output/output.h5 \
  --expected-cells 10000 \
  --total-droplets-included 25000 \
  --posterior-batch-size 64 \
  --epochs 150

KEY PARAMETERS:
--cuda                        Use GPU acceleration (highly recommended)
--input FILE                  Input count matrix (required)
--output FILE                 Output file path (required)
--expected-cells INT          Rough estimate of cell count (optional)
--total-droplets-included INT Number of barcodes to analyze (15K-30K typical)
--epochs INT                  Training epochs (default: 150, max: 300)

FILTERING PARAMETERS:
--fpr FLOAT                   False positive rate target (default: 0.01)
                              0.01 = conservative, 0.05-0.1 = aggressive
--low-count-threshold INT     Min UMI count (default: 5)

ADVANCED PARAMETERS:
--learning-rate FLOAT         Adam optimizer LR (default: 1e-4)
--z-dim INT                   Latent dimension (default: 64)
--posterior-batch-size INT    Batch size for posterior (default: 128)
--model STR                   Model type: full, ambient, simple, naive

OUTPUT FILES:
output.h5                     Main output with corrected counts
output_filtered.h5            Filtered (>50% cell probability)
output_cell_barcodes.csv      Cell barcode list
output_metrics.csv            QC metrics
output.pdf or output.html     Diagnostic plots

INTERPRETING OUTPUT:
- Cell probability >0.5: Likely a real cell
- Low probabilities with some UMIs: Empty droplets with ambient RNA
- Corrected counts: Background-subtracted expression

RUNTIME (GPU):
- 3K cells: ~30 minutes
- 10K cells: ~1 hour
- 30K cells: ~2-3 hours

RUNTIME (CPU only):
- NOT RECOMMENDED: 10+ hours for most datasets

MEMORY REQUIREMENTS:
- GPU: Depends on GPU type (A10G has 24GB)
- CPU: 16-32 GB depending on dataset size
```

# Cellpose (id: cellpose)

Deep learning cell and nucleus segmentation algorithm that generalizes across diverse microscopy images using flow-based representations for accurate instance segmentation.

## Usage

```
Cellpose - Deep Learning Cell Segmentation

CONTAINER ENVIRONMENT:
- Command: cellpose (CLI) or python -m cellpose
- Input files: /input (microscopy images)
- Output files: /output (segmentation masks)
- Models: Built-in (cyto, cyto2, cyto3, nuclei)

BUILT-IN MODELS:
- cyto: Cytoplasm segmentation (general purpose)
- cyto2: Improved generalization
- cyto3: Latest with image restoration
- nuclei: Nucleus-specific segmentation

MAIN COMMAND:
cellpose   --dir /input   --pretrained_model cyto2   --chan 0   --diameter 30   --use_gpu   --save_png   --savedir /output

KEY PARAMETERS:
--dir: Input directory with images
--pretrained_model: Model (cyto, cyto2, cyto3, nuclei)
--chan: Channel for segmentation (0=grayscale, 1=red, 2=green, 3=blue)
--chan2: Secondary channel (optional, for cyto models)
--diameter: Expected cell diameter in pixels (0=auto-detect)
--use_gpu: Enable GPU acceleration
--flow_threshold: Segmentation confidence (0.0-1.0, default: 0.4)
--cellprob_threshold: Cell probability cutoff (default: 0.0)

OUTPUT OPTIONS:
--save_png: Save PNG masks
--save_tif: Save TIF masks
--save_npy: Save NPY arrays (includes flows)
--save_txt: Save ROI outlines
--savedir: Output directory

INPUT FORMATS:
- PNG, TIFF, JPG (single images)
- Multi-channel TIFF stacks
- Z-stacks (use --do_3D)

OUTPUT FILES:
- *_seg.npy: Segmentation data (masks, flows, styles)
- *_cp_masks.png: Integer-labeled mask image
- *_cp_outlines.txt: Cell boundary coordinates

CHANNEL SELECTION:
For fluorescence microscopy:
--chan 2 --chan2 3  Cytoplasm=green, Nucleus=blue
--chan 1 --chan2 3  Cytoplasm=red, Nucleus=blue

For brightfield/phase:
--chan 0  Grayscale

EXAMPLE COMMANDS:

# Basic cytoplasm segmentation
cellpose --dir /input --pretrained_model cyto2   --diameter 30 --use_gpu --save_png --savedir /output

# Nucleus segmentation
cellpose --dir /input --pretrained_model nuclei   --diameter 20 --use_gpu --save_png --savedir /output

# Two-channel (cytoplasm + nucleus)
cellpose --dir /input --pretrained_model cyto2   --chan 2 --chan2 3 --diameter 40   --use_gpu --save_png --savedir /output

# 3D segmentation (Z-stacks)
cellpose --dir /input --pretrained_model cyto2   --do_3D --diameter 30 --use_gpu --savedir /output

# Auto-detect diameter
cellpose --dir /input --pretrained_model cyto2   --diameter 0 --use_gpu --save_png --savedir /output

RUNTIME (per image, GPU):
- 512x512: 1-2 seconds
- 1024x1024: 3-5 seconds
- 2048x2048: 10-20 seconds
- 3D stacks: 1-5 minutes

TEST DATA (Cellpose demo images):
- ZIP: https://www.cellpose.org/static/images/demo_images.zip (3.3 MB, 23 images)
- Note: Unzip creates demo_images/ subdirectory

NOTES:
- Diameter estimation: Set --diameter 0 for auto-detection
- GPU provides 10-50x speedup over CPU
- For batch processing, place all images in /input
- Supports .png, .tif, .tiff, .jpg, .jpeg
```

# Chai-1 - Multimodal Molecular Structure Prediction (id: chai-1)

State-of-the-art foundation model for predicting structures of proteins, small molecules, DNA, RNA, glycosylations, and complex molecular assemblies.

## Usage

```
Chai-1 - Multimodal Molecular Structure Prediction

CONTAINER ENVIRONMENT:
- Command: chai-lab
- Input files: /input (FASTA files)
- Output files: /output (PDB structures and confidence scores)
- Models: Pre-loaded in container

MANAGED MSA:
- Keep --use-msa-server to generate alignments through Phylo's shared MSA server.
- The HPC API supplies a job-specific URL through Chai's native --msa-server-url option after rollout. No MSA credential is required.
- Never put passwords or API keys in commands. Do not fall back to public ColabFold.
- If managed MSA is unavailable, report the failure; supplied alignment files remain supported.

CAPABILITIES:
- Proteins (including post-translational modifications)
- Small molecules (via SMILES strings)
- DNA and RNA
- Glycosylations
- Multi-chain complexes
- Protein-ligand interactions
- Nucleic acid complexes

FASTA FORMAT:
Standard FASTA with special syntax for ligands and modifications:

Protein:
>protein|name=example
MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQAPILSRVGDGTQDNLSGAEKAVQVKVKALPDAQFEVVHSLAKWKRQTLGQHDFSAGEGLYTHMKALRPDEDRLSPLHSVYVDQWDWERVMGDGERQFSTLKSTVEAIWAGIKATEAAVSEEFGLAPFLPDQIHFVHSQELLSRYPDLDAKGRERAIAKDLGAVFLVGIGGKLSDGHRHDVRAPDYDDWSTPSELGHAGLNGDILVWNPVLEDAFELSSMGIRVDADTLKHQLALTGDEDRLELEWHQALLRGEMPQTIGGGIGQSRLTMLLLQLPHIGQVQAGVWPAAVRESVPSLL

Protein with ligand (SMILES):
>protein|name=example
SEQUENCE
>ligand|name=aspirin
CC(=O)Oc1ccccc1C(=O)O

DNA/RNA:
>dna|name=example
ATCGATCGATCG
>rna|name=example
AUCGAUCGAUCG

Complex with multiple chains:
>protein|name=chain_A
SEQUENCE_A
>protein|name=chain_B
SEQUENCE_B
>ligand|name=compound
SMILES_STRING

COMMANDS:

# Basic prediction (5 samples)
chai-lab fold /input/sequence.fasta /output

# With MSA and templates (higher accuracy)
chai-lab fold --use-msa-server --use-templates-server /input/sequence.fasta /output

# Multiple samples
chai-lab fold --num-diffn-samples 10 /input/sequence.fasta /output

KEY PARAMETERS:
--use-msa-server: Use MSA generation for better predictions
--use-templates-server: Use template structures
--num-diffn-samples: Number of diffusion samples (default: 5). NOTE: Do NOT use --num-samples (it does not exist).
--num-trunk-recycles: Number of trunk recycles (default: 3)
--output-cif: Output CIF format instead of PDB

OUTPUT FILES:
- pred.model_idx*.pdb: Predicted structures (5 samples by default, ranked by confidence)
- scores.npz: Confidence scores and metrics
- aligned_confidence.pdb: Aggregated confidence visualization

CONFIDENCE METRICS:
- pLDDT: Per-residue confidence (0-100, higher is better)
- pTM: Predicted TM-score (0-1, higher is better)
- ipTM: Interface predicted TM-score (for complexes)

TYPICAL RUNTIME (GPU):
- Small protein (~100 residues): ~1-2 minutes per sample
- Medium protein (~300 residues): ~3-5 minutes per sample
- Large complex (>500 residues): ~10-20 minutes per sample
- 5 samples = ~5-100 minutes depending on size

NOTES:
- Requires GPU with bfloat16 support (A10G, A100, H100)
- Handles post-translational modifications (phosphorylation, glycosylation, etc.)
- Can predict covalent bonds and cross-links
- Supports custom MSAs and templates
- State-of-the-art performance on protein-ligand binding
- Licensed under Apache 2.0 for academic and commercial use

EXAMPLE COMMANDS:

# Predict protein structure
cat > /input/protein.fasta <<'EOF'
>protein|name=example
MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQAPILSRVGDGTQDNLSGAEKAVQVKVKALPDAQFEVVHSLAKWKRQTLGQHDFSAGEGLYTHMKALRPDEDRLSPLHSVYVDQWDWERVMGDGERQFSTLKSTVEAIWAGIKATEAAVSEEFGLAPFLPDQIHFVHSQELLSRYPDLDAKGRERAIAKDLGAVFLVGIGGKLSDGHRHDVRAPDYDDWSTPSELGHAGLNGDILVWNPVLEDAFELSSMGIRVDADTLKHQLALTGDEDRLELEWHQALLRGEMPQTIGGGIGQSRLTMLLLQLPHIGQVQAGVWPAAVRESVPSLL
EOF
chai-lab fold /input/protein.fasta /output

# Predict protein-ligand complex
cat > /input/complex.fasta <<'EOF'
>protein|name=kinase
MKKFFDSRREQGGSGLGSGSSGGGGSTSGLGSGYIGRVFGIGRQQVTVDEVLAEGGFAIVFLVRTSNGMKCALKRMFVNNEHDLQVCKREIQIMRDLSGHKNIVGYIDSSINNVSSGDVWEVLILMDFCRGGQVVNLMNQRLQTGFTENEVLQIFCDTCEAVARLHQCKTPIIHRDLKVENILLHDRGHYVLCDFGSATNKFQNPQTEGVNAVEDEIKKYTTLSYRAPEMVNLYSGKIITTKADIWALGCLLYKLCYFTLPFGESQVAICDGNFTIPDNSRYSEDPTVPLPSETDKYYSTQVDIWSIGCIFAEMLTRRALFPGDSEIDHFFEQEGDRHTKIKEGKLQLPPEQIDNEKSLYMVMEYVPGGEMFSHLRRVGTYSQVPVESDMIDAAMDGLPEKLRVFQRSQEDPAQWLKEMILPQRDGITLEDQFIQPIKWTGADDGIPRYPEFYQPISGMIESAGDQVQYINGGYSQIVKSIGIVRWAYDEQGTVSREQLLKRIASHSTMPQPVPTPVTPPVQEPSETPKSTPQASSSPPEKPQPIASSQ
>ligand|name=atp
C1=NC(=C2C(=N1)N(C=N2)C3C(C(C(O3)COP(=O)(O)OP(=O)(O)OP(=O)(O)O)O)O)N
EOF
chai-lab fold --use-msa-server /input/complex.fasta /output
```

# CheckM2 (id: checkm2)

Rapid machine learning-based assessment of genome bin quality that predicts completeness and contamination for metagenome-assembled genomes (MAGs) and single-cell genomes.

## Usage

```
CheckM2 - ML-Based Genome Quality Assessment

CONTAINER ENVIRONMENT:
- Command: checkm2 (in PATH)
- Input files: /input (genome FASTA files or folder)
- Output files: /output (quality report)
- Database: /mnt/fsx/dbs/checkm2/ (~3GB DIAMOND database)

DATABASE SETUP:
CheckM2 requires a DIAMOND database (~3GB).
Set via: CHECKM2DB environment variable or --database_path parameter

MAIN COMMANDS:
checkm2 predict       Run quality predictions
checkm2 database      Download/setup database
checkm2 testrun       Verify installation

PREDICT COMMAND:
checkm2 predict   --input /input/bins/   --output-directory /output   --threads N   --extension fasta   --database_path /mnt/fsx/dbs/checkm2/CheckM2_database/uniref100.KO.1.dmnd

IMPORTANT: CheckM2 defaults to looking for files ending in ".fna". If your bins
end in ".fasta", ".fa", or any other extension, pass --extension (or -x) with
the bare extension (no dot), otherwise CheckM2 exits with
"ERROR: No bins found. Check the extension (-x) used to identify bins."

REQUIRED PARAMETERS:
--input, -i           Input folder with bins OR multiple FASTA files
--output-directory, -o  Output directory

KEY OPTIONS:
--threads, -t         Number of threads [default: 1]
--database_path       Path to DIAMOND database
--lowmem              Reduce RAM usage by 50% (slower)
--extension           Extension for gzipped files (e.g., 'gz')
--genes               Use pre-predicted protein files
--force               Overwrite existing output
--stdout              Print results to stdout

INPUT FORMATS:
- FASTA files: .fa, .fna, .fasta
- Gzipped: .fa.gz, .fna.gz, .fasta.gz
- Folder containing genome bins
- Pre-predicted proteins (Prodigal format, use --genes)

OUTPUT FILES:
quality_report.tsv    Main output with metrics per genome

OUTPUT COLUMNS:
- Name: Genome bin identifier
- Completeness: Percentage (0-100)
- Contamination: Percentage
- Completeness_Model_Used: 'general' or 'specific'
- Coding_Density: Gene density
- Contig_N50: Assembly metric
- Average_Gene_Length: Mean gene length
- Genome_Size: Total base pairs
- GC_Content: GC percentage
- Total_Coding_Sequences: Gene count

MODEL SELECTION:
CheckM2 uses two models automatically:
- 'general': Gradient boost for novel organisms
- 'specific': Neural network for known organisms
Selection based on cosine similarity to references.

RUNTIME ESTIMATES (4 threads):
- Single MAG: 1-3 minutes
- 100 MAGs: 30-60 minutes
- Memory: ~8-12GB standard, ~4-6GB with --lowmem

EXAMPLE - Basic Usage (.fasta bins):
checkm2 predict   --input /input/bins/   --output-directory /output   --threads 4   --extension fasta   --database_path /mnt/fsx/dbs/checkm2/CheckM2_database/uniref100.KO.1.dmnd

EXAMPLE - Multiple Files:
checkm2 predict   --input /input/bin1.fa /input/bin2.fa /input/bin3.fa   --output-directory /output   --threads 4   --extension fa   --database_path /mnt/fsx/dbs/checkm2/CheckM2_database/uniref100.KO.1.dmnd

EXAMPLE - Low Memory Mode:
checkm2 predict   --input /input/bins/   --output-directory /output   --threads 4   --extension fasta   --lowmem   --database_path /mnt/fsx/dbs/checkm2/CheckM2_database/uniref100.KO.1.dmnd

EXAMPLE - Gzipped Files:
checkm2 predict   --input /input/bins/   --output-directory /output   --threads 4   --extension gz   --database_path /mnt/fsx/dbs/checkm2/CheckM2_database/uniref100.KO.1.dmnd

QUALITY THRESHOLDS (typical):
- High quality: >90% complete, <5% contamination
- Medium quality: >50% complete, <10% contamination
- Low quality: <50% complete or >10% contamination

CHECKM2 vs CHECKM:
- Much faster (10-50x speedup)
- Works better on novel/divergent organisms
- Handles reduced genomes (Patescibacteria, etc.)
- Simpler setup (single database file)
- Active development
```

# DIAMOND (id: diamond)

Ultra-fast sequence alignment tool for protein and translated DNA searches that runs 100-10,000x faster than BLAST while maintaining comparable sensitivity.

## Usage

```
DIAMOND - Fast Sequence Alignment

CONTAINER ENVIRONMENT:
- Command: diamond (in PATH)
- Input files: /input (FASTA queries, database sequences)
- Output files: /output (alignment results)
- NO PRE-BUILT DATABASE (user provides sequences)

MAIN COMMANDS:
diamond makedb        Create DIAMOND database
diamond blastp        Protein vs protein search
diamond blastx        Translated DNA vs protein search

DATABASE CREATION:
diamond makedb   --in /input/proteins.fasta   -d /output/database

BLASTP (Protein Query):
diamond blastp   -d /input/database.dmnd   -q /input/queries.fasta   -o /output/results.tsv

BLASTX (Translated DNA Query):
diamond blastx   -d /input/database.dmnd   -q /input/reads.fasta   -o /output/results.tsv

REQUIRED PARAMETERS:
-d/--db FILE         Database file (.dmnd)
-q/--query FILE      Query sequences (FASTA)
-o/--out FILE        Output file

SENSITIVITY MODES (speed vs sensitivity):
--faster             Fastest, lowest sensitivity
--fast               Fast mode (default for small DBs)
--mid-sensitive      Balanced
--sensitive          Higher sensitivity (default for large DBs)
--more-sensitive     High sensitivity
--very-sensitive     Very high sensitivity
--ultra-sensitive    Maximum sensitivity (slowest)

OUTPUT OPTIONS:
-f/--outfmt N        Output format:
                     0: BLAST pairwise
                     5: BLAST XML
                     6: Tabular (default)
                     100: DIAMOND alignment archive
                     101: SAM
                     102: Taxonomic classification
-k/--max-target-seqs N  Maximum hits per query [default: 25]
-e/--evalue NUM      E-value threshold [default: 0.001]
--id NUM             Minimum identity %
--query-cover NUM    Minimum query coverage %
--subject-cover NUM  Minimum subject coverage %

PERFORMANCE OPTIONS:
-p/--threads N       Number of threads
-b/--block-size N    Sequence block size in GB [default: 2.0]
-c/--index-chunks N  Number of index chunks [default: 4]
-M/--memory-limit N  Memory limit (e.g., 64G)

ADVANCED OPTIONS:
--masking 0          Disable repeat masking
--top N              Report hits within N% of best score
--taxonlist IDs      Restrict to taxonomic IDs
--taxonnodes FILE    NCBI taxonomy nodes.dmp
--taxonnames FILE    NCBI taxonomy names.dmp

OUTPUT FORMAT 6 COLUMNS (default):
qseqid sseqid pident length mismatch gapopen qstart qend sstart send evalue bitscore

CUSTOM OUTPUT FORMAT:
-f 6 qseqid sseqid pident length evalue bitscore stitle
Available fields: qseqid, sseqid, pident, length, mismatch, gapopen,
qstart, qend, sstart, send, evalue, bitscore, qlen, slen, stitle, etc.

INPUT FORMATS:
- FASTA (plain or gzipped)
- FASTQ (for queries)

DATABASE SIZE ESTIMATES:
- UniProt Swiss-Prot (~500K seqs): ~200 MB
- UniRef90 (~100M seqs): ~40 GB
- NR (~300M seqs): ~100 GB

RUNTIME vs BLAST (approximate):
- Small DB (<1M seqs): 100x faster
- Large DB (>10M seqs): 1000-10000x faster
- Sensitivity: Comparable to BLAST at --sensitive

EXAMPLE - Create Database:
diamond makedb   --in /input/uniprot.fasta   -d /output/uniprot   --threads 8

EXAMPLE - Basic Protein Search:
diamond blastp   -d /input/database.dmnd   -q /input/proteins.fasta   -o /output/results.tsv   --threads 8

EXAMPLE - Translated Search (Metagenomics):
diamond blastx   -d /input/database.dmnd   -q /input/reads.fastq.gz   -o /output/results.tsv   --threads 8   --sensitive

EXAMPLE - High Sensitivity:
diamond blastp   -d /input/database.dmnd   -q /input/queries.fasta   -o /output/results.tsv   --threads 8   --very-sensitive   --evalue 1e-10

EXAMPLE - Custom Output Format:
diamond blastp   -d /input/database.dmnd   -q /input/queries.fasta   -o /output/results.tsv   -f 6 qseqid sseqid pident length evalue bitscore stitle   --threads 8

EXAMPLE - Taxonomic Classification:
diamond blastx   -d /input/nr.dmnd   -q /input/reads.fasta   -o /output/taxonomy.tsv   -f 102   --taxonmap /input/prot.accession2taxid.gz   --taxonnodes /input/nodes.dmp   --taxonnames /input/names.dmp

EXAMPLE - Memory Constrained:
diamond blastp   -d /input/database.dmnd   -q /input/queries.fasta   -o /output/results.tsv   --threads 4   -b 0.5   -c 1

NOTES:
- Always build database first with makedb
- Sensitivity modes auto-select based on DB size
- Use -b to control memory vs speed tradeoff
- Masking enabled by default (--masking 0 to disable)
```

# ESMC - Protein Language Model (id: esmc)

Biohub ESMC-6B protein language model embeddings, masked-LM logits, and masked-marginal mutation scores for protein FASTA inputs.

## Usage

```
ESMC - Protein Language Model

CONTAINER ENVIRONMENT:
- Commands: esmc embed, esmc logits, esmc score-mutations, esmc_embed, esmc_logits, or esmc_score_mutations
- Input files: /input (FASTA files)
- Output files: /output (torch .pt or NumPy .npy outputs plus JSON metadata)
- ESMC backbone: /mnt/fsx/dbs/esmc/ESMC-6B
- Local model cache: /var/lib/phylo/esmc-cache

INPUT FORMAT:
FASTA file with one or more protein sequences:

>protein
MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG

EMBEDDING COMMAND:
esmc embed --input /input/protein.fasta --output /output

COMMON EMBEDDING OPTIONS:
esmc embed \
  --input /input/protein.fasta \
  --output /output \
  --pooling both \
  --include-token-embeddings \
  --output-format pt

LOGITS COMMAND:
esmc logits --input /input/protein.fasta --output /output

COMMON LOGITS OPTIONS:
esmc logits \
  --input /input/protein.fasta \
  --output /output \
  --include-log-probs \
  --output-format pt

MUTATION SCORING COMMAND:
esmc score-mutations \
  --input /input/protein.fasta \
  --mutations /input/mutations.csv \
  --output /output

MUTATIONS CSV/TSV FORMAT:
Use a header with a mutation column and, for multi-sequence FASTA files, a sequence column:

sequence,mutation
protein,A23T
protein,G45D

For a single-sequence FASTA, the sequence column may be omitted:

mutation
A23T
G45D

DRY-RUN / PATH CHECK:
esmc embed --input /input/protein.fasta --output /output --dry-run --check-paths
esmc logits --input /input/protein.fasta --output /output --dry-run --check-paths
esmc score-mutations --input /input/protein.fasta --mutations /input/mutations.csv --output /output --dry-run --check-paths

KEY PARAMETERS:
--pooling: mean, cls, both, or none. Mean excludes special tokens.
--include-token-embeddings: Write per-residue embeddings in addition to pooled vectors.
--include-log-probs: For logits mode, also write log-softmax values over the vocabulary.
--include-special-tokens: For logits mode, include tokenizer special-token positions. By default, logits are saved for residue positions only.
--max-mutations: For mutation scoring, reject jobs above this many mutation rows. Default 100.
--batch-size: For mutation scoring, unique masked positions per forward pass. Default 4.
--output-format: pt or npy. pt writes one torch payload per sequence.
--layer: For embed mode, -1 uses final last_hidden_state. 0..n_layers uses hidden_states.
--dtype: auto, bfloat16, float16, or float32. auto uses bfloat16 on CUDA.

OUTPUT FILES:
- Embed pt: <sequence_name>.pt with metadata and requested embeddings
- Logits pt: <sequence_name>.pt with metadata, logits, input_ids, and attention_mask
- Mutation scores: mutation_scores.csv with score = log P(mutant | masked context) - log P(wildtype | masked context)
- NPY mode: <sequence_name>_*.npy plus <sequence_name>.json
- summary.json: Summary metadata for all input sequences
- run_metadata.json: Runtime and version metadata

NOTES:
- Protein FASTA input is supported by the current wrapper.
- Logits mode returns raw masked-LM head scores for the provided sequence. For masked-marginal mutation scoring, mask the target residue before comparing probabilities.
- Mutation scoring validates that each mutation wildtype residue matches the FASTA sequence before loading the model.
- flash-attn is installed in the image for ESMC fused attention and rotary kernels when available.
- Model weights are sourced from FSx and cached on instance-local disk before loading.
- Do not download from Hugging Face at runtime.
- HF_HUB_OFFLINE and TRANSFORMERS_OFFLINE are set to prevent runtime downloads.
```

# ESMCFold2 - Protein Structure Prediction (id: esmcfold2)

Full ESMCFold2 protein structure prediction on one GPU.

## Usage

```
ESMCFold2 - Protein Structure Prediction

COMMAND:
esmc fold --model full --input /input/protein.fasta --output /output

INPUT/OUTPUT:
Protein FASTA in /input; PDB and JSON files in /output.

MEMORY:
Runs on 1 GPU (~45 GiB VRAM) with 48 GiB task RAM. Default max length is 200 aa. Full ESMCFold2 is memory-heavy; OOM risk rises with sequence length, multi-sequence FASTA, diffusion samples, recycles, sampling steps, and larger chunk size.

IMPORTANT FLAGS:
--max-length: Reject longer sequences; default 200 aa.
--num-diffusion-samples: More samples increase sampling diversity but use more memory/runtime.
--num-recycles: More recycles can improve refinement but use more memory/runtime.
--num-sampling-steps: More diffusion steps can improve sampling but take longer.
--chunk-size: Lower values can reduce peak pair-op memory but run slower; default 64.

OOM LEVERS:
Use --model fast if acceptable, split multi-sequence FASTA into separate jobs, reduce --num-diffusion-samples/--num-recycles/--num-sampling-steps only when the user accepts a quality tradeoff, or lower --chunk-size for less peak memory but slower runtime.
```

# ESMCFold2-Fast - Protein Structure Prediction (id: esmcfold2-fast)

Fast ESMCFold2 protein structure prediction on one GPU.

## Usage

```
ESMCFold2-Fast - Protein Structure Prediction

COMMAND:
esmc fold --model fast --input /input/protein.fasta --output /output

INPUT/OUTPUT:
Protein FASTA in /input; PDB and JSON files in /output.

MEMORY:
Runs on 1 GPU (~45 GiB VRAM) with 48 GiB task RAM. Default max length is 200 aa. Fast is lighter than full ESMCFold2 but still memory-heavy; OOM risk rises with sequence length, multi-sequence FASTA, diffusion samples, recycles, sampling steps, and larger chunk size.

IMPORTANT FLAGS:
--max-length: Reject longer sequences; default 200 aa.
--num-diffusion-samples: More samples increase sampling diversity but use more memory/runtime.
--num-recycles: More recycles can improve refinement but use more memory/runtime.
--num-sampling-steps: More diffusion steps can improve sampling but take longer.
--chunk-size: Lower values can reduce peak pair-op memory but run slower; default 64.

OOM LEVERS:
Split multi-sequence FASTA into separate jobs, reduce --num-diffusion-samples/--num-recycles/--num-sampling-steps only when the user accepts a quality tradeoff, or lower --chunk-size for less peak memory but slower runtime.
```

# Flye (id: flye)

De novo assembler for single-molecule sequencing reads using repeat graph approach. Supports PacBio (CLR, HiFi) and Oxford Nanopore data with automatic handling of high error rates.

## Usage

```
Flye - Long-Read De Novo Assembler

CONTAINER ENVIRONMENT:
- Command: flye
- Input files: /input (FASTQ/FASTA long reads)
- Output files: /output (assembled contigs)

INPUT TYPE FLAGS (choose one):
--nano-hq       ONT high-quality reads (R10/Q20+, <5% error)
--nano-raw      Standard ONT reads (R7-R9, 10-20% error)
--nano-corr     Error-corrected ONT reads (<3% error)
--pacbio-hifi   PacBio HiFi reads (<1% error)
--pacbio-raw    PacBio CLR reads (~15% error)
--pacbio-corr   Error-corrected PacBio reads

MAIN COMMAND:
flye --nano-hq reads.fastq.gz -o /output -g 5m -t 16

REQUIRED PARAMETERS:
-o/--out-dir    Output directory
-g/--genome-size  Estimated genome size (e.g., 5m, 3g)

KEY PARAMETERS:
-t/--threads    Number of threads (default: 1)
-i/--iterations Polishing iterations (default: 1)
--asm-coverage  Use subset of reads (reduces memory, recommend 100)
--meta          Metagenome mode (uneven coverage)
--keep-haplotypes  Preserve heterozygous SVs
--scaffold      Enable scaffolding (disabled by default)

RESUME OPTIONS:
--resume        Continue from last checkpoint
--resume-from   Restart from stage (assembly, consensus, repeat, polishing)

OUTPUT FILES:
- assembly.fasta      Final polished contigs
- assembly_graph.gfa  Repeat graph (GFA format)
- assembly_graph.gv   Graph (Graphviz format)
- assembly_info.txt   Contig metadata (length, coverage, circularity)
- flye.log            Execution log

MEMORY REQUIREMENTS:
- Bacterial (50x): <10 GB
- C. elegans (40x): 30-50 GB
- Human HiFi (30x): 140 GB
- Human ONT (35x): 390-450 GB

RUNTIME (30 threads):
- Bacterial: ~1 hour
- C. elegans: 2-3 hours
- Human: 3-4 days

EXAMPLE - Bacterial ONT:
flye --nano-hq /input/ont_reads.fastq.gz   -o /output   -g 5m   -t 16

EXAMPLE - Human HiFi:
flye --pacbio-hifi /input/hifi_reads.fastq.gz   -o /output   -g 3.1g   -t 32   --asm-coverage 100

EXAMPLE - Metagenome:
flye --nano-hq /input/meta_ont.fastq.gz   -o /output   --meta   -t 32   --asm-coverage 100
```

# Foldseek (id: foldseek)

Ultra-fast protein structure comparison tool for searching and clustering protein structures. Up to 20,000x faster than traditional structural alignment methods while maintaining comparable sensitivity. Supports PDB/mmCIF input and can search against large databases like AlphaFold DB.

## Usage

```
Foldseek - Fast Protein Structure Searching

CONTAINER ENVIRONMENT:
- Command: /usr/local/bin/foldseek_avx2
- Input files: /input (PDB/mmCIF structure files)
- Output files: /output (search results, clusters)
- Temp directory: /tmp (required for most commands - use /tmp to avoid syncing temp files to S3)

MAIN COMMANDS:
/usr/local/bin/foldseek_avx2 easy-search           Search structures against target database
/usr/local/bin/foldseek_avx2 easy-cluster          Cluster structurally similar proteins
/usr/local/bin/foldseek_avx2 easy-multimersearch   Search multi-chain protein complexes
/usr/local/bin/foldseek_avx2 createdb              Pre-process target structures into database
/usr/local/bin/foldseek_avx2 createindex           Generate index for faster searching

MAIN COMMAND FORMAT:
/usr/local/bin/foldseek_avx2 [command] [query] [target] [output] [tmp] [options]

KEY PARAMETERS:
-s N                    Sensitivity (default 9.5, higher = more sensitive but slower)
-e N                    E-value threshold (default 0.001)
-c N                    Coverage threshold (0.0-1.0)
--cov-mode N            Coverage calculation (0=query+target, 1=target, 2=query)
--alignment-type N      0=3Di+AA, 1=TMalign, 2=3Di+AA (default)
--threads N             Number of threads
--max-seqs N            Max prefilter results (default 1000)

OUTPUT FORMAT OPTIONS:
--format-mode N         0=BLAST-tab (default), 3=HTML, 5=superposed PDB
--format-output STR     Customize output columns

DEFAULT OUTPUT COLUMNS (BLAST M8 format):
query, target, fident, alnlen, mismatch, gapopen, qstart, qend, tstart, tend, evalue, bits

CUSTOM OUTPUT FORMAT FIELDS:
query, target, evalue, gapopen, pident, fident, nident, qstart, qend, qlen,
tstart, tend, tlen, alnlen, bits, cigar, qheader, theader, qaln, taln,
mismatch, qcov, tcov, alntmscore, u, t, taxid, taxname, taxlineage, lddt

INPUT FORMATS:
- PDB format (.pdb)
- mmCIF format (.cif)
- Gzipped versions (.gz) supported
- Directories containing multiple structure files

TM-SCORE INTERPRETATION (--alignment-type 1):
- Range: (0, 1] where 1 = perfect structural match
- < 0.17: randomly unrelated proteins
- > 0.5: generally same fold
- > 0.7: likely same superfamily

EXAMPLE - Basic Structure Search:
/usr/local/bin/foldseek_avx2 easy-search   /input/query.pdb   /input/targets/   /output/results.m8   /tmp   --threads 8

EXAMPLE - Search with TMalign Scoring:
/usr/local/bin/foldseek_avx2 easy-search   /input/query.pdb   /input/targets/   /output/results.m8   /tmp   --alignment-type 1   --threads 8

EXAMPLE - High Sensitivity Search:
/usr/local/bin/foldseek_avx2 easy-search   /input/query.pdb   /input/targets/   /output/results.m8   /tmp   -s 11.0   -e 0.01   --threads 8

EXAMPLE - Custom Output with TM-score:
/usr/local/bin/foldseek_avx2 easy-search   /input/query.pdb   /input/targets/   /output/results.tsv   /tmp   --format-output "query,target,alntmscore,evalue,bits,qcov,tcov"   --threads 8

EXAMPLE - Generate HTML Output:
/usr/local/bin/foldseek_avx2 easy-search   /input/query.pdb   /input/targets/   /output/results.html   /tmp   --format-mode 3   --threads 8

EXAMPLE - Structural Clustering:
/usr/local/bin/foldseek_avx2 easy-cluster   /input/structures/   /output/clusters   /tmp   --min-seq-id 0.5   -c 0.8   --threads 8

EXAMPLE - Create Database (for repeated searches):
/usr/local/bin/foldseek_avx2 createdb /input/structures/ /output/targetDB && /usr/local/bin/foldseek_avx2 createindex /output/targetDB /tmp --threads 8 && /usr/local/bin/foldseek_avx2 easy-search /input/query.pdb /output/targetDB /output/results.m8 /tmp

EXAMPLE - Multi-chain Complex Search:
/usr/local/bin/foldseek_avx2 easy-multimersearch   /input/query_complex/   /input/target_complexes/   /output/results.m8   /tmp   --threads 8

OUTPUT FILES:
- results.m8             BLAST-compatible tabular output
- results.html           Interactive HTML results (--format-mode 3)
- clusters_rep_seq.fasta Representative structures (clustering)
- clusters_cluster.tsv   Cluster membership (clustering)

PERFORMANCE NOTES:
- 20,000x faster than traditional structural alignment
- Uses 3Di structural alphabet for rapid comparison
- Memory: ~8 bytes per residue in database
- Supports both CPU and GPU acceleration
```

# FreeBayes (id: freebayes)

Bayesian haplotype-based variant detector for finding SNPs, indels, MNPs, and complex events from short-read sequencing data.

## Usage

```
FreeBayes - Haplotype-Based Variant Detection

CONTAINER ENVIRONMENT:
- Executable: freebayes (in PATH)
- Version: 1.3.10
- Additional tools: samtools, vcflib, tabixpp, parallel
- Input files: /input (BAM/CRAM alignments, reference FASTA)
- Output files: /output (VCF variant calls)
- Working directory: /data

MAIN COMMAND:
freebayes -f <reference.fasta> [OPTIONS] <alignment.bam> > <output.vcf>

KEY PARAMETERS:
Input/Output:
  -f, --fasta-reference FILE    Reference genome FASTA (required)
  -b, --bam FILE                Input BAM/CRAM file
  -L, --bam-list FILE           Text file listing BAM files
  --gvcf                        Write gVCF output

Region Selection:
  -r, --region CHR:START-END    Limit to specific region
  -t, --targets FILE            BED file of target regions

Variant Detection:
  -C, --min-alternate-count N   Min observations for alternate (default: 2)
  -F, --min-alternate-fraction N  Min fraction for alternate (default: 0.05)
  --min-coverage N              Min read coverage (default: 0)

Ploidy:
  -p, --ploidy N                Set ploidy (default: 2)
  -J, --pooled-discrete         Pooled samples, discrete spectrum
  -K, --pooled-continuous       Pooled samples, continuous spectrum

Quality Filters:
  -q, --min-base-quality N      Min base quality (default: 0)
  -Q, --min-mapping-quality N   Min mapping quality (default: 1)

Performance:
  -g, --skip-coverage N         Skip regions with coverage >N

INPUT REQUIREMENTS:
- BAM/CRAM: Sorted, indexed (.bai/.crai)
- Reference: FASTA with .fai index
- Read groups required for multi-sample calling

OUTPUT FORMAT:
- VCF 4.1 with QUAL, DP, AO, RO, AF, TYPE annotations
- GT, GQ, DP, AD per-sample fields

RUNTIME ESTIMATES:
- Bacterial genome (5 Mbp, 50x): 5-15 minutes
- Human exome (50 Mbp, 100x): 30-60 minutes
- Human WGS (3 Gbp, 30x): 8-24 hours

EXAMPLE COMMANDS:

# Basic single-sample calling
freebayes -f /input/reference.fasta /input/sample.bam > /output/variants.vcf

# Region-specific calling
freebayes -f /input/reference.fasta -r chr1:1000000-2000000 /input/sample.bam > /output/chr1.vcf

# Multi-sample calling
freebayes -f /input/reference.fasta /input/sample1.bam /input/sample2.bam > /output/cohort.vcf

# Haploid genome (bacterial)
freebayes -f /input/reference.fasta --ploidy 1 /input/sample.bam > /output/variants.vcf

# High-stringency calling
freebayes -f /input/reference.fasta   --min-alternate-count 5   --min-alternate-fraction 0.2   --min-mapping-quality 30   --min-base-quality 20   /input/sample.bam > /output/high_conf.vcf

# gVCF output
freebayes -f /input/reference.fasta --gvcf /input/sample.bam > /output/variants.g.vcf

NOTES:
- Does not require base quality recalibration
- Automatically left-aligns indels
- Best for small to medium variants (<50bp)
- For SVs use Manta or Sniffles
```

# Hifiasm (id: hifiasm)

Haplotype-resolved de novo assembler optimized for PacBio HiFi reads with support for Hi-C phasing, trio binning, ONT ultra-long integration, and telomere-to-telomere assembly.

## Usage

```
Hifiasm - HiFi Genome Assembler

CONTAINER ENVIRONMENT:
- Command: hifiasm
- Input files: /input (HiFi FASTQ, optional Hi-C/ONT)
- Output files: /output (GFA assembly graphs)

MAIN COMMAND:
hifiasm -o /output/prefix -t 32 /input/hifi_reads.fq.gz

REQUIRED PARAMETERS:
-o              Output prefix (required)
-t              CPU threads (recommended: all available)

KEY PARAMETERS:
-l0             Disable duplicate purging (for low coverage)
-z20            Trim read ends (bp, useful for adapters)
-f0             Disable bloom filter (for small genomes <100Mb)
-f38/-f39       Memory-efficient k-mer counting (large genomes)
--h1/--h2       Hi-C read pairs R1/R2 (for phasing)
-1/-2           Parental k-mer files .yak (trio binning)
--ul            ONT ultra-long reads (scaffolding)
--ont           ONT simplex R10 mode (ONT-only assembly)
--dual-scaf     Enable self-scaffolding (T2T assembly)
--telo-m        Telomere motif (e.g., "CCCTAA" for vertebrates)

INPUT REQUIREMENTS:
- HiFi reads: FASTQ (gzipped), 22-36x coverage
- Hi-C: Paired-end FASTQ files
- ONT ultra-long: FASTQ (mandatory format, not FASTA)
- Parental k-mers: YAK database files

OUTPUT FILES (GFA Format):
- prefix.bp.p_ctg.gfa       Primary contigs (non-phased)
- prefix.bp.hap1.p_ctg.gfa  Haplotype 1 contigs
- prefix.bp.hap2.p_ctg.gfa  Haplotype 2 contigs
- prefix.dip.hap1.p_ctg.gfa Trio binning haplotype 1
- prefix.dip.hap2.p_ctg.gfa Trio binning haplotype 2

CONVERT GFA TO FASTA:
awk '/^S/{print ">"$2; print $3}' prefix.p_ctg.gfa > output.fa

MEMORY REQUIREMENTS:
- Human (32x): 114-137 GB, 6-8 hours
- Large genomes: 500+ GB

EXAMPLE - Basic HiFi Assembly:
hifiasm -o /output/assembly -t 32 /input/hifi_reads.fq.gz

EXAMPLE - Hi-C Phased Assembly:
hifiasm -o /output/assembly -t 32   --h1 /input/hic_R1.fq.gz   --h2 /input/hic_R2.fq.gz   /input/hifi_reads.fq.gz

EXAMPLE - T2T Assembly (Hi-C + ONT ultra-long):
hifiasm -o /output/assembly -t 32   --dual-scaf   --telo-m CCCTAA   --h1 /input/hic_R1.fq.gz   --h2 /input/hic_R2.fq.gz   --ul /input/ont_ultralong.fq.gz   /input/hifi_reads.fq.gz

EXAMPLE - Trio Binning:
hifiasm -o /output/assembly -t 32   -1 /input/paternal.yak   -2 /input/maternal.yak   /input/child_hifi.fq.gz
```

# HISAT2 (id: hisat2)

Fast and sensitive splice-aware alignment program that maps next-generation sequencing reads (DNA and RNA) to reference genomes using a Hierarchical Graph FM index for memory-efficient alignment with SNP and splice site support.

## Usage

```
HISAT2 - Graph-based Alignment of NGS Reads

CONTAINER ENVIRONMENT:
- Commands: hisat2, hisat2-build, hisat2-inspect (in PATH)
- Input files: /input (reference genome, FASTQ reads)
- Output files: /output (SAM alignments)

MAIN COMMANDS:

1. BUILD INDEX (basic):
hisat2-build -p 4   /input/reference.fa   /output/genome_index

2. BUILD INDEX (with splice sites):
hisat2-build -p 4   --exon /input/exons.txt   --ss /input/splice_sites.txt   /input/reference.fa   /output/genome_tran

3. PAIRED-END RNA-SEQ ALIGNMENT:
hisat2 -p 4   -x /input/genome_index   -1 /input/reads_1.fq   -2 /input/reads_2.fq   -S /output/alignment.sam

4. SINGLE-END ALIGNMENT:
hisat2 -p 4   -x /input/genome_index   -U /input/reads.fq   -S /output/alignment.sam

5. DNA ALIGNMENT (no splicing):
hisat2 -p 4   --no-spliced-alignment   -x /input/genome_index   -1 /input/reads_1.fq   -2 /input/reads_2.fq   -S /output/alignment.sam

KEY PARAMETERS:
-p/--threads INT          Number of threads (default: 1)
-x INDEX                  Index basename (required)
-1 FILE                   First mate file (paired-end)
-2 FILE                   Second mate file (paired-end)
-U FILE                   Unpaired reads file
-S FILE                   Output SAM file
-f                        Input is FASTA (default: FASTQ)
--no-spliced-alignment    Disable splice site detection (DNA mode)
-k INT                    Report up to N alignments (default: 5)

RNA-SEQ OPTIONS:
--known-splicesite-infile FILE   Use annotated splice sites
--novel-splicesite-outfile FILE  Output discovered splice sites
--dta                     Output format for StringTie
--rna-strandness F|R|FR|RF  Strand-specific library type

OUTPUT OPTIONS:
--un PATH                 Write unaligned reads to file
--al PATH                 Write aligned reads to file
--summary-file FILE       Write alignment summary
-t/--time                 Print timing statistics

INPUT FORMATS:
- Reference: FASTA (.fa)
- Reads: FASTQ (.fq) or FASTA (.fa)
- Splice sites: Tab-delimited text

OUTPUT FORMAT:
- SAM: Sequence Alignment Map format
- Index files: 8 files (*.1.ht2 through *.8.ht2)

PRE-BUILT INDICES:
Pre-built indices available at: http://daehwankimlab.github.io/hisat2/
- Human (GRCh38)
- Mouse (GRCm38)
- Other model organisms

RUNTIME (human genome, 4 threads):
- Index building: 2-3 hours
- 100M paired-end reads: 2-4 hours

MEMORY REQUIREMENTS:
- Alignment: 4-8 GB (much lower than STAR)
- Index building: 160+ GB (very memory intensive)
- Human genome index: 6.2 GB on disk

EXAMPLE WORKFLOW:
# Align RNA-seq with splice site discovery
hisat2 -p 4   -x /input/genome_index   --known-splicesite-infile /input/known_splice.txt   --novel-splicesite-outfile /output/novel_splice.txt   --dta   -1 /input/sample_R1.fq   -2 /input/sample_R2.fq   -S /output/alignment.sam && samtools sort -@ 2 -o /output/alignment.bam /output/alignment.sam && samtools index /output/alignment.bam
```

# ImmuneBuilder - Antibody/TCR Structure Prediction (id: immunebuilder)

Deep learning models for predicting antibody, nanobody, and T-cell receptor structures with state-of-the-art accuracy and speed.

## Usage

```
ImmuneBuilder - Fast and Accurate Immune Protein Structure Prediction

CONTAINER ENVIRONMENT:
- Commands: ABodyBuilder2, NanoBodyBuilder2, TCRBuilder2
- Input files: /input (FASTA sequences)
- Output files: /output (PDB structures)
- Models: Pre-loaded in container

TOOLS:
1. ABodyBuilder2: Predict antibody structures (heavy + light chains)
2. NanoBodyBuilder2: Predict nanobody structures (heavy chain only)
3. TCRBuilder2: Predict T-cell receptor structures (alpha + beta chains)

FASTA FORMAT:
Antibodies:
>H
EVQLVESGGGLVQPGGSLRLSCAASGFTFSSYAMSWVRQAPGKGLEWVSAISGSGGSTYYADSVKGRFTISRDNSKNTLYLQMNSLRAEDTAVYYCAKDIQYGNYYYGMDVWGQGTTVTVSS
>L
DIQMTQSPSSLSASVGDRVTITCRASQSISSYLNWYQQKPGKAPKLLIYAASSLQSGVPSRFSGSGSGTDFTLTISSLQPEDFATYYCQQSYSTPLTFGGGTKVEIK

Nanobodies:
>H
QVQLVESGGGLVQAGGSLRLSCAASGRTFSNYAMGWFRQAPGKEREFVAAITSGGITFYADSVKGRFTISRDNAKNTVYLQMNSLKPEDTAVYYCAATRSYYDSSGYYPFDYWGQGTQVTVSS

T-cell receptors:
>A
AQKVTQAQPGEVSACRIRGANNSYKLIFYWYQQSGGKPLSPQLLLKYSEGDNLEDGKMTFPGEGTKTTSVTCEVNLNHHCAWDSRISVSPGVQAEDNKATMFCASSPTSGGYNEQFFGPGTRLTVL
>B
NAGVTQTPRKYLTPQRAGIQINPQSTSSLSLQQTQSVEESCVVSNNGPPIAKWSGEETVKCQSPSMHMTILCEQTILQNQHVRFTRVKNLQKMLPKTSLICLLRSGKLTGIKVSPGGSEQRVNIPSLQKDQVTVQEDSCTLLSCSHPEQVNVIWRVNGKGVDVFQSHSLLTKVCGPGTGTQVTVFGDNVYFRSGTSTLSLEGPNTRTISPSDKSHETISHGPLSVFDKIVENKLISPTVDIKVKETGKYICRATFKGKLTQKQFKQFGLTLDCQVSNTVGELVHVNASTLGVQLEEELNTKVPCEGLPDCQLCVGGRTDGLITRNGVSVRNLEEEDHTKLILLHKVVLTVPGFQGERRLTLLLHPGEFKAMDPLGSRQVAECVATGQVKFLVSQASRQIAIVPGIQQVLVNVDGAEPELPEGCWPYLGAGEVGFLVGLRTAIQPVFTLMVVAVLLLWGQNKK

KEY PARAMETERS:
--fasta_file: Input FASTA file with sequences (required)
-o, --output: Output filename (default: predicted.pdb)
--to_directory: Save to directory instead of single file (use with -o /output)
-v, --verbose: Verbose output

COMMANDS:

# Antibody prediction
ABodyBuilder2 --fasta_file /input/antibody.fasta -o /output/antibody.pdb -v

# Nanobody prediction
NanoBodyBuilder2 --fasta_file /input/nanobody.fasta -o /output/nanobody.pdb -v

# TCR prediction
TCRBuilder2 --fasta_file /input/tcr.fasta -o /output/tcr.pdb -v

OUTPUT FILES:
- {output_name}.pdb: Predicted 3D structure in PDB format
- Structures include confidence estimates (pLDDT scores in B-factor column)

TYPICAL RUNTIME (GPU):
- Antibody: ~10-30 seconds
- Nanobody: ~5-15 seconds
- TCR: ~10-30 seconds

NOTES:
- Much faster than AlphaFold2 for immune proteins
- State-of-the-art accuracy for antibodies and TCRs
- Tolerates minor gaps in CDR loops, but framework regions (especially FR4 at C-terminus) must be complete
- Nanobody sequences should end with conserved FR4 motif like "WGQGTQVTVSS" or similar
- Automatically handles chain pairing and orientation
- Sequences must be valid amino acid sequences (no extra characters, spaces, or typos)

EXAMPLE FULL COMMAND:
# Predict antibody structure
cat > /input/antibody.fasta <<'EOF'
>H
EVQLVESGGGLVQPGGSLRLSCAASGFTFSSYAMSWVRQAPGKGLEWVSAISGSGGSTYYADSVKGRFTISRDNSKNTLYLQMNSLRAEDTAVYYCAKDIQYGNYYYGMDVWGQGTTVTVSS
>L
DIQMTQSPSSLSASVGDRVTITCRASQSISSYLNWYQQKPGKAPKLLIYAASSLQSGVPSRFSGSGSGTDFTLTISSLQPEDFATYYCQQSYSTPLTFGGGTKVEIK
EOF

ABodyBuilder2 --fasta_file /input/antibody.fasta -o /output/antibody.pdb -v && ls -lh /output/
```

# Kallisto (id: kallisto)

Ultra-fast RNA-seq quantification tool that uses pseudoalignment to rapidly determine transcript abundance, processing 30 million reads in under 3 minutes while maintaining high accuracy and constant memory usage regardless of dataset size.

## Usage

```
Kallisto - Fast RNA-seq Quantification via Pseudoalignment

CONTAINER ENVIRONMENT:
- Command: kallisto (in PATH)
- Input files: /input (transcriptome FASTA, FASTQ reads)
- Output files: /output (quantification results)

MAIN COMMANDS:

1. BUILD INDEX:
kallisto index   -i /output/transcriptome.kidx   -k 31   /input/transcriptome.fa

2. QUANTIFY PAIRED-END:
kallisto quant   -i /input/transcriptome.kidx   -o /output/kallisto_quant   -t 4   /input/reads_1.fq.gz   /input/reads_2.fq.gz

3. QUANTIFY PAIRED-END WITH BOOTSTRAPS:
kallisto quant   -i /input/transcriptome.kidx   -o /output/kallisto_quant   -b 30   -t 4   /input/reads_1.fq.gz   /input/reads_2.fq.gz

4. QUANTIFY SINGLE-END:
kallisto quant   -i /input/transcriptome.kidx   -o /output/kallisto_quant   --single   -l 200   -s 20   -t 4   /input/reads.fq.gz

5. STRAND-SPECIFIC QUANTIFICATION:
kallisto quant   -i /input/transcriptome.kidx   -o /output/kallisto_quant   --fr-stranded   -t 4   /input/reads_1.fq.gz   /input/reads_2.fq.gz

INDEX PARAMETERS:
-i FILE           Output index filename (required)
-k INT            K-mer size (default: 31, max: 31)
--make-unique     Replace duplicate target names

QUANTIFICATION PARAMETERS:
-i FILE           Index filename (required)
-o DIR            Output directory (required)
-t INT            Number of threads (default: 1)
-b INT            Number of bootstrap samples (default: 0)

SINGLE-END OPTIONS (required for SE):
--single          Single-end mode
-l DOUBLE         Average fragment length (e.g., 200)
-s DOUBLE         Fragment length std dev (e.g., 20)

STRAND-SPECIFIC:
--fr-stranded     Forward-reverse strand-specific
--rf-stranded     Reverse-forward strand-specific

INPUT FORMATS:
- Transcriptome: FASTA (supports gzip)
- Reads: FASTQ (supports gzip)

OUTPUT FILES:
abundance.h5       HDF5 binary (includes bootstraps)
  - For downstream analysis with sleuth (R)
abundance.tsv      Tab-separated quantification
  - target_id: Transcript ID
  - length: Transcript length (bp)
  - eff_length: Effective length
  - est_counts: Estimated counts
  - tpm: Transcripts per million
run_info.json      Run metadata

RUNTIME (human transcriptome, 4 threads):
- Index building: ~10 minutes
- 30M reads: ~3 minutes (extremely fast)

MEMORY REQUIREMENTS:
- Index building: 4-8 GB
- Quantification: 4-8 GB
- Memory is CONSTANT regardless of dataset size

KEY ADVANTAGES:
- Pseudoalignment is extremely fast
- Constant memory (scales to large studies)
- No BAM files needed
- Accurate abundance estimates

EXAMPLE WORKFLOW:
# Build index and quantify with bootstraps
kallisto index   -i /output/transcriptome.kidx   /input/transcriptome.fa && kallisto quant   -i /output/transcriptome.kidx   -o /output/kallisto_quant   -b 30   -t 4   /input/sample_R1.fq.gz   /input/sample_R2.fq.gz && cat /output/kallisto_quant/abundance.tsv | head -20
```

# Longshot (id: longshot)

Diploid SNV caller for long-read sequencing data (PacBio/ONT) with integrated HapCUT2 phasing that outputs phased VCF and haplotype-tagged BAM files.

## Usage

```
Longshot - Long-Read SNV Calling with Phasing

CONTAINER ENVIRONMENT:
- Executable: longshot (in PATH)
- Version: 1.0.0
- Input files: /input (BAM/CRAM, reference FASTA)
- Output files: /output (phased VCF, optional BAM)
- Working directory: /data

SUPPORTED PLATFORMS:
- PacBio SMRT (CLR and HiFi)
- Oxford Nanopore Technologies (ONT)

MAIN COMMAND:
longshot --bam <BAM> --ref <FASTA> --out <VCF> [OPTIONS]

KEY PARAMETERS:

Required:
  --bam FILE               Input BAM/CRAM (sorted, indexed)
  --ref FILE               Reference FASTA (indexed)
  --out FILE               Output VCF file

Region Selection:
  -r, --region REGION      Genomic region (chr:start-end)

Coverage Thresholds:
  -c, --min_cov INT        Min coverage (default: 6)
  -C, --max_cov INT        Max coverage (default: 8000)
  -A, --auto_max_cov       Auto-calculate max coverage

Quality Filters:
  --min_mapq INT           Min mapping quality (default: 20)
  --min_allele_qual FLOAT  Min allele quality (default: 7.0)

Variant Discovery:
  -e, --potential_snv_cutoff FLOAT  SNV quality cutoff (default: 20.0)
  -a, --min_alt_count INT  Min alternate observations (default: 3)
  -y, --min_alt_frac FLOAT Min alternate fraction (default: 0.125)

Phasing:
  -n, --no_haps            Skip HapCUT2 phasing
  -O, --out_bam FILE       Output haplotype-tagged BAM

Advanced:
  -v, --potential_variants FILE  Input VCF for genotyping
  --haploid_snvs           Force haploid calling

INPUT REQUIREMENTS:
- BAM: Sorted, indexed (.bai)
- Reference: FASTA with .fai index
- Coverage: 30x+ recommended
- Long reads: PacBio or ONT aligned with minimap2

OUTPUT FILES:
- VCF: Phased variant calls with GT, GQ, PS, HP fields
- BAM (optional): Reads tagged with HP:i (1 or 2) and PS:i

OUTPUT FORMAT:
- GT: Genotype (0/0, 0/1, 1/1)
- GQ: Genotype quality
- PS: Phase set identifier
- HP: Haplotype (1 or 2)

RUNTIME ESTIMATES (4 threads):
- Human chromosome: 15-45 minutes
- Human WGS (30x): 4-8 hours
- Targeted region (1 Mb): 1-3 minutes

EXAMPLE COMMANDS:

# Basic variant calling with auto coverage
longshot --bam /input/sample.bam   --ref /input/reference.fasta   --out /output/variants.vcf   --auto_max_cov

# Single chromosome
longshot --bam /input/sample.bam   --ref /input/reference.fasta   --out /output/chr1.vcf   --region chr1   --auto_max_cov

# Output haplotype-tagged BAM
longshot --bam /input/sample.bam   --ref /input/reference.fasta   --out /output/variants.vcf   --out_bam /output/phased_reads.bam   --auto_max_cov

# Targeted region
longshot --bam /input/sample.bam   --ref /input/reference.fasta   --out /output/region.vcf   --region chr1:1000000-2000000

# Genotype known variants
longshot --bam /input/sample.bam   --ref /input/reference.fasta   --out /output/genotyped.vcf   --potential_variants /input/known.vcf

# High-stringency calling
longshot --bam /input/sample.bam   --ref /input/reference.fasta   --out /output/strict.vcf   --min_cov 10   --min_mapq 30   --min_allele_qual 10.0   --auto_max_cov

# Skip phasing (genotyping only)
longshot --bam /input/sample.bam   --ref /input/reference.fasta   --out /output/unphased.vcf   --no_haps

NOTES:
- Focuses on SNV calling (not indels)
- Can genotype indels from input VCF
- Uses HapCUT2 for phasing
- Processes chromosomes separately for parallelization
- 30x+ coverage recommended for accuracy
```

# MEGAHIT (id: megahit)

Ultra-fast and memory-efficient NGS assembler optimized for metagenomes using succinct de Bruijn graph approach. Also suitable for single-genome and single-cell assemblies.

## Usage

```
MEGAHIT - Ultra-Fast Metagenome Assembler

CONTAINER ENVIRONMENT:
- Command: megahit
- Input files: /input (paired-end FASTQ)
- Output files: /output/final.contigs.fa

MAIN COMMAND:
megahit -1 reads_R1.fq.gz -2 reads_R2.fq.gz -o /output -t 12

INPUT OPTIONS:
-1              Forward paired-end reads (comma-separated for multiple)
-2              Reverse paired-end reads (comma-separated for multiple)
--12            Interleaved paired-end reads
-r/--read       Single-end reads

KEY PARAMETERS:
-o/--out-dir    Output directory (default: ./megahit_out)
-t/--num-cpu-threads  CPU threads (default: all)
-m/--memory     Max memory in bytes or fraction (default: 0.9 = 90%)
--min-contig-len  Minimum contig length to output (default: 200)

K-MER OPTIONS:
--k-list        K-mer sizes (odd, 15-255, increment <=28)
                Default: 21,29,39,59,79,99,119,141
--k-min         Minimum k-mer size (default: 21)
--k-max         Maximum k-mer size (default: 141)
--k-step        K-mer increment (default: 20)
--min-count     Minimum k-mer multiplicity (default: 2)

PRESETS:
--presets meta           General metagenomes (default)
--presets meta-sensitive Higher sensitivity
--presets meta-large     Complex metagenomes (soil)

RESUME:
--continue      Resume from last checkpoint

OUTPUT FILES:
- final.contigs.fa                 Main assembly output
- intermediate_contigs/k###.contig.fa  Contigs at each k-mer

MEMORY REQUIREMENTS:
- Small datasets: 8 GB
- Complex metagenomes: 32-64 GB
- Use -m 0.5 for 50% of available RAM

RUNTIME:
- Small (1-5 GB): minutes to 1 hour
- Medium (10-50 GB): 1-6 hours
- Large (100+ GB): 6-24+ hours

EXAMPLE - Basic Paired-End:
megahit -1 /input/reads_R1.fq.gz -2 /input/reads_R2.fq.gz   -o /output   -t 12

EXAMPLE - Complex Metagenome (Soil):
megahit -1 /input/soil_R1.fq.gz -2 /input/soil_R2.fq.gz   --presets meta-large   -o /output   -t 16   -m 0.8

EXAMPLE - Multiple Libraries:
megahit -1 /input/lib1_R1.fq,/input/lib2_R1.fq   -2 /input/lib1_R2.fq,/input/lib2_R2.fq   -r /input/single_end.fq   -o /output   -t 16

EXAMPLE - Sensitive Assembly:
megahit -1 /input/reads_R1.fq.gz -2 /input/reads_R2.fq.gz   --presets meta-sensitive   -o /output   -t 12
```

# Minimap2 (id: minimap2)

Versatile, high-performance pairwise aligner for long and short DNA/RNA sequences, supporting genomic reads, mRNA/cDNA sequencing, and genome assembly comparison with 30x+ faster performance than comparable long-read aligners.

## Usage

```
Minimap2 - Versatile Sequence Aligner

CONTAINER ENVIRONMENT:
- Command: minimap2 (in PATH)
- Input files: /input (FASTA/FASTQ reads, reference genome)
- Output files: /output (PAF or SAM alignments)

SUPPORTED DATA TYPES:
- Oxford Nanopore genomic reads
- PacBio CLR and HiFi reads
- Illumina short reads
- RNA-seq (splice-aware)
- Genome-to-genome alignment

MAIN COMMANDS:

1. LONG-READ MAPPING (ONT):
minimap2 -ax map-ont -t 4   /input/reference.fa   /input/reads.fastq   > /output/alignment.sam

2. LONG-READ MAPPING (PacBio HiFi):
minimap2 -ax map-hifi -t 4   /input/reference.fa   /input/reads.fastq   > /output/alignment.sam

3. SHORT-READ MAPPING (Illumina):
minimap2 -ax sr -t 4   /input/reference.fa   /input/reads_1.fq /input/reads_2.fq   > /output/alignment.sam

4. RNA-SEQ SPLICE-AWARE:
minimap2 -ax splice -t 4   /input/reference.fa   /input/reads.fastq   > /output/alignment.sam

5. GENOME-TO-GENOME:
minimap2 -ax asm5 -t 4   /input/reference.fa   /input/assembly.fa   > /output/alignment.sam

6. CREATE INDEX (for repeated use):
minimap2 -d /output/reference.mmi /input/reference.fa

PRESET OPTIONS (-x):
map-ont       ONT genomic reads
map-pb        PacBio CLR reads
map-hifi      PacBio HiFi/CCS reads
sr            Short genomic reads (Illumina)
splice        Long RNA-seq (ONT/PacBio)
splice:hq     High-quality RNA-seq (Iso-seq)
asm5          Assembly-to-assembly (~0.1% divergence)
asm10         Assembly-to-assembly (~1% divergence)
asm20         Assembly-to-assembly (~5% divergence)
ava-ont       ONT read overlap (de novo assembly)
ava-pb        PacBio read overlap (de novo assembly)

KEY PARAMETERS:
-a            Output SAM format (default: PAF)
-t INT        Number of threads (default: 3)
-x PRESET     Preset for data type (see above)
-k INT        K-mer size (default: 15)
-w INT        Minimizer window size (default: 10)
-d FILE       Save index to file
-N INT        Max secondary alignments (default: 5)
-p FLOAT      Min secondary/primary score ratio (default: 0.8)
-G INT        Max intron length for splice (default: 200k)
--cs          Output cs tag for variant calling
-c            Include CIGAR in PAF output

INPUT FORMATS:
- FASTA (.fa, .fasta, .fa.gz)
- FASTQ (.fq, .fastq, .fq.gz)

OUTPUT FORMATS:
- PAF: Pairwise mApping Format (default, smaller)
- SAM: Sequence Alignment Map (with -a flag)

RUNTIME (human genome, 8 threads):
- Index creation: 1-2 minutes
- 1M ONT reads: 30-50 minutes
- 1M HiFi reads: 20-40 minutes

MEMORY REQUIREMENTS:
- Bacterial genomes: <1 GB
- Human genome index: 8-12 GB
- Mapping human: 8-16 GB

EXAMPLE WORKFLOW:
# Map ONT reads to reference and convert to sorted BAM
minimap2 -ax map-ont -t 4   /input/reference.fa   /input/reads.fastq |   samtools sort -@ 2 -o /output/aligned.bam - && samtools index /output/aligned.bam
```

# MMseqs2 (id: mmseqs2)

Ultra-fast protein and nucleotide sequence searching and clustering tool. Runs 10,000x faster than BLAST with comparable sensitivity, and supports translated searches, taxonomic classification, and profile searches matching PSI-BLAST sensitivity at 400x speed.

## Usage

```
MMseqs2 - Many-against-Many Sequence Searching

CONTAINER ENVIRONMENT:
- Command: /usr/local/bin/entrypoint (auto-selects correct binary for CPU architecture)
- Input files: /input (FASTA/FASTQ sequences)
- Output files: /output (search results, clusters)
- Temp directory: /tmp (required for most commands - use /tmp to avoid syncing temp files to S3)

EASY WORKFLOWS (Direct FASTA/FASTQ operations):
/usr/local/bin/entrypoint easy-search      Sequence similarity searching
/usr/local/bin/entrypoint easy-cluster     Cascaded clustering algorithm
/usr/local/bin/entrypoint easy-linclust    Linear-time clustering for huge datasets
/usr/local/bin/entrypoint easy-taxonomy    Taxonomic assignment

CORE DATABASE OPERATIONS:
/usr/local/bin/entrypoint createdb         Create MMseqs2 database from sequences
/usr/local/bin/entrypoint createindex      Precompute index for faster searches

MAIN COMMAND FORMAT:
/usr/local/bin/entrypoint [workflow] [query] [target] [output] [tmp] [options]

KEY PARAMETERS:
-s N                    Sensitivity (1.0-7.0, higher = more sensitive but slower)
--min-seq-id N          Minimum sequence identity threshold (0.0-1.0)
-c N                    Coverage threshold (0.0-1.0)
--cov-mode N            Coverage calculation mode (0=bidirectional, 1=target, 2=query)
--threads N             Number of threads
-e N                    E-value threshold

OUTPUT FORMAT OPTIONS:
--format-output STR     Customize output columns
--format-mode N         Output format (0=BLAST-tab, 1=SAM, etc.)

DEFAULT OUTPUT COLUMNS (BLAST M8 format):
query, target, pident, alnlen, mismatch, gapopen, qstart, qend, tstart, tend, evalue, bits

CUSTOM OUTPUT FORMAT FIELDS:
query, target, evalue, gapopen, pident, fident, nident, qstart, qend, qlen,
tstart, tend, tlen, alnlen, raw, bits, cigar, qseq, tseq, qheader, theader,
qaln, taln, mismatch, qcov, tcov, qset, qsetid, tset, tsetid, taxid, taxname,
taxlineage, qca, tca, u, t, alntmscore, lddt, lddtfull, prob

INPUT FORMATS:
- FASTA (protein or nucleotide sequences)
- FASTQ (with quality scores)
- Gzipped versions (.gz) supported

EXAMPLE - Basic Sequence Search:
/usr/local/bin/entrypoint easy-search   /input/query.fasta   /input/target.fasta   /output/results.m8   /tmp   --threads 8

EXAMPLE - Search with Sensitivity:
/usr/local/bin/entrypoint easy-search   /input/query.fasta   /input/target.fasta   /output/results.m8   /tmp   -s 7.0   --threads 8

EXAMPLE - Clustering at 50% Identity:
/usr/local/bin/entrypoint easy-cluster   /input/sequences.fasta   /output/clusters   /tmp   --min-seq-id 0.5   -c 0.8   --cov-mode 1   --threads 8

EXAMPLE - Linear-time Clustering (for huge datasets):
/usr/local/bin/entrypoint easy-linclust   /input/sequences.fasta   /output/clusters   /tmp   --min-seq-id 0.9   --threads 8

EXAMPLE - Custom Output Format:
/usr/local/bin/entrypoint easy-search   /input/query.fasta   /input/target.fasta   /output/results.tsv   /tmp   --format-output "query,target,pident,evalue,bits,qcov,tcov"   --threads 8

EXAMPLE - Create Database (for repeated searches):
/usr/local/bin/entrypoint createdb /input/reference.fasta /output/targetDB && /usr/local/bin/entrypoint createindex /output/targetDB /tmp --threads 8 && /usr/local/bin/entrypoint easy-search /input/query.fasta /output/targetDB /output/results.m8 /tmp

EXAMPLE - Taxonomic Classification:
/usr/local/bin/entrypoint easy-taxonomy   /input/query.fasta   /input/taxdb   /output/taxonomy   /tmp   --threads 8

OUTPUT FILES:
- results.m8             BLAST-compatible tabular output
- clusters_rep_seq.fasta Representative sequences (clustering)
- clusters_cluster.tsv   Cluster membership (clustering)
- clusters_all_seqs.fasta All sequences with cluster IDs

PERFORMANCE NOTES:
- 10,000x faster than BLAST at default settings
- ~100x faster than BLAST at comparable sensitivity
- Linear-time clustering scales to billions of sequences
- Memory usage: ~1 byte per residue in database
```

# MultiQC (id: multiqc)

Aggregate results from bioinformatics analyses across many samples into a single interactive HTML report supporting 100+ tools including FastQC, STAR, Salmon, Samtools, and more.

## Usage

```
MultiQC - QC Report Aggregation

CONTAINER ENVIRONMENT:
- Command: multiqc (in PATH)
- Input files: /input (analysis output directories/files)
- Output files: /output (HTML report and data)
- NO DATABASE REQUIRED (parses existing tool outputs)

MAIN COMMAND:
multiqc /input -o /output [OPTIONS]

BASIC USAGE:
multiqc /input               Scan directory for supported logs
multiqc /input -o /output    Specify output directory
multiqc /input -n report     Custom report name

DIRECTORY OPTIONS:
path1 path2 ...      Multiple directories/files to scan
-d/--dirs            Prepend directory names to sample names
-dd/--dirs-depth     Directory levels in sample names

FILE SELECTION:
-x/--ignore PATTERN  Ignore files matching glob pattern
--ignore-samples     Ignore samples by name
--ignore-symlinks    Skip symlinked files
--file-list FILE     Read file paths from text file

OUTPUT OPTIONS:
-o/--outdir DIR      Output directory
-n/--filename NAME   Report filename [default: multiqc_report]
-f/--force           Overwrite existing reports
-p/--export          Export plots as PNG/SVG/PDF
-z/--zip-data-dir    Compress data directory

DATA FORMAT:
-k/--data-format     Output format: tsv|json|yaml [default: tsv]
--data-dir           Create data directory [default: yes]
--no-data-dir        Don't create data directory

MODULE SELECTION:
-m/--modules MOD     Run only specified modules
-e/--exclude MOD     Exclude specified modules
--require-logs       Fail if module finds no input

REPORT OPTIONS:
--pdf                Generate PDF report (needs Pandoc+LaTeX)
-t/--template NAME   Report template
--title TITLE        Report title
--comment TEXT       Report comment/description

SUPPORTED TOOLS (100+):
Sequencing QC:
- FastQC, fastp, Cutadapt, Trimmomatic, AfterQC

Alignment:
- STAR, HISAT2, BWA, Bowtie2, Salmon, Kallisto
- Samtools, Picard, QualiMap

Variant Calling:
- GATK, BCFtools, FreeBayes, VCFtools

Assembly:
- QUAST, BUSCO, Prokka, SPAdes, Unicycler

Other:
- featureCounts, HTSeq, StringTie, RSEM
- Kraken, Bracken, MetaPhlAn
- MultiQC (nested reports)

Full list: https://docs.seqera.io/multiqc/modules/

INPUT REQUIREMENTS:
- Log files/outputs from supported tools
- Can be in any directory structure
- MultiQC auto-detects file types
- Supports gzipped logs

OUTPUT FILES:
multiqc_report.html     Interactive HTML report (main output)
multiqc_data/           Data directory containing:
  multiqc_data.json     Parsed data in JSON
  multiqc_sources.txt   Source file paths
  multiqc_*.txt         Per-module data tables
  multiqc_general_stats.txt  Summary statistics

RUNTIME ESTIMATES:
- Small project (10 samples): <1 minute
- Large project (100 samples): 1-5 minutes
- Depends on number of modules/files found

EXAMPLE - Basic Usage:
multiqc /input -o /output

EXAMPLE - Scan Multiple Directories:
multiqc /input/fastqc /input/star /input/salmon   -o /output   -n combined_report

EXAMPLE - With Custom Name:
multiqc /input   -o /output   -n my_project_qc   --title "My Project QC Report"   --comment "Analysis from 2024-01-15"

EXAMPLE - Export Plots:
multiqc /input   -o /output   -p   --export

EXAMPLE - JSON Output:
multiqc /input   -o /output   -k json

EXAMPLE - Specific Modules Only:
multiqc /input   -o /output   -m fastqc   -m star   -m salmon

EXAMPLE - Exclude Modules:
multiqc /input   -o /output   -e picard

EXAMPLE - Force Overwrite:
multiqc /input   -o /output   -f

TYPICAL WORKFLOW:
1. Run analysis tools (FastQC, STAR, etc.)
2. Collect outputs in directory structure
3. Run MultiQC to aggregate results
4. View HTML report in browser
5. Share report.html with collaborators

NOTES:
- MultiQC recursively searches directories
- Only processes files it recognizes
- Ignores unrecognized files silently
- Can combine results from multiple runs
```

# NanoCaller (id: nanocaller)

Deep learning variant caller for long-read sequencing that uses convolutional neural networks with haplotype information to detect SNPs and indels from Nanopore and PacBio data.

## Usage

```
NanoCaller - Long-Read Variant Calling

CONTAINER ENVIRONMENT:
- Command: NanoCaller
- Input files: /input (BAM + reference FASTA)
- Output files: /output (VCF variant calls)

SUPPORTED PLATFORMS:
- Oxford Nanopore (R9.4.1, R10.3, R10.4)
- PacBio CLR (Continuous Long Reads)
- PacBio CCS/HiFi

MAIN COMMAND:
NanoCaller   --bam /input/sample.bam   --ref /input/reference.fa   --cpu 6   --output /output

KEY PARAMETERS:
--bam: Input BAM (sorted, indexed)
--ref: Reference FASTA (with .fai index)
--cpu: Number of threads
--output: Output directory
--mode: snps | indels | all (default: all)
--phase: Enable read phasing
--haploid_genome: Treat as haploid
--regions: Chromosome(s) or region(s) to process (e.g., "chr20" or "chr20:1000000-2000000")
--bed: BED file for targeted regions
--sample: Sample name for VCF

INPUT REQUIREMENTS:
- BAM: Coordinate-sorted with .bai index
- Reference: FASTA with .fai index
- Coverage: 20x+ recommended

OUTPUT FILES:
- output.vcf.gz: Compressed VCF
- output.vcf.gz.csi: CSI index
- phased_sample.bam: Phased alignments (if --phase)

RUNTIME (30x human genome, 6 threads):
- Whole genome: 2-4 hours
- Exome: 20-30 minutes

TEST DATA (HG003 chr20 from HKU-BAL):
- BAM: http://www.bio8.cs.hku.hk/clair3/demo/quick_demo/ont/HG003_chr20_demo.bam
- BAI: http://www.bio8.cs.hku.hk/clair3/demo/quick_demo/ont/HG003_chr20_demo.bam.bai
- REF: http://www.bio8.cs.hku.hk/clair3/demo/quick_demo/ont/GRCh38_no_alt_chr20.fa
- FAI: http://www.bio8.cs.hku.hk/clair3/demo/quick_demo/ont/GRCh38_no_alt_chr20.fa.fai

EXAMPLE COMMANDS:

# Basic SNP + indel calling
NanoCaller   --bam /input/sample.bam   --ref /input/reference.fa   --cpu 6   --output /output   --mode both

# With read phasing
NanoCaller   --bam /input/sample.bam   --ref /input/reference.fa   --cpu 6   --output /output   --phase

# SNP-only (faster)
NanoCaller   --bam /input/sample.bam   --ref /input/reference.fa   --cpu 6   --output /output   --mode snps

# Targeted regions
NanoCaller   --bam /input/sample.bam   --ref /input/reference.fa   --cpu 6   --output /output   --regions /input/targets.bed

# Haploid genome (microbial)
NanoCaller   --bam /input/sample.bam   --ref /input/reference.fa   --cpu 6   --output /output   --haploid_genome

QUALITY FILTERING:
bcftools view -i 'QUAL>=30' output.vcf.gz -o filtered.vcf.gz
```

# NextDenovo (id: nextdenovo)

String graph-based de novo genome assembler for long-read sequencing data using correct-then-assemble strategy. Supports PacBio CLR, PacBio HiFi, and Oxford Nanopore reads.

## Usage

```
NextDenovo - Long-Read Genome Assembler

CONTAINER ENVIRONMENT:
- Command: nextDenovo
- Input files: /input (config file + reads)
- Output files: /output/03.ctg_graph/nd.asm.fasta

USAGE:
NextDenovo operates through a configuration file:
nextDenovo run.cfg

CONFIGURATION FILE FORMAT (run.cfg):

[General]
job_type = local
job_prefix = nextDenovo
task = all
rewrite = yes
deltmp = yes
parallel_jobs = 4
input_type = raw
read_type = ont
input_fofn = input.fofn
workdir = /output

[correct_option]
read_cutoff = 1k
genome_size = 3g
sort_options = -m 40g -t 10
minimap2_options_raw = -t 10
pa_correction = 3
correction_options = -p 15

[assemble_option]
minimap2_options_cns = -t 8 -k17 -w17
nextgraph_options = -a 1

KEY PARAMETERS:
job_type        local, sge, pbs, lsf, slurm
task            all, correct, or assemble
input_fofn      File listing read files (one per line)
read_type       clr, hifi, or ont
genome_size     Expected genome size (e.g., 1g, 3g)
parallel_jobs   Number of parallel tasks
seed_depth      Recommended: 30-45

INPUT FILE LIST (input.fofn):
Create a file listing all read files:
ls /input/*.fastq.gz > input.fofn

OUTPUT FILES:
- /output/03.ctg_graph/nd.asm.fasta      Final assembly
- /output/03.ctg_graph/nd.asm.fasta.stat Assembly statistics

MEMORY REQUIREMENTS:
- 32-64 GB per parallel job for minimap2
- Scales with genome size and coverage

EXAMPLE - Human ONT Assembly:

1. Create input.fofn:
ls /input/ont_reads.fastq.gz > /output/input.fofn

2. Create run.cfg:
cat > /output/run.cfg << 'EOF'
[General]
job_type = local
job_prefix = nextDenovo
task = all
rewrite = yes
deltmp = yes
parallel_jobs = 4
input_type = raw
read_type = ont
input_fofn = /output/input.fofn
workdir = /output

[correct_option]
read_cutoff = 1k
genome_size = 3g
sort_options = -m 40g -t 10
minimap2_options_raw = -t 10
pa_correction = 3
correction_options = -p 15

[assemble_option]
minimap2_options_cns = -t 8 -k17 -w17
nextgraph_options = -a 1
EOF

3. Run assembly:
nextDenovo /output/run.cfg

NOTES:
- Produces 98-99.8% per-base accuracy
- Use NextPolish for additional polishing
- Optimized for seed_cutoff >= 10kb
```

# PEPPER-DeepVariant (id: pepper-deepvariant)

Haplotype-aware variant calling pipeline for long-read sequencing that combines PEPPER neural network, Margin phasing, and DeepVariant for accurate SNP/indel detection with genome-wide phasing.

## Usage

```
PEPPER-Margin-DeepVariant - Long-Read Variant Calling

CONTAINER ENVIRONMENT:
- Command: run_pepper_margin_deepvariant
- Input files: /input (BAM + reference FASTA)
- Output files: /output (phased VCF/GVCF)

MAIN COMMAND:
run_pepper_margin_deepvariant call_variant   -b /input/reads.bam   -f /input/reference.fa   -o /output   -t 8   [PLATFORM_FLAG]

REQUIRED PARAMETERS:
-b/--bam: Input BAM (aligned long reads)
-f/--fasta: Reference FASTA
-o/--output_dir: Output directory
-t/--threads: Number of threads

PLATFORM FLAGS (choose one):
--ont_r9_guppy5_sup   ONT R9.4.1 Guppy 5+ super-accurate
--ont_r10_q20         ONT R10.4 Q20 chemistry
--hifi                PacBio HiFi reads

OPTIONAL PARAMETERS:
-r/--region: Target region (e.g., "chr1:1-1000000")
-g/--gvcf: Generate GVCF output
--phased_output: Generate phased variants

INPUT REQUIREMENTS:
- BAM: Aligned, sorted, indexed (.bai)
- Reference: FASTA with index (.fai)
- Aligners: minimap2 recommended
  - ONT: minimap2 -ax map-ont
  - HiFi: minimap2 -ax map-hifi

OUTPUT FILES:
- final_output.vcf.gz: Variant calls
- final_output.vcf.gz.tbi: Tabix index
- PEPPER_VARIANT_CALLS/: Intermediate PEPPER output
- MARGIN_FINAL_OUTPUT/: Phasing information
- DEEPVARIANT_FINAL_OUTPUT/: DeepVariant refinement

RUNTIME (30x human genome, GPU):
- ONT R9: 2-4 hours
- ONT R10 Q20: 1.5-3 hours
- PacBio HiFi: 1-2 hours

EXAMPLE COMMANDS:

# Oxford Nanopore R9.4.1
run_pepper_margin_deepvariant call_variant   -b /input/ont_reads.bam   -f /input/GRCh38.fa   -o /output   -t 8   --ont_r9_guppy5_sup

# Oxford Nanopore R10.4
run_pepper_margin_deepvariant call_variant   -b /input/ont_r10_reads.bam   -f /input/GRCh38.fa   -o /output   -t 8   --ont_r10_q20

# PacBio HiFi
run_pepper_margin_deepvariant call_variant   -b /input/hifi_reads.bam   -f /input/GRCh38.fa   -o /output   -t 8   --hifi

# With GVCF and phasing
run_pepper_margin_deepvariant call_variant   -b /input/reads.bam   -f /input/reference.fa   -o /output   -t 8   -g   --phased_output   --hifi

PHASING OUTPUT:
- PS tag in VCF: Phase set identifier
- HP tag in BAM: Haplotype assignment
- 85-92% of genes phased contiguously

TEST DATA (HG003 chr20 from HKU-BAL):
- BAM: http://www.bio8.cs.hku.hk/clair3/demo/quick_demo/ont/HG003_chr20_demo.bam
- BAI: http://www.bio8.cs.hku.hk/clair3/demo/quick_demo/ont/HG003_chr20_demo.bam.bai
- REF: http://www.bio8.cs.hku.hk/clair3/demo/quick_demo/ont/GRCh38_no_alt_chr20.fa
- FAI: http://www.bio8.cs.hku.hk/clair3/demo/quick_demo/ont/GRCh38_no_alt_chr20.fa.fai
```

# Prokka (id: prokka)

Rapid prokaryotic genome annotation tool that annotates bacterial, archaeal and viral genomes quickly and produces standards-compliant output files including GFF3, GenBank, FASTA, and NCBI submission formats.

## Usage

```
Prokka - Rapid Prokaryotic Genome Annotation

CONTAINER ENVIRONMENT:
- Command: prokka (in PATH)
- Input files: /input (FASTA genome sequences)
- Output files: /output (annotation results in multiple formats)
- Dependencies: Prodigal, BLAST+, HMMER3, Barrnap, Aragorn, Infernal (pre-installed)

MAIN COMMAND:
prokka /input/contigs.fasta --outdir /output --prefix PREFIX --force [OPTIONS]

IMPORTANT: Always pass --force. The container's /output directory is pre-created
and Prokka refuses to write into an existing folder without it.

REQUIRED PARAMETERS:
input.fasta         Input FASTA file with contigs/chromosomes
--outdir DIR        Output folder
--prefix STR        Filename output prefix

ORGANISM OPTIONS:
--genus STR         Genus name (improves annotation)
--species STR       Species name
--strain STR        Strain name
--plasmid STR       Plasmid name/identifier
--kingdom X         Archaea|Bacteria|Mitochondria|Viruses [default: Bacteria]

ANNOTATION OPTIONS:
--proteins FILE     FASTA/GenBank of trusted proteins to annotate from first
--hmms FILE         Trusted HMM file to annotate from
--metagenome        Improve gene predictions for fragmented genomes
--evalue NUM        Similarity e-value cutoff [default: 1e-06]
--coverage NUM      Minimum coverage on query protein [default: 80]

COMPUTATION OPTIONS:
--cpus N            Number of CPUs [default: 8]
--fast              Fast mode - skip CDS /product searching (5x faster)
--norrna            Don't run rRNA search
--notrna            Don't run tRNA search

OUTPUT OPTIONS:
--locustag STR      Locus tag prefix [default: PROKKA]
--gffver N          GFF version (1, 2, 3) [default: 3]
--addgenes          Add 'gene' features for each CDS
--force             Overwrite existing output folder

NCBI SUBMISSION:
--compliant         Force NCBI GenBank/ENA/DDBJ compliance
--centre STR        Sequencing centre ID
--mincontiglen N    Minimum contig size [NCBI needs 200] [default: 1]

INPUT FORMATS:
- FASTA nucleotide sequences (.fa, .fasta, .fna)
- Multi-contig/chromosome files supported
- Gzip compressed files supported

OUTPUT FILES (in --outdir with --prefix):
.gff        GFF3 annotations with FASTA sequences
.gbk        GenBank format (for Artemis/Apollo)
.fna        Nucleotide FASTA of input sequences
.faa        Protein FASTA of translated CDS
.ffn        Nucleotide FASTA of all features
.sqn        ASN1 format for NCBI Sequin
.tbl        Feature table for NCBI tbl2asn
.tsv        Tab-separated features (gene, product, EC, COG)
.txt        Statistics summary
.err        NCBI discrepancy report (if --compliant)
.log        Log file

FEATURE TYPES ANNOTATED:
- CDS (protein coding via Prodigal)
- rRNA (ribosomal RNA via Barrnap)
- tRNA (transfer RNA via Aragorn)
- tmRNA (transfer-messenger RNA)
- ncRNA (non-coding RNA via Infernal+Rfam)
- CRISPR arrays (via MinCED)

RUNTIME ESTIMATES (4 CPUs):
- Bacterial genome (~5 Mbp): 10-15 minutes
- Large genome (~10 Mbp): 15-25 minutes
- With --fast flag: ~5x faster

EXAMPLE - Basic Annotation:
prokka /input/contigs.fasta   --outdir /output   --prefix mygenome   --cpus 4   --force

EXAMPLE - With Organism Info:
prokka /input/contigs.fasta   --outdir /output   --prefix ecoli_k12   --genus Escherichia   --species coli   --strain K-12   --locustag ECK12   --cpus 4   --force

EXAMPLE - NCBI Submission Ready:
prokka /input/contigs.fasta   --outdir /output   --prefix submission   --compliant   --centre MyLab   --genus Salmonella   --species enterica   --mincontiglen 200   --cpus 4   --force

EXAMPLE - Viral Genome:
prokka /input/phage.fasta   --outdir /output   --prefix phage   --kingdom Viruses   --cpus 4   --force

EXAMPLE - Metagenome:
prokka /input/metagenome_contigs.fasta   --outdir /output   --prefix metagenome   --metagenome   --cpus 4   --force

NOTES:
- Default kingdom is Bacteria
- Use --proteins for closely related reference (improves accuracy)
- --compliant enforces NCBI/ENA standards
- Output prefix important for downstream tools (e.g., Roary)
```

# ProteinMPNN - Protein Sequence Design (id: proteinmpnn)

Message passing neural network for robust protein sequence design. Given a protein backbone structure, designs amino acid sequences that fold into the target structure.

## Usage

```
ProteinMPNN - Protein Sequence Design

CONTAINER ENVIRONMENT:
- Python: /app/proteinmpnn/.venv/bin/python
- Main script: /app/proteinmpnn/protein_mpnn_run.py
- Input files: /input (PDB structures)
- Output files: /output (designed sequences in FASTA format)
- Models: Pre-cached in image (~77MB total, no downloads needed)

CAPABILITIES:
- Design sequences for protein backbones
- Multi-chain protein design
- Fix specific residues or chains
- Control amino acid composition
- Score existing sequences
- Symmetric/tied position design

MAIN COMMAND:

# Basic single PDB design
/app/proteinmpnn/.venv/bin/python /app/proteinmpnn/protein_mpnn_run.py   --pdb_path /input/protein.pdb   --out_folder /output   --num_seq_per_target 10

# Design specific chains only
/app/proteinmpnn/.venv/bin/python /app/proteinmpnn/protein_mpnn_run.py   --pdb_path /input/complex.pdb   --pdb_path_chains "A C"   --out_folder /output   --num_seq_per_target 10

# Higher diversity with temperature
/app/proteinmpnn/.venv/bin/python /app/proteinmpnn/protein_mpnn_run.py   --pdb_path /input/protein.pdb   --out_folder /output   --num_seq_per_target 20   --sampling_temp "0.1 0.2 0.3"

KEY PARAMETERS:
--pdb_path: Path to input PDB file (required)
--out_folder: Output directory for sequences (required)
--pdb_path_chains: Which chains to design (e.g., "A B"). If omitted, all chains designed
--num_seq_per_target: Number of sequences to generate (default: 1)
--sampling_temp: Sampling temperature (default: "0.1"). Higher = more diversity
--seed: Random seed (0 = random)
--batch_size: Batch size for GPU. If omitted, the service selects the largest exact divisor up to 32 so all requested sequences are returned efficiently. Explicit values must divide --num_seq_per_target exactly

MODEL OPTIONS:
--model_name: v_48_002, v_48_010, v_48_020 (default), v_48_030
--use_soluble_model: Use models trained on soluble proteins only
--ca_only: Use CA-only models for CA-only structures

ADVANCED OPTIONS:
--fixed_positions_jsonl: Inline base64 JSONL input specifying fixed residues. Each line must map a structure name to chain names and positive integer residue positions, for example {"protein": {"A": [1, 5, 9]}}
--omit_AAs: Amino acids to exclude (e.g., "CW" omits Cys and Trp)
--bias_AA_jsonl: JSON file with amino acid composition bias
--tied_positions_jsonl: JSON file for symmetric/tied positions
--score_only 1: Only score existing sequences
--save_score 1: Save scores to .npy files
--save_probs 1: Save predicted probabilities
--backbone_noise: Add Gaussian noise to backbone atoms (default: 0.0)

OUTPUT FORMAT:
Sequences saved to /output/seqs/<pdb_name>.fa in FASTA format:

>PDB_NAME, score=X.XX, global_score=X.XX, fixed_chains=['B'], designed_chains=['A'], model_name=v_48_020, seed=123
ORIGINALSEQUENCE
>T=0.1, sample=1, score=X.XX, global_score=X.XX, seq_recovery=0.XX
DESIGNEDSEQUENCE1
>T=0.1, sample=2, score=X.XX, global_score=X.XX, seq_recovery=0.XX
DESIGNEDSEQUENCE2

SCORE INTERPRETATION:
- score: Average negative log probability over designed residues (lower = better)
- global_score: Average over all residues (lower = better)
- seq_recovery: Fraction of residues matching original sequence

HELPER SCRIPTS:
For batch processing, use helper scripts:

# Parse multiple PDBs into JSONL
python /app/proteinmpnn/helper_scripts/parse_multiple_chains.py   --input_path=/input/pdbs/   --output_path=/output/parsed_pdbs.jsonl

# Then run with JSONL input
/app/proteinmpnn/.venv/bin/python /app/proteinmpnn/protein_mpnn_run.py   --jsonl_path /output/parsed_pdbs.jsonl   --out_folder /output   --num_seq_per_target 10

TYPICAL WORKFLOWS:

# 1. Simple redesign of all chains
/app/proteinmpnn/.venv/bin/python /app/proteinmpnn/protein_mpnn_run.py --pdb_path /input/protein.pdb --out_folder /output --num_seq_per_target 10

# 2. Design binder (chain A) while keeping target (chain B) fixed
/app/proteinmpnn/.venv/bin/python /app/proteinmpnn/protein_mpnn_run.py --pdb_path /input/complex.pdb --pdb_path_chains "A" --out_folder /output --num_seq_per_target 20

# 3. High diversity sampling
/app/proteinmpnn/.venv/bin/python /app/proteinmpnn/protein_mpnn_run.py --pdb_path /input/protein.pdb --out_folder /output --num_seq_per_target 50 --sampling_temp "0.2 0.3"

# 4. Score existing sequence
/app/proteinmpnn/.venv/bin/python /app/proteinmpnn/protein_mpnn_run.py --pdb_path /input/protein.pdb --out_folder /output --score_only 1
```

# QUAST (id: quast)

Quality assessment tool for genome assemblies that computes comprehensive metrics with or without a reference genome including N50, misassemblies, gene coverage, and generates interactive HTML reports.

## Usage

```
QUAST - Genome Assembly Quality Assessment

CONTAINER ENVIRONMENT:
- Command: quast.py (in PATH)
- Input files: /input (assembly FASTA files, optional reference)
- Output files: /output (HTML reports, metrics, visualizations)
- NO DATABASE REQUIRED (self-contained tool)

MAIN COMMAND:
quast.py assembly1.fasta assembly2.fasta ... -o /output [OPTIONS]

REQUIRED PARAMETERS:
assemblies          One or more assembly FASTA files (positional)
-o/--output-dir     Output directory

REFERENCE OPTIONS:
-r/--reference      Reference genome FASTA (enables full analysis)
-g/--features       Gene annotation file (GFF, BED)
--gene-finding      Enable gene prediction

BASIC OPTIONS:
-t/--threads        Number of threads [default: 25% of CPUs]
-m/--min-contig     Minimum contig length [default: 500]
-l/--labels         Comma-separated assembly labels
--no-plots          Skip PDF plot generation
--no-html           Skip HTML report
--no-icarus         Skip Icarus interactive viewer

SPECIALIZED MODES:
--large             Large genomes (>100 Mbp) - optimized settings
--eukaryote         Eukaryotic gene finding
--fungus            Fungal gene finding
--meta              MetaQUAST mode for metagenomes
--scaffolds         Assemblies are scaffolds (not contigs)

READ MAPPING (optional):
-1/--pe1            Forward paired-end reads
-2/--pe2            Reverse paired-end reads
--single            Single-end reads
--pacbio            PacBio reads
--nanopore          Nanopore reads

ADVANCED OPTIONS:
--min-alignment     Minimum alignment length [default: 65]
--min-identity      Minimum alignment identity [default: 95.0]
--k-mer-stats       Compute k-mer-based quality metrics
--conserved-genes-finding  Search for universal single-copy orthologs

INPUT FORMATS:
- Assembly: FASTA (plain, gzip, bzip2)
- Reference: FASTA (gzipped supported)
- Reads: FASTQ (gzipped supported)
- Annotations: GFF v2/v3, BED

OUTPUT FILES:
report.html         Interactive HTML report (main output)
report.txt          Plain text summary
report.tsv          Tab-separated metrics table
report.pdf          PDF with plots
icarus.html         Interactive contig browser
icarus_viewers/     Supporting files for Icarus

METRICS WITHOUT REFERENCE:
- # contigs (>= various thresholds)
- Total length, Largest contig
- N50, N90, L50, L90
- GC content (%)

METRICS WITH REFERENCE:
- Genome fraction (%)
- Duplication ratio
- # misassemblies
- # mismatches per 100 kbp
- # indels per 100 kbp
- NGA50, NGA90 (reference-aware)
- # genes covered

RUNTIME ESTIMATES:
- Bacterial genome (no reference): ~5 minutes
- Bacterial genome (with reference): ~10 minutes
- Large genome with reference: ~1-4 hours

EXAMPLE - Basic Evaluation (No Reference):
quast.py /input/assembly.fasta   -o /output   -t 4

EXAMPLE - Compare Multiple Assemblies:
quast.py /input/spades.fasta /input/flye.fasta /input/megahit.fasta   -o /output   -l "SPAdes,Flye,MEGAHIT"   -t 4

EXAMPLE - With Reference:
quast.py /input/assembly.fasta   -r /input/reference.fasta   -g /input/genes.gff   -o /output   -t 4

EXAMPLE - With Reads:
quast.py /input/assembly.fasta   -r /input/reference.fasta   -1 /input/reads_R1.fastq.gz   -2 /input/reads_R2.fastq.gz   -o /output   -t 4

EXAMPLE - Large Eukaryotic Genome:
quast.py /input/assembly.fasta   -r /input/reference.fasta   --large   --eukaryote   -o /output   -t 8

EXAMPLE - Metagenome:
quast.py /input/metaspades.fasta /input/megahit.fasta   --meta   -o /output   -t 4

VIEWING RESULTS:
- Open report.html in browser for dashboard
- Open icarus.html for contig viewer
- Import report.tsv for custom analysis
```

# Raven (id: raven)

Fast de novo genome assembler for long uncorrected reads (Oxford Nanopore and PacBio) with minimal configuration requirements and low memory footprint.

## Usage

```
Raven - Fast Long-Read Assembler

CONTAINER ENVIRONMENT:
- Command: raven
- Input files: /input (FASTQ/FASTA long reads)
- Output files: stdout (FASTA assembly)

MAIN COMMAND:
raven [options] <sequences> > assembly.fasta

Assembly output is written to stdout - redirect to file.

KEY PARAMETERS:
-k/--kmer-len       Minimizer length (default: 15)
-w/--window-len     Sliding window size (default: 5)
-f/--frequency      High-frequency minimizer filter (default: 0.001)
-p/--polishing-rounds  Racon polishing iterations (default: 2)
-t/--threads        Number of threads (default: 1)
-u/--min-unitig-size   Minimum contig length (default: 9999)

OUTPUT OPTIONS:
--graphical-fragment-assembly <file>  Output GFA assembly graph

RESUME:
--resume            Continue from last checkpoint
--disable-checkpoints  Skip checkpoint creation

INPUT FORMATS:
- FASTA (plain or gzipped)
- FASTQ (plain or gzipped)
- Multiple input files supported

OUTPUT:
- FASTA format assembly to stdout
- Optional GFA graph file

MEMORY REQUIREMENTS:
- Prokaryotic genomes: <4 GB
- Larger genomes: scales with data size
- Low memory footprint compared to alternatives

FEATURES:
- Minimal configuration needed
- No genome size estimate required
- Fast runtime
- Works on uncorrected reads
- Consistently produces minimal contig counts

EXAMPLE - Basic Assembly:
raven -t 8 -p 2 /input/reads.fastq.gz > /output/assembly.fasta

EXAMPLE - With GFA Output:
raven -t 8 -p 2   --graphical-fragment-assembly /output/assembly.gfa   /input/reads.fastq.gz > /output/assembly.fasta

EXAMPLE - Multiple Input Files:
raven -t 8 -p 2   /input/reads1.fq.gz /input/reads2.fq.gz   > /output/assembly.fasta

EXAMPLE - Custom Parameters:
raven   --kmer-len 17   --window-len 7   --polishing-rounds 3   --threads 16   --min-unitig-size 10000   --graphical-fragment-assembly /output/assembly.gfa   /input/nanopore.fq.gz > /output/assembly.fasta

NOTES:
- One of the fastest assemblers with lowest memory use
- Designed for simplicity - few parameters to tune
- Reliable for chromosome assembly
- Tolerant of low-identity read sets
```

# RegVelo (id: regvelo)

GPU-ready RegVelo environment for regulatory RNA velocity and transcription factor perturbation analysis.

## Usage

```
RegVelo - GPU Regulatory RNA Velocity Analysis

CONTAINER ENVIRONMENT:
- Commands: python, ipython, jupyter, regvelo-run, regvelo-healthcheck
- Python packages: regvelo, scvi-tools 1.2.0, torch 2.5.1, scanpy, scvelo, cellrank, petsc4py, slepc4py
- Input files: /input
- Output files: /output
- GPU: Deployment-dependent NVIDIA GPU; legacy requests T4, while the phylo-hpc-tools profile uses the L4 pool. Use accelerator="gpu", devices=1 in RegVelo/scvi training scripts.

SCRIPT-FIRST EXECUTION:
python /input/run_regvelo.py

INPUTS:
- /input/run_regvelo.py: caller-provided RegVelo analysis script
- /input/adata_input.h5ad: AnnData input, usually passed as a URL/presigned S3 URL for large training data
- /input/prior_grn.parquet or /input/prior_grn.csv: optional prior GRN matrix
- /input/*.csv: optional TF lists, marker genes, annotations, or workflow metadata

OUTPUTS:
- /output/objects/: AnnData artifacts such as adata_regvelo.h5ad
- /output/model/: saved RegVelo/scvi model directories
- /output/figures/: SVG or PNG plots
- /output/tables/: CSV, parquet, JSON, or log summaries

SCRIPT REQUIREMENTS:
- Read inputs from /input and write all final artifacts under /output.
- Create output subdirectories as needed, for example /output/objects and /output/model.
- Keep large .h5ad files as URL inputs; avoid base64 for training data.
- For AnnData training, call REGVELOVI.setup_anndata(...) before model construction when layer registration is needed.
- Keep workflow-specific preprocessing, filtering, prior-GRN alignment, and plotting inside the submitted script.

OPTIONAL HELPERS:
- regvelo-healthcheck --require-cuda --json /output/regvelo_healthcheck.json
- regvelo-run is a temporary convenience wrapper for simple AnnData + prior-GRN smoke tests. Prefer submitted scripts for real workflows.
```

# RFAntibody - Structure-Based Antibody Design (id: rfantibody)

Pipeline for structure-based design of de novo antibodies and nanobodies using RFdiffusion, ProteinMPNN, and RoseTTAFold2.

## Usage

```
RFAntibody - Structure-Based de novo Antibody Design Pipeline

CONTAINER ENVIRONMENT:
- Docker-based RFAntibody with Poetry environment
- Python environment: cd /home && poetry run python
- Code location: /home (scripts/, src/, etc.)
- Weights directory: /mnt/fsx/dbs/rfantibody (FSx mount, contains model weights)
- Every job runs a server-side preflight that verifies the FSx mount, all three
  model checkpoints, and the writable output directory before GPU work starts.
- Example inputs: /mnt/fsx/dbs/rfantibody/examples (FSx mount)
- Input files: /input (job-specific input files)
- Output files: /output (job-specific output files)
- Writable temp: /tmp

PIPELINE STEPS:

1. RFdiffusion (Backbone Design):
   Generate antibody-target docks with antibody-finetuned RFdiffusion

   cd /home && poetry run python scripts/rfdiffusion_inference.py        --config-name antibody        antibody.target_pdb=/input/target.pdb        antibody.framework_pdb=/input/framework.pdb        inference.ckpt_override_path=/mnt/fsx/dbs/rfantibody/RFdiffusion_Ab.pt        'ppi.hotspot_res=[T305,T456]'        'antibody.design_loops=[L1:8-13,L2:7,L3:9-11,H1:7,H2:6,H3:5-13]'        inference.num_designs=20        inference.output_prefix=/output/design

2. ProteinMPNN (Sequence Design):
   Assign sequences to CDR loops

   cd /home && poetry run python scripts/proteinmpnn_interface_design.py        -pdbdir /output/rfdiffusion        -outpdbdir /output/mpnn        -checkpoint_path /mnt/fsx/dbs/rfantibody/ProteinMPNN_v48_noise_0.2.pt        -temperature 0.1

3. RF2 (Structure Prediction & Filtering):
   Predict structures and assess binding confidence
   Standalone jobs must declare: RFANTIBODY_RF2_INPUTS=200

   cd /home && poetry run python scripts/rf2_predict.py        input.pdb_dir=/output/mpnn        output.pdb_dir=/output/rf2        model.model_weights=/mnt/fsx/dbs/rfantibody/RF2_ab.pt        inference.num_recycles=10        +model.hotspot_fraction=0.1

HLT FILE FORMAT:
RFAntibody uses HLT-formatted PDB files with specific conventions:
- Heavy chain: chain id 'H'
- Light chain: chain id 'L'
- Target chain(s): chain id 'T'
- Chain order: Heavy, Light, Target
- PDB Remarks with CDR loop annotations (1-indexed absolute residue positions)
  Example: REMARK PDBinfo-LABEL:   32 H1

FRAMEWORKS PROVIDED (baked into Docker image):
- Nanobody: /home/scripts/examples/example_inputs/h-NbBCII10.pdb
- ScFv: /home/scripts/examples/example_inputs/hu-4D5-8_Fv.pdb
- RSV target: /home/scripts/examples/example_inputs/rsv_site3.pdb

KEY PARAMETERS:
- antibody.target_pdb: Target structure (can be cropped, leave ~10Å around site)
- antibody.framework_pdb: HLT-formatted antibody framework
- ppi.hotspot_res: Epitope residues (format: [T305,T456])
- antibody.design_loops: CDR loop length ranges (e.g., L1:8-13, H3:5-13)
- inference.num_designs: Number of designs to generate

FILTERING CRITERIA (Recommended):
- RF2 pAE < 10
- RMSD (design vs RF2 predicted) < 2Å
- Optional: Rosetta ddG < -20

QUIVER FILES (Optional):
For large-scale campaigns, use Quiver files (multi-structure format):
- qvfrompdbs *.pdb > designs.qv
- qvls designs.qv
- qvextract designs.qv
- qvscorefile designs.qv

TYPICAL RUNTIME:
- RFdiffusion: ~30-60 seconds per design
- ProteinMPNN: ~5-10 seconds per design
- RF2: ~2-5 minutes per design (with 10 recycling iterations)

DESIGN SCALE:
- Pilot runs: 20-100 designs to tune hotspots and loop lengths
- Full campaigns: 1k-10k designs for hit identification

EXAMPLE FULL PIPELINE:
# Step 1: RFdiffusion (20 designs) using example files baked into image
cd /home && poetry run python scripts/rfdiffusion_inference.py     --config-name antibody     antibody.target_pdb=/home/scripts/examples/example_inputs/rsv_site3.pdb     antibody.framework_pdb=/home/scripts/examples/example_inputs/hu-4D5-8_Fv.pdb     inference.ckpt_override_path=/mnt/fsx/dbs/rfantibody/RFdiffusion_Ab.pt     'ppi.hotspot_res=[T305,T456]'     'antibody.design_loops=[L1:8-13,L2:7,L3:9-11,H1:7,H2:6,H3:5-13]'     inference.num_designs=20     inference.output_prefix=/output/ab_des

# Step 2: ProteinMPNN (1 sequence per structure)
cd /home && poetry run python scripts/proteinmpnn_interface_design.py    -pdbdir /output    -outpdbdir /output/mpnn    -checkpoint_path /mnt/fsx/dbs/rfantibody/ProteinMPNN_v48_noise_0.2.pt    -temperature 0.1

# Step 3: RF2 prediction
# Standalone RF2 commands must declare their staged input count, for example
# RFANTIBODY_RF2_INPUTS=200. The API rejects declarations above 200.
# NOTE: rf2_predict.py uses Hydra. inference.num_recycles exists in the base
# config (plain override), but model.hotspot_fraction is NOT in the struct,
# so it must be APPENDED with a leading "+". Omitting the "+" will fail with:
#   "Could not override 'model.hotspot_fraction'. To append to your config
#    use +model.hotspot_fraction=0.1"
cd /home && poetry run python scripts/rf2_predict.py    input.pdb_dir=/output/mpnn    output.pdb_dir=/output/rf2    model.model_weights=/mnt/fsx/dbs/rfantibody/RF2_ab.pt    inference.num_recycles=10    +model.hotspot_fraction=0.1
```

# RFdiffusion - Protein Structure Generation (id: rfdiffusion)

Generative model for protein backbone design using denoising diffusion. Supports unconditional generation, motif scaffolding, binder design, and symmetric oligomer generation.

## Usage

```
RFdiffusion - Protein Structure Generation

CONTAINER ENVIRONMENT:
- Python: /app/RFdiffusion/.venv/bin/python
- Main script: /app/RFdiffusion/scripts/run_inference.py
- Input files: /input (PDB structures for scaffolding/binder design)
- Output files: /output (generated backbone structures)
- Models: /app/RFdiffusion/models (~3.9 GB, pre-cached in image)

CAPABILITIES:
- Unconditional protein generation (de novo backbones)
- Motif scaffolding (build around functional sites)
- Binder design (generate binders to target proteins)
- Symmetric oligomer generation (cyclic, dihedral, tetrahedral)
- Partial diffusion (diversify existing structures)

MAIN COMMANDS:

# 1. Unconditional monomer (100-150 residue protein)
/app/RFdiffusion/.venv/bin/python /app/RFdiffusion/scripts/run_inference.py   'contigmap.contigs=[100-150]'   inference.output_prefix=/output/monomer   inference.num_designs=10   inference.model_directory_path=/app/RFdiffusion/models

# 2. Motif scaffolding (scaffold residues 163-181 from chain A)
/app/RFdiffusion/.venv/bin/python /app/RFdiffusion/scripts/run_inference.py   inference.input_pdb=/input/motif.pdb   'contigmap.contigs=[10-40/A163-181/10-40]'   inference.output_prefix=/output/scaffold   inference.num_designs=10   inference.model_directory_path=/app/RFdiffusion/models

# 3. Binder design (70-100 residue binder to chain B)
/app/RFdiffusion/.venv/bin/python /app/RFdiffusion/scripts/run_inference.py   inference.input_pdb=/input/target.pdb   'contigmap.contigs=[B1-100/0 70-100]'   'ppi.hotspot_res=[B30,B33,B34]'   inference.output_prefix=/output/binder   inference.num_designs=100   inference.model_directory_path=/app/RFdiffusion/models

CONTIG SYNTAX:
- [100-150]: Generate 100-150 residue protein (length sampled)
- [A10-25]: Use residues 10-25 from chain A of input PDB
- [10-40/A163-181/10-40]: Flank motif with generated residues
- /0 : Chain break (space after /0 is required)
- [B1-100/0 70-100]: Target chain B, generate 70-100 residue binder

KEY PARAMETERS:
- contigmap.contigs: Protein structure definition (required)
- inference.output_prefix: Output file path/prefix (required)
- inference.num_designs: Number of designs to generate (default: 10)
- inference.input_pdb: Input PDB for scaffolding/binders
- inference.model_directory_path: Always /app/RFdiffusion/models
- ppi.hotspot_res: Target contact residues for binder design [A30,A33]
- diffuser.T: Diffusion steps (default: 50)

AVAILABLE MODELS (in /app/RFdiffusion/models):
- Base_ckpt.pt: Unconditional generation (default)
- Complex_base_ckpt.pt: Binder design
- Complex_beta_ckpt.pt: Diverse binder topologies
- ActiveSite_ckpt.pt: Small motifs (<20 residues)
- InpaintSeq_ckpt.pt: Sequence inpainting
- Complex_Fold_base_ckpt.pt: Fold conditioning

MODEL OVERRIDE (for specialized tasks):
inference.ckpt_override_path=/app/RFdiffusion/models/ActiveSite_ckpt.pt

NOISE REDUCTION (improves quality, reduces diversity):
denoiser.noise_scale_ca=0.5 denoiser.noise_scale_frame=0.5

OUTPUT FILES:
- {prefix}_0.pdb: Backbone structure (all glycines, no sidechains)
- {prefix}_0.trb: Metadata (pickle format with contig mapping)
- traj/: Diffusion trajectory files (optional)

SYMMETRIC OLIGOMERS:
# Cyclic symmetry (C4)
/app/RFdiffusion/.venv/bin/python /app/RFdiffusion/scripts/run_inference.py   --config-name symmetry   inference.symmetry=c4   'contigmap.contigs=[400]'   inference.output_prefix=/output/c4_oligomer   inference.model_directory_path=/app/RFdiffusion/models

PARTIAL DIFFUSION (diversify existing structure):
/app/RFdiffusion/.venv/bin/python /app/RFdiffusion/scripts/run_inference.py   inference.input_pdb=/input/design.pdb   'contigmap.contigs=[100-100]'   diffuser.partial_T=20   inference.output_prefix=/output/diversified   inference.model_directory_path=/app/RFdiffusion/models

TYPICAL WORKFLOWS:

# 1. De novo protein design
# Step 1: Generate backbone with RFdiffusion
# Step 2: Design sequences with ProteinMPNN

# 2. Binder design campaign
# Generate 100-1000 binder backbones
# Design 10 sequences per backbone with ProteinMPNN
# Filter by pAE_interaction < 10

# 3. Motif scaffolding
# Scaffold functional motif with RFdiffusion
# Fix motif residues, design rest with ProteinMPNN

NOTES:
- Outputs are backbone-only (all glycines) - use ProteinMPNN for sequences
- First run caches IGSO3 calculations (takes a few minutes)
- For binder design, crop target around interface site (~10A margin)
- Use hotspot residues to control binding site location
- Reduce noise (noise_scale_*) for higher quality, less diversity
```

# Salmon (id: salmon)

Highly-accurate, memory-efficient transcript quantification tool for RNA-seq that uses quasi-mapping and selective alignment with two-phase statistical inference to rapidly estimate transcript-level expression while accounting for experimental biases.

## Usage

```
Salmon - Fast Transcript Quantification

CONTAINER ENVIRONMENT:
- Command: salmon (in PATH)
- Input files: /input (transcriptome FASTA, FASTQ reads)
- Output files: /output (quantification results)

MAIN COMMANDS:

1. BUILD INDEX:
salmon index   -t /input/transcriptome.fa   -i /output/salmon_index   -k 31   -p 4

2. BUILD INDEX WITH DECOYS (recommended):
salmon index   -t /input/gentrome.fa   -i /output/salmon_index   --decoys /input/decoys.txt   -k 31   -p 4

3. QUANTIFY PAIRED-END:
salmon quant   -i /input/salmon_index   -l A   -1 /input/reads_1.fq.gz   -2 /input/reads_2.fq.gz   --validateMappings   -p 4   -o /output/quant

4. QUANTIFY SINGLE-END:
salmon quant   -i /input/salmon_index   -l A   -r /input/reads.fq.gz   --validateMappings   -p 4   -o /output/quant

5. QUANTIFY WITH BIAS CORRECTION:
salmon quant   -i /input/salmon_index   -l A   -1 /input/reads_1.fq.gz   -2 /input/reads_2.fq.gz   --validateMappings   --seqBias   --gcBias   -p 4   -o /output/quant

INDEX PARAMETERS:
-t FILE           Transcriptome FASTA (required)
-i DIR            Output index directory (required)
--decoys FILE     Decoy sequence names (one per line)
-k INT            K-mer size (default: 31)
-p INT            Number of threads

QUANTIFICATION PARAMETERS:
-i DIR            Salmon index directory (required)
-l LIBTYPE        Library type (A=auto, IU=unstranded, ISR=stranded)
-1 FILE           First mate FASTQ (paired-end)
-2 FILE           Second mate FASTQ (paired-end)
-r FILE           Single-end FASTQ
-o DIR            Output directory (required)
-p INT            Number of threads
--validateMappings   Enable selective alignment (recommended)

BIAS CORRECTION:
--seqBias         Correct sequence-specific bias
--gcBias          Correct GC content bias
--posBias         Model position-specific bias

ADVANCED OPTIONS:
--numBootstraps INT    Bootstrap samples for variance (default: 0)
--numGibbsSamples INT  Gibbs samples (alternative to bootstrap)
--dumpEq              Output equivalence classes
--writeUnmappedNames  Log unmapped reads

LIBRARY TYPE CODES:
A    Automatic detection (recommended)
IU   Inward, unstranded (standard Illumina)
ISR  Inward, stranded, reverse
ISF  Inward, stranded, forward
U    Unstranded (single-end)

INPUT FORMATS:
- Transcriptome: FASTA (supports gzip)
- Reads: FASTQ (supports gzip)
- Decoys: Plain text (one name per line)

OUTPUT FILES:
quant.sf           Primary quantification (TSV)
  - Name: Transcript ID
  - Length: Transcript length
  - EffectiveLength: Bias-adjusted length
  - TPM: Transcripts per million
  - NumReads: Estimated read count
cmd_info.json      Command parameters
aux_info/          Auxiliary metadata
  - meta_info.json
  - lib_format_counts.json

RUNTIME (human transcriptome, 4 threads):
- Index building: ~30-60 minutes
- 100M reads quantification: 30-60 minutes

MEMORY REQUIREMENTS:
- Index building: 4-8 GB
- Quantification: 4-8 GB

EXAMPLE WORKFLOW:
# Quantify with bias correction and bootstraps
salmon quant   -i /input/salmon_index   -l A   -1 /input/sample_R1.fq.gz   -2 /input/sample_R2.fq.gz   --validateMappings   --seqBias   --gcBias   --numBootstraps 30   -p 4   -o /output/salmon_quant && cat /output/salmon_quant/quant.sf | head -20
```

# Sniffles (id: sniffles)

Structural variant caller for long-read sequencing (PacBio/ONT) that detects deletions, insertions, duplications, inversions, and translocations with population-level multi-sample support.

## Usage

```
Sniffles2 - Long-Read Structural Variant Detection

CONTAINER ENVIRONMENT:
- Executable: sniffles (in PATH)
- Version: 2.4
- Input files: /input (BAM/CRAM alignments)
- Output files: /output (VCF, SNF files)
- Working directory: /data

PRE-INSTALLED DATABASES (/mnt/fsx/dbs/sniffles/):
- human_GRCh38_no_alt_analysis_set.trf.bed  (7.3 MB) - Tandem repeat annotations for GRCh38/hg38
- human_hs37d5.trf.bed                      (6.4 MB) - Tandem repeat annotations for GRCh37/hg19

These tandem repeat annotations improve SV calling accuracy in repetitive regions.
Use --tandem-repeats /mnt/fsx/dbs/sniffles/<file>.bed to enable.

SUPPORTED PLATFORMS:
- PacBio (HiFi and CLR)
- Oxford Nanopore Technologies (ONT)

SV TYPES DETECTED:
- DEL: Deletions
- INS: Insertions
- DUP: Duplications
- INV: Inversions
- BND: Breakends/Translocations

MAIN COMMAND:
sniffles -i <input.bam> -v <output.vcf> [OPTIONS]

KEY PARAMETERS:

Input/Output:
  -i, --input FILE         Input BAM/CRAM (sorted, indexed)
  -v, --vcf FILE           Output VCF file
  --snf FILE               Output SNF file (for multi-sample)
  --reference FILE         Reference FASTA (for DEL sequences)

Detection Thresholds:
  --minsupport INT|AUTO    Min supporting reads (default: auto)
  --minsvlen INT           Min SV length (default: 50)
  --mapq INT               Min mapping quality (default: 20)

Output Options:
  --output-rnames          Include read names in output
  --no-qc                  Skip quality control annotations

Specialized Modes:
  --mosaic                 Detect non-germline/somatic SVs
  --genotype-vcf FILE      Force-call/genotype known SVs

Performance:
  --threads INT            CPU threads (default: 4)

Tandem Repeats:
  --tandem-repeats FILE    BED annotation for better calling in TRs

MULTI-SAMPLE WORKFLOW:

Step 1 - Generate SNF files per sample:
sniffles --input sample1.bam --snf sample1.snf
sniffles --input sample2.bam --snf sample2.snf

Step 2 - Merge across samples:
sniffles --input sample1.snf sample2.snf --vcf multisample.vcf

Or with sample list file:
sniffles --input samples.tsv --vcf multisample.vcf

INPUT REQUIREMENTS:
- BAM/CRAM: Sorted, indexed
- Aligned with: minimap2 or ngmlr
- Coverage: 10x+ (30x+ recommended)
- Long reads only (not short reads)

OUTPUT FORMATS:
- VCF: Standard SV VCF with SVTYPE, SVLEN, etc.
- SNF: Sniffles Native Format (for multi-sample)

VCF ANNOTATIONS:
- SVTYPE: DEL, INS, DUP, INV, BND
- SVLEN: SV length (negative for deletions)
- SUPPORT: Number of supporting reads
- AF: Allele frequency
- RNAMES: Supporting read names (if enabled)

RUNTIME ESTIMATES (4 threads):
- Human WGS (30x): 30-60 minutes
- Per chromosome: 5-10 minutes
- Multi-sample merge: 5-15 minutes

EXAMPLE COMMANDS:

# Basic SV calling
sniffles -i /input/sample.bam -v /output/svs.vcf

# With reference for DEL sequences
sniffles -i /input/sample.bam   --reference /input/reference.fasta   -v /output/svs.vcf

# With pre-installed tandem repeat annotations (GRCh38)
sniffles -i /input/sample.bam   --tandem-repeats /mnt/fsx/dbs/sniffles/human_GRCh38_no_alt_analysis_set.trf.bed   -v /output/svs.vcf

# Include read names
sniffles -i /input/sample.bam   --output-rnames   -v /output/svs.vcf

# Mosaic/somatic mode
sniffles -i /input/sample.bam   --mosaic   -v /output/mosaic_svs.vcf

# Force-call known SVs
sniffles -i /input/sample.bam   --genotype-vcf /input/known_svs.vcf   -v /output/genotyped.vcf

# Multi-sample: Step 1 - Generate SNF
sniffles --input /input/sample1.bam --snf /output/sample1.snf
sniffles --input /input/sample2.bam --snf /output/sample2.snf

# Multi-sample: Step 2 - Merge
sniffles --input /output/sample1.snf /output/sample2.snf   --vcf /output/population.vcf

# With custom min support
sniffles -i /input/sample.bam   --minsupport 5   --minsvlen 100   -v /output/filtered_svs.vcf

NOTES:
- Sniffles2 is the current version (not Sniffles1)
- Use tandem repeat annotations for better accuracy
- SNF format enables efficient multi-sample calling
- For small variants use Longshot
- Recommended aligners: minimap2 -ax map-ont or map-hifi
```

# SPAdes (id: spades)

St. Petersburg genome assembler for Illumina and IonTorrent data with support for hybrid assemblies incorporating PacBio and Oxford Nanopore long reads. Supports isolate, metagenomic, plasmid, single-cell, and RNA assembly modes.

## Usage

```
SPAdes - De Novo Genome Assembler

CONTAINER ENVIRONMENT:
- Command: spades.py
- Input files: /input (FASTQ/FASTA reads)
- Output files: /output (assembled contigs/scaffolds)

ASSEMBLY MODES:
--isolate       High-coverage isolate/multi-cell data (recommended for bacteria)
--sc            Single-cell MDA-amplified data
--meta          Metagenomic assembly
--plasmid       Plasmid extraction from WGS
--metaplasmid   Extrachromosomal elements from metagenomes
--rna           RNA-Seq transcriptome assembly
--corona        HMM-guided coronaviral assembly

MAIN COMMAND:
spades.py [mode] -1 reads_R1.fq.gz -2 reads_R2.fq.gz -o /output -t 16 -m 128

KEY PARAMETERS:
-1/-2           Paired-end forward/reverse reads
--12            Interleaved paired reads
-s              Unpaired/single reads
-o              Output directory (required)
-t              Number of threads (default: 16)
-m              Memory limit in GB (default: 250)
-k              K-mer sizes (odd, <128, ascending)
--careful       Reduces mismatches/indels (recommended for isolates)

HYBRID ASSEMBLY:
--pacbio        PacBio CLR reads
--nanopore      Oxford Nanopore reads

PIPELINE CONTROL:
--only-error-correction  Run error correction only
--only-assembler         Skip error correction
--continue               Resume from last checkpoint

INPUT FORMATS:
- FASTQ/FASTA (uncompressed or gzipped)
- SRA files (read directly)
- Up to 9 libraries via command line

OUTPUT FILES:
- scaffolds.fasta       Final scaffolds (primary output)
- contigs.fasta         Assembled contigs
- assembly_graph.gfa    Assembly graph (GFA 1.2)
- assembly_graph.fastg  Assembly graph (FASTG)

RUNTIME (E. coli, 100x):
- Error correction: 30-75 minutes
- Assembly: 10-20 minutes

EXAMPLE - Bacterial Isolate:
spades.py --isolate --careful   -1 /input/reads_R1.fastq.gz   -2 /input/reads_R2.fastq.gz   -o /output   -t 16 -m 64

EXAMPLE - Hybrid Assembly:
spades.py --isolate   -1 /input/illumina_R1.fastq.gz   -2 /input/illumina_R2.fastq.gz   --nanopore /input/ont_reads.fastq.gz   -o /output   -t 16 -m 128 --careful

EXAMPLE - Metagenome:
spades.py --meta   -1 /input/meta_R1.fastq.gz   -2 /input/meta_R2.fastq.gz   -o /output   -t 32 -m 250
```

# StringTie (id: stringtie)

Fast and efficient transcript assembler and quantification tool that reconstructs transcripts from RNA-seq alignments using network flow algorithms, supporting both short and long reads with 3-50x faster performance than comparable tools.

## Usage

```
StringTie - Transcript Assembly and Quantification

CONTAINER ENVIRONMENT:
- Command: stringtie (in PATH)
- Input files: /input (sorted BAM alignments)
- Output files: /output (GTF transcripts, expression tables)

MAIN COMMANDS:

1. BASIC TRANSCRIPT ASSEMBLY:
stringtie /input/aligned.bam \
  -o /output/transcripts.gtf \
  -p 8

2. GUIDED ASSEMBLY WITH REFERENCE (recommended):
stringtie /input/aligned.bam \
  -G /mnt/fsx/dbs/annotations/grch38.gtf \
  -o /output/transcripts.gtf \
  -p 8

3. QUANTIFICATION ONLY (known transcripts):
stringtie /input/aligned.bam \
  -e \
  -G /mnt/fsx/dbs/annotations/grch38.gtf \
  -o /output/transcripts.gtf \
  -p 8

4. WITH BALLGOWN OUTPUT (for differential expression):
stringtie /input/aligned.bam \
  -e -B \
  -G /mnt/fsx/dbs/annotations/grch38.gtf \
  -o /output/transcripts.gtf \
  -p 8

5. MERGE MULTIPLE ASSEMBLIES:
# First, create list of GTF files (one per line)
stringtie --merge \
  -G /mnt/fsx/dbs/annotations/grch38.gtf \
  -o /output/merged.gtf \
  -p 8 \
  /input/assembly_list.txt

6. LONG-READ ASSEMBLY (ONT, PacBio):
stringtie /input/long_reads.bam \
  -L \
  -G /mnt/fsx/dbs/annotations/grch38.gtf \
  -o /output/transcripts.gtf \
  -p 8

7. HYBRID SHORT + LONG READ:
stringtie --mix /input/short.bam /input/long.bam \
  -G /mnt/fsx/dbs/annotations/grch38.gtf \
  -o /output/transcripts.gtf \
  -p 8

KEY PARAMETERS:
-o FILE                   Output GTF file (required)
-G FILE                   Reference annotation GTF (recommended)
-p INT                    Number of threads (default: 1)
-l STR                    Label prefix for output transcripts (default: STRG)

ASSEMBLY OPTIONS:
-f FLOAT                  Min isoform fraction (default: 0.01)
-m INT                    Min transcript length (default: 200)
-c FLOAT                  Min coverage for multi-exon (default: 1.0)
-s FLOAT                  Min coverage for single-exon (default: 4.75)

QUANTIFICATION OPTIONS:
-e                        Expression estimation only (requires -G)
-B                        Output Ballgown tables (*.ctab files)
-b DIR                    Ballgown output directory

MERGE OPTIONS:
--merge                   Merge mode (combine GTF files)
-F FLOAT                  Min FPKM threshold (default: 1.0)
-T FLOAT                  Min TPM threshold (default: 1.0)
-g INT                    Gap between transcripts to merge (default: 250)

LONG-READ OPTIONS:
-L                        Long-read mode
--mix                     Hybrid short + long read mode

INPUT REQUIREMENTS:
- BAM must be coordinate-sorted (samtools sort)
- BAM should have XS tag for spliced alignments
- Use HISAT2 with --dta flag for best results
- Reference annotation highly recommended

OUTPUT FILES:
transcripts.gtf           Assembled/quantified transcripts
  - transcript_id         Transcript identifier
  - gene_id               Gene identifier
  - cov                   Coverage
  - FPKM                  Fragments per kilobase per million
  - TPM                   Transcripts per million

BALLGOWN OUTPUT (-B flag):
e_data.ctab               Exon-level data
i_data.ctab               Intron data
t_data.ctab               Transcript-level data (FPKM, TPM, cov)
e2t.ctab                  Exon-to-transcript mapping
i2t.ctab                  Intron-to-transcript mapping

TYPICAL WORKFLOW FOR DIFFERENTIAL EXPRESSION:
1. Align: hisat2 --dta -x index -1 R1.fq -2 R2.fq | samtools sort > sample.bam
2. Assemble per-sample: stringtie -G ref.gtf -o sample.gtf sample.bam
3. Merge: stringtie --merge -G ref.gtf -o merged.gtf gtf_list.txt
4. Quantify: stringtie -e -B -G merged.gtf -o sample_quant.gtf sample.bam
5. Count matrix: prepDE.py -i sample_list.txt
6. DESeq2: Load gene_count_matrix.csv into R

RUNTIME (human sample, 8 threads):
- Assembly: 10-30 minutes
- Quantification only (-e): 5-15 minutes
- Merge: 5-10 minutes

MEMORY REQUIREMENTS:
- Typical: 4-8 GB
- Large samples: 8-16 GB
- Much more efficient than comparable tools (17x less than Scallop)
```

# ThermoMPNN - Protein Stability Prediction (id: thermompnn)

Graph neural network trained with transfer learning to predict changes in stability (ddG) for protein point mutants.

## Usage

```
ThermoMPNN - Protein Stability Prediction

CONTAINER ENVIRONMENT:
- Code location: /home
- Python environment: Virtualenv at /opt/venv (activated by default)
- Model weights: /home/models/thermoMPNN_default.pt (37MB, baked into image)
- Input files: /input (job-specific input files)
- Output files: /output (job-specific output files)

MAIN SCRIPT:
The primary inference script is /home/analysis/custom_inference.py

This performs site-saturation mutagenesis (SSM) on a given PDB structure,
predicting ddG for all possible single point mutations.

EXAMPLE COMMAND:
python /home/analysis/custom_inference.py     --pdb /input/protein.pdb     --chain A     --model_path /home/models/thermoMPNN_default.pt     --out_dir /output

PARAMETERS:
- --pdb: Path to input PDB file (required)
- --chain: Chain ID to analyze (default: A, will auto-detect first chain if unspecified)
- --model_path: Path to model weights (default: /home/models/thermoMPNN_default.pt)
- --out_dir: Output directory for results (default: ./)

INPUT FORMAT:
- Standard PDB file with protein structure
- Can be multi-chain, but specify which chain to analyze
- Must contain valid amino acid residues

OUTPUT FORMAT:
- CSV file: /output/<pdb_name>_custom_preds.csv
- Columns: Model, Dataset, ddG_pred, position, wildtype, mutation
- One row per possible point mutation
- ddG_pred: Predicted change in stability (kcal/mol)
  - Negative values = stabilizing mutations
  - Positive values = destabilizing mutations

TYPICAL RUNTIME:
- Small protein (~100 residues): ~30-60 seconds
- Medium protein (~200 residues): ~1-2 minutes
- Large protein (~500 residues): ~5-10 minutes

NOTES:
- Requires GPU for inference
- Performs exhaustive site-saturation mutagenesis (19 mutations per position)
- Model trained on Megascale dataset with transfer learning from ProteinMPNN
- Best for single point mutation predictions
- For double mutants, see ThermoMPNN-D
- For indels, see ThermoMPNN-I
```

# Trinity (id: trinity)

De novo RNA-Seq transcriptome assembler using three sequential modules (Inchworm, Chrysalis, Butterfly) to reconstruct full-length transcripts from Illumina paired-end reads without a reference genome.

## Usage

```
Trinity - RNA-Seq De Novo Transcriptome Assembly

CONTAINER ENVIRONMENT:
- Command: Trinity
- Input files: /input (paired-end FASTQ)
- Output files: /output/Trinity.fasta

MAIN COMMAND:
Trinity --seqType fq --max_memory 100G   --left reads_R1.fq.gz --right reads_R2.fq.gz   --CPU 16 --output /output

REQUIRED PARAMETERS:
--seqType       Sequence type: fq (fastq) or fa (fasta)
--max_memory    Maximum memory (e.g., 50G, 200G)
--left/--right  Paired-end read files
  OR
--single        Single-end reads
  OR
--samples_file  Tab-delimited file for multiple samples

KEY PARAMETERS:
--CPU           Number of threads (default: 2, Inchworm capped at 6)
--output        Output directory (must contain "trinity")
--min_contig_length  Minimum transcript length (default: 200)
--SS_lib_type   Strand-specific library type:
                - Paired: RF (dUTP, most common) or FR
                - Single: R or F
--trimmomatic   Enable adapter trimming and quality filtering
--normalize_reads    In silico normalization (default: enabled)
--no_normalize_reads Disable normalization
--jaccard_clip  Recommended for gene-dense genomes (fungi)
--full_cleanup  Keep only Trinity.fasta, remove intermediates

SAMPLES FILE FORMAT (tab-delimited):
condition_A  rep1  condA_rep1_R1.fq.gz  condA_rep1_R2.fq.gz
condition_A  rep2  condA_rep2_R1.fq.gz  condA_rep2_R2.fq.gz
condition_B  rep1  condB_rep1_R1.fq.gz  condB_rep1_R2.fq.gz

OUTPUT FILES:
- Trinity.fasta         Final assembled transcripts
- corrected/            Quality-trimmed reads (if trimmomatic)

MEMORY REQUIREMENTS:
~1 GB RAM per 1 million paired-end reads
- Minimum production: 256-512 GB RAM
- Hundreds of GB temporary disk space

RUNTIME:
~0.5-1 hour per million read pairs

EXAMPLE - Basic Assembly:
Trinity --seqType fq --max_memory 100G   --left /input/reads_R1.fq.gz   --right /input/reads_R2.fq.gz   --CPU 16   --output /output

EXAMPLE - Strand-Specific (dUTP):
Trinity --seqType fq --max_memory 100G   --left /input/reads_R1.fq.gz   --right /input/reads_R2.fq.gz   --SS_lib_type RF   --CPU 16   --trimmomatic   --output /output

EXAMPLE - Fungal Genome (gene-dense):
Trinity --seqType fq --max_memory 100G   --left /input/fungal_R1.fq.gz   --right /input/fungal_R2.fq.gz   --SS_lib_type RF   --CPU 16   --trimmomatic   --jaccard_clip   --output /output
```

# Unicycler (id: unicycler)

Hybrid assembly pipeline for bacterial isolate genomes combining Illumina short reads and long reads (PacBio/Nanopore) for complete genome assemblies. Optimized for bacterial genomes only.

## Usage

```
Unicycler - Bacterial Hybrid Assembler

CONTAINER ENVIRONMENT:
- Command: unicycler
- Input files: /input (FASTQ short/long reads)
- Output files: /output (assembly.fasta, assembly.gfa)

NOTE: Designed exclusively for bacterial isolate genomes.
Do NOT use for eukaryotic genomes or metagenomes.

ASSEMBLY MODES:

1. Illumina-only:
unicycler -1 short_R1.fq.gz -2 short_R2.fq.gz -o /output

2. Long-read-only:
unicycler -l long_reads.fq.gz -o /output

3. Hybrid (recommended):
unicycler -1 short_R1.fq.gz -2 short_R2.fq.gz -l long_reads.fq.gz -o /output

KEY PARAMETERS:
-1              Forward Illumina reads (FASTQ)
-2              Reverse Illumina reads (FASTQ)
-s              Unpaired Illumina reads
-l              Long reads (PacBio/Nanopore FASTQ/FASTA)
-o/--out        Output directory (required)
-t/--threads    CPU threads (default: 8)
--mode          Assembly mode:
                - conservative (fewer contigs, lowest misassembly)
                - normal (balanced, default)
                - bold (most contigs merged, higher misassembly risk)
--min_fasta_length  Minimum contig length (default: 100)
--keep          File retention level 0-3 (default: 1)

OUTPUT FILES:
- assembly.fasta    Final assembled contigs
- assembly.gfa      Assembly graph (viewable in Bandage)
- unicycler.log     Detailed execution log

MEMORY/CPU:
- Minimum: 13 GB free RAM
- Recommended: 16+ GB RAM, 8+ threads
- Runtime: 1-12 hours depending on complexity

COVERAGE RECOMMENDATIONS:
- Illumina: 50-100x
- Long reads: 8x+ (subsample >100x with Filtlong)

EXAMPLE - Hybrid Assembly:
unicycler   -1 /input/illumina_R1.fq.gz   -2 /input/illumina_R2.fq.gz   -l /input/nanopore.fq.gz   -o /output   -t 16   --mode normal

EXAMPLE - Illumina-Only:
unicycler   -1 /input/illumina_R1.fq.gz   -2 /input/illumina_R2.fq.gz   -o /output   -t 8

EXAMPLE - Conservative Mode:
unicycler   -1 /input/illumina_R1.fq.gz   -2 /input/illumina_R2.fq.gz   -l /input/pacbio.fq.gz   -o /output   -t 16   --mode conservative
```

# Verkko (id: verkko)

Telomere-to-telomere hybrid genome assembler for PacBio HiFi and Oxford Nanopore ultra-long reads with support for Hi-C and trio phasing. Designed for complete chromosome assembly.

## Usage

```
Verkko - T2T Genome Assembler

CONTAINER ENVIRONMENT:
- Command: verkko
- Input files: /input (HiFi + ONT reads)
- Output files: /output (assembly.fasta)

MAIN COMMAND:
verkko -d /output --hifi hifi.fq.gz --nano ont_ul.fq.gz

REQUIRED PARAMETERS:
-d              Output work directory
--hifi          PacBio HiFi read files (required)

STRONGLY RECOMMENDED:
--nano          ONT ultra-long reads (for scaffolding)

PHASING OPTIONS:
Hi-C:
--hic1          Hi-C read pairs R1
--hic2          Hi-C read pairs R2

Trio:
--hap-kmers     Parental hapmer databases from Merqury
                Format: paternal.meryl maternal.meryl trio

PoreC:
--porec         PoreC sequencing reads

KEY PARAMETERS:
--screen        Filter contaminants (use 'human' for human)
--screen-human-contaminants  Convenience flag for human
--haploid       Haploid mode (no phasing)
--telomere-motif  Telomere motif (default: CCCTAA for vertebrates)

INPUT REQUIREMENTS:
- HiFi: 30-100x coverage (downsample >200x)
- ONT ultra-long: 30-50x recommended
- Hi-C: paired-end reads for phasing

OUTPUT FILES:
- assembly.fasta              Final assembly
- assembly.haplotype1.fasta   Haplotype 1 (if phased)
- assembly.haplotype2.fasta   Haplotype 2 (if phased)
- assembly.homopolymer-compressed.gfa  Assembly graph
- assembly.scfmap             Sequence-to-node mapping

MEMORY REQUIREMENTS:
- Bacterial: ~16 GB
- Human genome: 500 GB - 1 TB recommended
- Very compute intensive

EXAMPLE - Basic HiFi + ONT:
verkko -d /output   --hifi /input/hifi_reads.fq.gz   --nano /input/ont_ultralong.fq.gz

EXAMPLE - Human with Hi-C Phasing:
verkko -d /output   --hifi /input/hifi/*.fq.gz   --nano /input/ont_ul/*.fq.gz   --hic1 /input/hic/*R1*.fq.gz   --hic2 /input/hic/*R2*.fq.gz   --screen human

EXAMPLE - Trio Phasing:
verkko -d /output   --hifi /input/hifi/*.fq.gz   --nano /input/ont/*.fq.gz   --hap-kmers /input/paternal.meryl /input/maternal.meryl trio

EXAMPLE - E. coli Test:
verkko -d /output   --hifi /input/ecoli_hifi.fq.gz   --nano /input/ecoli_ont.fq.gz
```

# wtdbg2 (Redbean) (id: wtdbg2)

Fast de novo assembler for long noisy reads using fuzzy Bruijn graph approach. Works directly on raw uncorrected PacBio or Oxford Nanopore reads without error correction step.

## Usage

```
wtdbg2 (Redbean) - Fast Long-Read Assembler

CONTAINER ENVIRONMENT:
- Commands: wtdbg2 (assembler), wtpoa-cns (consensus)
- Input files: /input (FASTQ/FASTA long reads)
- Output files: /output (assembled contigs)

TWO-STEP ASSEMBLY PROCESS:

Step 1 - Assembly (wtdbg2):
wtdbg2 -x <preset> -g <size> -i reads.fq -fo prefix -t threads

Step 2 - Consensus (wtpoa-cns):
wtpoa-cns -i prefix.ctg.lay.gz -fo output.fa -t threads

TECHNOLOGY PRESETS (-x):
rs      PacBio RSII
sq      PacBio Sequel
ccs     PacBio CCS/HiFi
ont     Oxford Nanopore

REQUIRED PARAMETERS:
-x              Technology preset (required)
-g              Genome size estimate (e.g., 4.6m, 3g)
-i              Input reads (FASTA/FASTQ, gzip OK)
-fo             Output file prefix
-t              Number of threads

KEY PARAMETERS:
-L              Minimum read length (recommend 5000 for PacBio)
-k              K-mer length for overlap detection
-p              Homopolymer-compressed k-mer length
-S              K-mer sampling rate (increase for low coverage)
-e              Minimum read coverage for edges (default: 3)
-A              Help with low coverage data

OUTPUT FILES:
- prefix.ctg.lay.gz    Contig layout (intermediate)
- prefix.ctg.fa        Final consensus sequences

MEMORY REQUIREMENTS:
- E. coli (4.6 Mb): ~1 GB
- C. elegans (100 Mb): 64 GB
- Human (3 Gb): 215-340 GB
- Large genomes: 1+ TB

EXAMPLE - E. coli Nanopore:
# Step 1: Assembly
wtdbg2 -x ont -g 4.6m -t 16   -i /input/nanopore.fq.gz   -fo /output/ecoli

# Step 2: Consensus
wtpoa-cns -t 16   -i /output/ecoli.ctg.lay.gz   -fo /output/ecoli.ctg.fa

EXAMPLE - Human PacBio Sequel:
# Step 1: Assembly
wtdbg2 -x sq -g 3g -t 32 -L 5000   -i /input/pacbio.fq.gz   -fo /output/human

# Step 2: Consensus
wtpoa-cns -t 32   -i /output/human.ctg.lay.gz   -fo /output/human.ctg.fa

COMBINED COMMAND:
wtdbg2 -x ont -g 5m -t 16 -i /input/reads.fq.gz -fo /output/asm && wtpoa-cns -t 16 -i /output/asm.ctg.lay.gz -fo /output/assembly.fa
```
