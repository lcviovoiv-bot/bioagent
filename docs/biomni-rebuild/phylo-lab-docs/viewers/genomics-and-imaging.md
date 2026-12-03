# View genomics and imaging files

> Open variant calls, read alignments, plasmid maps and whole-slide images from a task's results without downloading them

BioAgent opens genomics and imaging files in built-in viewers: a genome browser
for variants and reads, a sequence map for plasmids, and a deep-zoom viewer for
pathology slides. You can check a result in the browser before you decide to
download it.

To open any of these files, select its name in the task's **Results** panel.
The file opens in its own tab next to the chat. Use the tab's
**Download** button when you want the file itself.

| Viewer | Opens these files |
| - | - |
| Genome browser | `.vcf`, `.bam`, `.cram`, `.bed`, `.gff`, `.gff3`, `.gtf`, `.bedgraph`, `.bg`, `.wig`, `.bw`, `.bigwig`, `.bb`, `.bigbed` |
| Sequence map | `.gb`, `.gbk`, `.genbank`, `.ape` (GenBank), `.dna` (SnapGene), `.sbol`, `.seq`, and FASTA (`.fa`, `.fasta`, `.fna`, `.faa`) when the file name contains plasmid, vector, gene, sequence, seq, construct, insert or clone |
| Slide viewer | `.svs` (Aperio whole-slide images) |

FASTA files with other names open as plain text, with a **Copy** button.

Other genomics files don't open in a viewer yet. This includes compressed
tracks such as `.vcf.gz` and `.bed.gz` (Results shows **Preview not available
for this file type**), and `.sam` and `.bcf` files. Download them, or ask
BioAgent to save a copy in one of the formats above, for example an uncompressed
`.vcf` or an indexed `.bam`.

## View variants in a genome browser

Variant calls, alignments and annotation tracks open in an interactive genome
browser (IGV) on the human reference genome **hg38**.

### Open a variant file

1. In **Results**, select the `.vcf` file.
2. Wait while the tab shows **Initializing genome browser...** and then
   **Loading genomic data...**.
3. The browser opens on the first megabase of chromosome 1
   (`chr1:1-1,000,000`) with your file as a track. The track is named after the
   file.

The bar under the browser shows the format, the reference and the file name.

### Jump to your gene

1. Select the search box at the top of the browser.
2. Type a gene name (for example `TP53`) or a position (for example
   `chr17:7,675,088`) and press Enter.
3. Select a variant to see its details, such as position, reference and
   alternate alleles, and the file's INFO fields. Features in other tracks,
   such as reads or BED regions, show their details the same way.

Zoom with the mouse wheel or the **+** and **-** buttons, and drag to pan. The
buttons in the top-left corner open **Info** (the format, the reference and
these controls), go back to the whole genome (**Reset to whole genome view**),
and switch to **Fullscreen**.

### View reads with their index

1. In **Results**, select the `.bam` file. It opens in a new tab with an
   alignment track.
2. Search for a position or gene, as above. Reads appear once you zoom in far
   enough.

BioAgent finds the index for you when it sits in the same task's results with the
matching name: `sample.bam.bai` for `sample.bam`, or `sample.cram.crai` for
`sample.cram`.

> [!NOTE]
>
> Each file opens in its own tab with one track. To compare variants and reads,
> switch between their tabs and search for the same position in each.

## View a plasmid map

GenBank, SnapGene and other sequence files open as an annotated map.

### Open a construct

1. In **Results**, select the sequence file, for example a `.gbk` file.
2. The map opens with its annotations drawn and labelled.

BioAgent picks the starting view from the sequence's topology: circular
sequences open in the circular view, linear ones in the linear view. If the
file doesn't record a topology, BioAgent goes by the file name (names with
plasmid or vector open as circular), and GenBank and SnapGene files default to
circular.

The bar under the map shows the format, the length in base pairs, the number of
annotations, the topology and the sequence type (DNA, RNA, or AA for protein).

### Switch circular, linear or both

The view button in the top-right corner shows the current view. Select it to
move to the next view: **Linear**, then **Circular**, then **Both** (circular
and linear side by side), and back to **Linear**.

The button next to it opens the map in fullscreen.

## View a histology slide

Whole-slide images open in a deep-zoom viewer. The viewer reads only the parts
of the slide you are looking at, so you don't need to download the file first,
and slides of any size open.

### Open a slide

1. In **Results**, select the `.svs` file.
2. The tab shows **Loading** and the file name, then the whole slide.

A small overview in the bottom-right corner shows the full slide.

### Zoom from tissue to cells

* Scroll to zoom in and out.
* Drag to pan.
* The box in the overview shows which part of the slide you are viewing.

If some tiles don't load, the viewer shows **Some slide tiles could not load.**
Select **Retry** to refresh access to the file. If the whole slide can't open,
the tab shows **Failed to load slide preview** with a **Retry** button.

## FAQs

> [accordion] My BAM file won't load or show reads. What should I check?
>
> Make sure its index is in the same task's results, named after the full BAM
> file name plus `.bai` (for example `sample.bam.bai`; an index named
> `sample.bai` isn't picked up). If it's missing, ask BioAgent to sort and
> index the BAM, then open the BAM again. Reads only appear once you zoom in
> to a small region.

> [accordion] Can I use a genome other than hg38?
>
> The genome browser opens files on the human hg38 reference. If your data
> uses another assembly, download the file and open it in a desktop browser
> such as IGV, or ask BioAgent to lift the coordinates over to hg38.

> [accordion] Why does a large file say it's too large to preview?
>
> Genome browser files over 500 MB and sequence files over 50 MB don't
> preview. The tab shows **File Too Large to Preview**, and you can download
> the file instead. Slides aren't affected, because the viewer reads only
> the tiles you look at.

> [accordion] Can I open these files from my project's Drive?
>
> Open them from the **Results** of the task that produced them. Drive
> doesn't preview slides, and it doesn't pick up index files, so BAM and CRAM
> files need the task's Results to load.

## Related guides

> [card] [Review and check results](/docs/tasks/review-results)
>
> Find, open and download the files a task produces.

> [card] [Bring in your data](/docs/data/bring-in-your-data)
>
> Add your own sequencing, sequence and imaging files.

> [card] [Work with molecules](/docs/features/chemical-structures)
>
> Preview, draw and edit small molecules.

> [card] [Projects and Drive](/docs/features/projects-and-drive)
>
> Where project files and task results live.
