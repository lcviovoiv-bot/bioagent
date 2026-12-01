# View genomics and imaging files

> Inspect variant calls, read alignments, plasmid maps, and whole-slide pathology images directly in the browser

Select a file in the task **Results** panel to open it beside the conversation, or click **Download** to work locally.

## Supported built-in viewers

| Viewer | Supported formats |
| - | - |
| **Genome browser (IGV)** | `.vcf`, `.bam`, `.cram`, `.sam`, `.bcf`, `.bed`, `.gff`, `.gff3`, `.gtf`, `.bedgraph`, `.bg`, `.wig`, `.bw`, `.bigwig`, `.bb`, `.bigbed` |
| **Sequence map (SeqViz)** | `.gb`, `.gbk`, `.genbank`, `.ape`, `.dna`, `.sbol`, `.seq`, plus FASTA (`.fa`, `.fasta`, `.fna`, `.faa`) whose filename includes `plasmid`, `vector`, `gene`, `sequence`, `seq`, `construct`, `insert`, or `clone` |
| **Whole-slide viewer (WSI)** | `.svs` |
| **Scientific TIFF** | `.tif`, `.tiff` |

FASTA files without construct-related keywords open as plain text for quick copying.
