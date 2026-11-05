"""Offline Biomni tool parity: pure sequence / protocol helpers, stdlib only.

Why this module exists
----------------------
The A1 runtime imports tools from biomni.tool.<domain>. Several of those
functions are pure string or arithmetic helpers, but the domain modules import
pandas / requests / bs4 at module scope and the sandbox is offline, GPU-less and
data-lake-less, so the import itself is the first failure. This module
re-implements the pure subset with the Python standard library, keeping the
upstream names, argument order and return shapes so behaviour can be compared
one-for-one, and so the A1 capability boundary can name exactly what is usable
offline instead of gesturing at "some molecular biology tools".

Parity scope (honest boundary)
------------------------------
* 13 upstream functions are mirrored (see OFFLINE_TOOLS); each was checked
  against the pinned upstream source upstream/biomni (runtime 0.0.8) and,
  where Biopython was available, against the upstream code path itself.
* Return shapes are mirrored. ORF records are plain dicts instead of the
  upstream namedtuple; that is the only intentional shape change.
* Restriction enzymes are a curated subset of the Biopython 1.88 catalogue
  (34 enzymes, no ambiguous recognition sites). find_restriction_enzymes
  therefore sees fewer isoschizomers than Biopython's CommOnly batch; it is
  a subset, not the full REBASE catalogue.
* Cut coordinates reproduce Biopython 1.88's search results, i.e.
  match_start + fst5 + 1 (wrapped modulo the template length when
  circular). That off-by-one is upstream behaviour; digest fragments match the
  upstream tool because of it.
* No GPU, data lake, network, external binary or third-party package is used.
* This is a capability surface, not a parity claim: the module says nothing
  about tools that need heavy dependencies or remote data.
"""

from __future__ import annotations

from typing import Any

OFFLINE_TOOLS_SCHEMA = "bioagent.offline-tools/v1"

#: Mirrored / local surface. matrix_coverage is copied from
#: docs/biomni-parity/matrix.csv so the gap remains visible next to the code.
OFFLINE_TOOLS: tuple[dict[str, Any], ...] = (
    {
        "name": "annotate_open_reading_frames",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "partial",
        "matrix_sku": "molbio-clone-v1",
        "note": "Six-frame ORF search; Biopython-free translation.",
    },
    {
        "name": "align_sequences",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "missing",
        "matrix_sku": "",
        "note": "One-mismatch scan on both strands.",
    },
    {
        "name": "pcr_simple",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "missing",
        "matrix_sku": "",
        "note": "Primer binding plus linear/circular product enumeration.",
    },
    {
        "name": "digest_sequence",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "molbio-clone-v1",
        "note": "Curated 34-enzyme table, not the full REBASE catalogue.",
    },
    {
        "name": "find_restriction_sites",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "molbio-clone-v1",
        "note": "Same curated enzyme table; per-enzyme cut metadata.",
    },
    {
        "name": "find_restriction_enzymes",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "subset",
        "matrix_coverage": "partial",
        "matrix_sku": "molbio-clone-v1",
        "note": "Common-enzyme subset of Biopython CommOnly.",
    },
    {
        "name": "find_sequence_mutations",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "partial",
        "matrix_sku": "crispr-edit-v1",
        "note": "Ref/query walk, gaps ignored, 1-based positions.",
    },
    {
        "name": "design_primer",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "partial",
        "matrix_sku": "molbio-clone-v1",
        "note": "GC window plus Wallace Tm, same scoring as upstream.",
    },
    {
        "name": "find_n_glycosylation_motifs",
        "upstream_module": "biomni.tool.glycoengineering",
        "parity": "mirrored",
        "matrix_coverage": "partial",
        "matrix_sku": "glycoengineering-v1",
        "note": "N-X-[S/T] sequon scan, X != P.",
    },
    {
        "name": "predict_o_glycosylation_hotspots",
        "upstream_module": "biomni.tool.glycoengineering",
        "parity": "mirrored",
        "matrix_coverage": "partial",
        "matrix_sku": "glycoengineering-v1",
        "note": "S/T local-density heuristic; explicitly not NetOGlyc.",
    },
    {
        "name": "get_oligo_annealing_protocol",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "missing",
        "matrix_sku": "",
        "note": "Static protocol; no reagents are ordered.",
    },
    {
        "name": "get_golden_gate_assembly_protocol",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "missing",
        "matrix_sku": "",
        "note": "Thermal program plus pmol/ng molar arithmetic.",
    },
    {
        "name": "get_bacterial_transformation_protocol",
        "upstream_module": "biomni.tool.molecular_biology",
        "parity": "mirrored",
        "matrix_coverage": "missing",
        "matrix_sku": "",
        "note": "Static protocol; antibiotic/temperature parameterised.",
    },
)

#: Helpers that upstream keeps private or in Biopython. They are named here so
#: the boundary does not pretend they are standalone upstream tools.
LOCAL_HELPERS: tuple[dict[str, str], ...] = (
    {
        "name": "reverse_complement",
        "source": "upstream align_sequences nested helper / Bio.Seq.reverse_complement",
        "note": "A/T/C/G complement on the reversed sequence.",
    },
    {
        "name": "gc_content",
        "source": "upstream design_primer GC calculation",
        "note": "(count(G) + count(C)) / length.",
    },
    {
        "name": "melting_temperature",
        "source": "Bio.SeqUtils.MeltingTemp.Tm_Wallace used by upstream design_primer",
        "note": "2*(A+T) + 4*(G+C), degrees Celsius.",
    },
)

#: Restriction enzymes copied from Biopython 1.88 (site, fst5, fst3, ovhg and
#: the human-readable elucidate form). Only unambiguous recognition sites are
#: included.
RESTRICTION_ENZYMES: dict[str, dict[str, Any]] = {
    "EcoRI": {"site": "GAATTC", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "G^AATT_C"},
    "BamHI": {"site": "GGATCC", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "G^GATC_C"},
    "HindIII": {"site": "AAGCTT", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "A^AGCT_T"},
    "XhoI": {"site": "CTCGAG", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "C^TCGA_G"},
    "SalI": {"site": "GTCGAC", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "G^TCGA_C"},
    "PstI": {"site": "CTGCAG", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "C_TGCA^G"},
    "NotI": {"site": "GCGGCCGC", "fst5": 2, "fst3": -2, "ovhg": -4, "elucidate": "GC^GGCC_GC"},
    "SmaI": {"site": "CCCGGG", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "CCC^_GGG"},
    "KpnI": {"site": "GGTACC", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "G_GTAC^C"},
    "SacI": {"site": "GAGCTC", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "G_AGCT^C"},
    "NdeI": {"site": "CATATG", "fst5": 2, "fst3": -2, "ovhg": -2, "elucidate": "CA^TA_TG"},
    "XbaI": {"site": "TCTAGA", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "T^CTAG_A"},
    "SpeI": {"site": "ACTAGT", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "A^CTAG_T"},
    "BglII": {"site": "AGATCT", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "A^GATC_T"},
    "EcoRV": {"site": "GATATC", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "GAT^_ATC"},
    "NcoI": {"site": "CCATGG", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "C^CATG_G"},
    "NheI": {"site": "GCTAGC", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "G^CTAG_C"},
    "MluI": {"site": "ACGCGT", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "A^CGCG_T"},
    "ClaI": {"site": "ATCGAT", "fst5": 2, "fst3": -2, "ovhg": -2, "elucidate": "AT^CG_AT"},
    "HpaI": {"site": "GTTAAC", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "GTT^_AAC"},
    "SphI": {"site": "GCATGC", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "G_CATG^C"},
    "AatII": {"site": "GACGTC", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "G_ACGT^C"},
    "AvrII": {"site": "CCTAGG", "fst5": 1, "fst3": -1, "ovhg": -4, "elucidate": "C^CTAG_G"},
    "ApaI": {"site": "GGGCCC", "fst5": 5, "fst3": -5, "ovhg": 4, "elucidate": "G_GGCC^C"},
    "PvuII": {"site": "CAGCTG", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "CAG^_CTG"},
    "ScaI": {"site": "AGTACT", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "AGT^_ACT"},
    "StuI": {"site": "AGGCCT", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "AGG^_CCT"},
    "DraI": {"site": "TTTAAA", "fst5": 3, "fst3": -3, "ovhg": 0, "elucidate": "TTT^_AAA"},
    "AseI": {"site": "ATTAAT", "fst5": 2, "fst3": -2, "ovhg": -2, "elucidate": "AT^TA_AT"},
    "BsaI": {"site": "GGTCTC", "fst5": 7, "fst3": 5, "ovhg": -4, "elucidate": "GGTCTCN^NNNN_N"},
    "BsmBI": {"site": "CGTCTC", "fst5": 7, "fst3": 5, "ovhg": -4, "elucidate": "CGTCTCN^NNNN_N"},
    "BbsI": {"site": "GAAGAC", "fst5": 8, "fst3": 6, "ovhg": -4, "elucidate": "GAAGACNN^NNNN_N"},
    "Esp3I": {"site": "CGTCTC", "fst5": 7, "fst3": 5, "ovhg": -4, "elucidate": "CGTCTCN^NNNN_N"},
    "SapI": {"site": "GCTCTTC", "fst5": 8, "fst3": 4, "ovhg": -3, "elucidate": "GCTCTTCN^NNN_N"},
}

#: Curated "common cloning enzyme" batch used by find_restriction_enzymes.
COMMON_ENZYMES: tuple[str, ...] = (
    "EcoRI", "BamHI", "HindIII", "XhoI", "SalI", "PstI", "NotI", "SmaI",
    "KpnI", "SacI", "NdeI", "XbaI", "SpeI", "BglII", "EcoRV", "NcoI", "NheI",
)

_COMPLEMENT = {"A": "T", "T": "A", "C": "G", "G": "C"}

_CODON_TABLE = {
    "TTT": "F", "TTC": "F", "TTA": "L", "TTG": "L",
    "CTT": "L", "CTC": "L", "CTA": "L", "CTG": "L",
    "ATT": "I", "ATC": "I", "ATA": "I", "ATG": "M",
    "GTT": "V", "GTC": "V", "GTA": "V", "GTG": "V",
    "TCT": "S", "TCC": "S", "TCA": "S", "TCG": "S",
    "CCT": "P", "CCC": "P", "CCA": "P", "CCG": "P",
    "ACT": "T", "ACC": "T", "ACA": "T", "ACG": "T",
    "GCT": "A", "GCC": "A", "GCA": "A", "GCG": "A",
    "TAT": "Y", "TAC": "Y", "TAA": "*", "TAG": "*",
    "CAT": "H", "CAC": "H", "CAA": "Q", "CAG": "Q",
    "AAT": "N", "AAC": "N", "AAA": "K", "AAG": "K",
    "GAT": "D", "GAC": "D", "GAA": "E", "GAG": "E",
    "TGT": "C", "TGC": "C", "TGA": "*", "TGG": "W",
    "CGT": "R", "CGC": "R", "CGA": "R", "CGG": "R",
    "AGT": "S", "AGC": "S", "AGA": "R", "AGG": "R",
    "GGT": "G", "GGC": "G", "GGA": "G", "GGG": "G",
}


def list_offline_tools() -> list[dict[str, Any]]:
    """Return the mirrored offline surface as fresh dictionaries."""
    return [dict(entry) for entry in OFFLINE_TOOLS]


def reverse_complement(sequence: str) -> str:
    """Reverse complement of a DNA sequence (A/T/C/G; other bases pass through)."""
    return "".join(_COMPLEMENT.get(base, base) for base in reversed(str(sequence).upper()))


def gc_content(sequence: str) -> float:
    """GC fraction, matching upstream design_primer arithmetic. Empty -> 0.0."""
    text = str(sequence).upper()
    if not text:
        return 0.0
    return (text.count("G") + text.count("C")) / len(text)


def melting_temperature(sequence: str) -> float:
    """Wallace rule used by upstream design_primer: 2*(A+T) + 4*(G+C)."""
    text = str(sequence).upper()
    return float(2 * (text.count("A") + text.count("T")) + 4 * (text.count("G") + text.count("C")))


def translate_dna_to_stop(sequence: str) -> str:
    """Translate DNA with the standard table, stopping before the first stop.

    Matches Bio.Seq.Seq(...).translate(to_stop=True) for complete codons;
    ambiguous codons translate to X and a trailing partial codon is ignored.
    """
    text = str(sequence).upper()
    residues: list[str] = []
    for index in range(0, len(text) - 2, 3):
        residue = _CODON_TABLE.get(text[index:index + 3], "X")
        if residue == "*":
            break
        residues.append(residue)
    return "".join(residues)


def annotate_open_reading_frames(
    sequence: str,
    min_length: int,
    search_reverse: bool = False,
    filter_subsets: bool = False,
) -> dict[str, Any]:
    """Find ORFs in six frames; mirrors upstream molecular_biology semantics.

    ORFs are returned as dictionaries with the upstream namedtuple fields
    (sequence, aa_sequence, start, end, strand, frame) so the payload is
    JSON-serialisable.
    """

    def find_orfs_in_frame(seq_str: str, frame: int, strand: str) -> list[dict[str, Any]]:
        orfs: list[dict[str, Any]] = []
        seq_length = len(seq_str)
        offset = frame - 1
        frame_seq = seq_str[offset:]
        start_positions: list[int] = []

        for i in range(0, len(frame_seq) - 2, 3):
            codon = frame_seq[i:i + 3]
            if len(codon) != 3:
                continue
            if codon == "ATG":
                start_positions.append(i)
            elif codon in ("TAA", "TAG", "TGA"):
                while start_positions and start_positions[0] < i:
                    start_pos = start_positions.pop(0)
                    orf_seq = frame_seq[start_pos:i + 3]
                    if len(orf_seq) >= min_length:
                        orig_start = start_pos + offset
                        orig_end = i + offset + 3
                        if strand == "-":
                            orig_start = seq_length - orig_end
                            orig_end = seq_length - (start_pos + offset)
                        orfs.append(
                            {
                                "sequence": orf_seq,
                                "aa_sequence": translate_dna_to_stop(orf_seq),
                                "start": orig_start,
                                "end": orig_end,
                                "strand": strand,
                                "frame": frame if strand == "+" else -frame,
                            }
                        )

        return orfs

    text = str(sequence).upper()
    all_orfs: list[dict[str, Any]] = []
    for frame in range(1, 4):
        all_orfs.extend(find_orfs_in_frame(text, frame, "+"))
    if search_reverse:
        reverse = reverse_complement(text)
        for frame in range(1, 4):
            all_orfs.extend(find_orfs_in_frame(reverse, frame, "-"))

    if filter_subsets:
        all_orfs.sort(key=lambda x: len(x["sequence"]), reverse=True)
        filtered: list[dict[str, Any]] = []
        for orf in all_orfs:
            is_subset = False
            for larger in filtered:
                if (
                    orf["strand"] == larger["strand"]
                    and orf["start"] >= larger["start"]
                    and orf["end"] <= larger["end"]
                ):
                    is_subset = True
                    break
            if not is_subset:
                filtered.append(orf)
        all_orfs = filtered

    all_orfs.sort(key=lambda x: len(x["sequence"]), reverse=True)
    forward = len([orf for orf in all_orfs if orf["strand"] == "+"])
    reverse_count = len([orf for orf in all_orfs if orf["strand"] == "-"])
    avg_length = sum(len(orf["sequence"]) for orf in all_orfs) / len(all_orfs) if all_orfs else 0

    explanation = (
        "Output fields:\n"
        "- summary_stats: Statistical overview of found ORFs\n"
        "  * total_orfs: Total number of ORFs found\n"
        "  * forward_orfs: Number of ORFs on forward strand\n"
        "  * reverse_orfs: Number of ORFs on reverse strand\n"
        "  * avg_length: Average length of all ORFs in base pairs\n"
        "- orfs: List of all found ORFs, where each ORF contains:\n"
        "  * sequence: Nucleotide sequence of the ORF\n"
        "  * aa_sequence: Translated amino acid sequence\n"
        "  * start: Start position in original sequence (0-based)\n"
        "  * end: End position in original sequence\n"
        "  * strand: '+' for forward strand, '-' for reverse complement\n"
        "  * frame: Reading frame (1,2,3 for forward; -1,-2,-3 for reverse)"
    )

    return {
        "explanation": explanation,
        "summary_stats": {
            "total_orfs": len(all_orfs),
            "forward_orfs": forward,
            "reverse_orfs": reverse_count,
            "avg_length": round(avg_length, 1),
        },
        "orfs": all_orfs,
    }


def align_sequences(long_seq: str, short_seqs: str | list[str]) -> dict[str, Any]:
    """Align primers to a template, tolerating one mismatch, on both strands."""
    template = str(long_seq).upper()
    primers = [short_seqs.upper()] if isinstance(short_seqs, str) else [str(seq).upper() for seq in short_seqs]

    results = []
    for short_seq in primers:
        alignments = []
        seq_len = len(short_seq)
        for seq_to_align, strand in ((short_seq, "+"), (reverse_complement(short_seq), "-")):
            for i in range(len(template) - seq_len + 1):
                window = template[i:i + seq_len]
                mismatches = []
                for j in range(seq_len):
                    if window[j] != seq_to_align[j]:
                        mismatches.append((j, seq_to_align[j], window[j]))
                if len(mismatches) <= 1:
                    alignments.append({"position": i, "strand": strand, "mismatches": mismatches})
        results.append({"sequence": short_seq, "alignments": alignments})

    return {
        "explanation": (
            "Output fields:\n"
            "- sequences: List of alignment results, where each contains:\n"
            "  * sequence: The short sequence that was aligned\n"
            "  * alignments: List of all alignment positions found, where each contains:\n"
            "    - position: 0-based start position in the target sequence\n"
            "    - strand: '+' for forward strand, '-' for reverse complement\n"
            "    - mismatches: List of mismatches, each containing:\n"
            "      * position: Position in the short sequence where mismatch occurs\n"
            "      * expected: Base expected from short sequence\n"
            "      * found: Base found in target sequence"
        ),
        "sequences": results,
    }


def pcr_simple(
    sequence: str,
    forward_primer: str,
    reverse_primer: str,
    circular: bool = False,
) -> dict[str, Any]:
    """Simulate PCR with the upstream primer/product enumeration semantics."""
    template = str(sequence)
    fwd_result = align_sequences(template, forward_primer)["sequences"][0]["alignments"]
    rev_result = align_sequences(template, reverse_complement(reverse_primer))["sequences"][0]["alignments"]

    if not fwd_result or not rev_result:
        return {
            "explanation": (
                "Output fields:\n"
                "- success: Boolean indicating if any PCR products were found\n"
                "- message: Error message if no products found\n"
                "- products: Empty list when no products found\n"
                "- forward_binding_sites: Number of forward primer binding locations\n"
                "- reverse_binding_sites: Number of reverse primer binding locations"
            ),
            "success": False,
            "message": "One or both primers do not align to the sequence.",
            "products": [],
            "forward_binding_sites": len(fwd_result),
            "reverse_binding_sites": len(rev_result),
        }

    fwd_positions = [align["position"] for align in fwd_result]
    rev_positions = [align["position"] for align in rev_result]
    sequence_length = len(template)
    products = []

    for fwd_pos in fwd_positions:
        for rev_pos in rev_positions:
            if fwd_pos < rev_pos:
                size = rev_pos - fwd_pos + len(reverse_primer)
                product = template[fwd_pos:rev_pos + len(reverse_primer)]
            elif circular:
                size = sequence_length - fwd_pos + rev_pos + len(reverse_primer)
                product = template[fwd_pos:] + template[:rev_pos + len(reverse_primer)]
            else:
                continue

            products.append(
                {
                    "size": size,
                    "forward_position": fwd_pos,
                    "reverse_position": rev_pos,
                    "sequence": product,
                    "forward_mismatches": fwd_result[fwd_positions.index(fwd_pos)]["mismatches"],
                    "reverse_mismatches": rev_result[rev_positions.index(rev_pos)]["mismatches"],
                }
            )

    if not products:
        return {
            "explanation": (
                "Output fields:\n"
                "- success: Boolean indicating if any PCR products were found\n"
                "- message: Error message if no products found\n"
                "- products: Empty list when no products found\n"
                "- forward_binding_sites: Number of forward primer binding locations\n"
                "- reverse_binding_sites: Number of reverse primer binding locations"
            ),
            "success": False,
            "message": "No valid PCR products found with these primers.",
            "products": [],
            "forward_binding_sites": len(fwd_positions),
            "reverse_binding_sites": len(rev_positions),
        }

    return {
        "explanation": (
            "Output fields:\n"
            "- success: Boolean indicating if any PCR products were found\n"
            "- products: List of all possible PCR products, where each contains:\n"
            "  * size: Length of the PCR product in base pairs\n"
            "  * sequence: The actual DNA sequence of the product\n"
            "  * forward_position: Starting position of forward primer binding\n"
            "  * reverse_position: Starting position of reverse primer binding\n"
            "  * forward_mismatches: List of mismatches in forward primer binding\n"
            "  * reverse_mismatches: List of mismatches in reverse primer binding\n"
            "- forward_binding_sites: Number of locations where forward primer can bind\n"
            "- reverse_binding_sites: Number of locations where reverse primer can bind"
        ),
        "success": True,
        "products": products,
        "forward_binding_sites": len(fwd_positions),
        "reverse_binding_sites": len(rev_positions),
    }


def _enzyme_spec(name: str) -> dict[str, Any]:
    try:
        return RESTRICTION_ENZYMES[str(name)]
    except KeyError:
        supported = ", ".join(sorted(RESTRICTION_ENZYMES))
        raise ValueError(
            f"Restriction enzyme '{name}' is not in the offline enzyme table. Supported: {supported}"
        ) from None


def _search_positions(sequence: str, spec: dict[str, Any], circular: bool) -> list[int]:
    """Reproduce Biopython 1.88 search coordinates for one enzyme.

    Two upstream quirks are preserved deliberately:

    * Biopython reports the 1-based first base after the 5' cut, i.e.
      match_start + fst5 + 1; upstream digest code consumes that value
      directly as a 0-based fragment boundary.
    * A linear template must include the base after the 3' cut
      (len(site) + max(0, fst3 + 1) bases from the match start) or the site is
      not reported; a circular template wraps a cut position once when it
      exceeds the template length, but keeps cut == length as length.

    Matching is case-insensitive, like Bio.Restriction.
    """
    site = spec["site"]
    fst5 = spec["fst5"]
    fst3 = spec["fst3"]
    length = len(sequence)
    span = len(site)
    if length == 0:
        return []

    positions: set[int] = set()
    if circular:
        padded = sequence * (span // length + 2)
        for start in range(length):
            if padded[start:start + span].upper() == site:
                cut = start + fst5 + 1
                if cut > length:
                    cut -= length
                positions.add(cut)
    else:
        required = span + max(0, fst3 + 1)
        if length < required:
            return []
        for start in range(length - required + 1):
            if sequence[start:start + span].upper() == site:
                positions.add(start + fst5 + 1)
    return sorted(positions)


def digest_sequence(dna_sequence: str, enzyme_names: list[str], is_circular: bool = True) -> dict[str, Any]:
    """Digest DNA into fragments with the upstream fragment arithmetic."""
    sequence = str(dna_sequence)
    if isinstance(enzyme_names, str):
        enzyme_names = [enzyme_names]
    sequence_length = len(sequence)

    all_cut_positions: list[int] = []
    for enzyme_name in enzyme_names:
        spec = _enzyme_spec(enzyme_name)
        all_cut_positions.extend(_search_positions(sequence, spec, is_circular))
    all_cut_positions = sorted(set(all_cut_positions))

    fragments: list[dict[str, Any]] = []
    if not all_cut_positions:
        fragments.append({"fragment": sequence, "length": sequence_length, "start": 0, "end": sequence_length})
    elif is_circular:
        for i, start in enumerate(all_cut_positions):
            end = all_cut_positions[0] + sequence_length if i == len(all_cut_positions) - 1 else all_cut_positions[i + 1]
            if end > sequence_length:
                fragment_seq = sequence[start:] + sequence[:end - sequence_length]
            else:
                fragment_seq = sequence[start:end]
            fragments.append(
                {
                    "fragment": fragment_seq,
                    "length": len(fragment_seq),
                    "start": start,
                    "end": end if end <= sequence_length else end - sequence_length,
                    "is_wrapped": end > sequence_length,
                }
            )
    else:
        if all_cut_positions[0] > 0:
            fragments.append(
                {
                    "fragment": sequence[:all_cut_positions[0]],
                    "length": all_cut_positions[0],
                    "start": 0,
                    "end": all_cut_positions[0],
                }
            )
        for i in range(len(all_cut_positions) - 1):
            start = all_cut_positions[i]
            end = all_cut_positions[i + 1]
            fragments.append(
                {"fragment": sequence[start:end], "length": end - start, "start": start, "end": end}
            )
        if all_cut_positions[-1] < sequence_length:
            fragments.append(
                {
                    "fragment": sequence[all_cut_positions[-1]:],
                    "length": sequence_length - all_cut_positions[-1],
                    "start": all_cut_positions[-1],
                    "end": sequence_length,
                }
            )

    fragments.sort(key=lambda x: x["length"], reverse=True)

    return {
        "explanation": (
            "Output fields:\n"
            "- sequence_info: Information about the input sequence\n"
            "  * length: Length of the sequence in base pairs\n"
            "  * is_circular: Whether sequence is circular or linear\n"
            "- digestion_info: Overview of digestion results\n"
            "  * enzymes_used: List of restriction enzymes used\n"
            "  * number_of_fragments: Total number of fragments produced\n"
            "  * cut_positions: List of all cut positions in sequence\n"
            "- fragments: List of all fragments produced, where each contains:\n"
            "  * fragment: The DNA sequence of the fragment\n"
            "  * length: Length of the fragment in base pairs\n"
            "  * start: Start position in original sequence (0-based)\n"
            "  * end: End position in original sequence\n"
            "  * is_wrapped: (Only for circular) Whether fragment wraps around sequence end"
        ),
        "sequence_info": {"length": sequence_length, "is_circular": is_circular},
        "digestion_info": {
            "enzymes_used": list(enzyme_names),
            "number_of_fragments": len(fragments),
            "cut_positions": all_cut_positions,
        },
        "fragments": fragments,
    }


def find_restriction_sites(dna_sequence: str, enzymes: list[str], is_circular: bool = True) -> dict[str, Any]:
    """Report per-enzyme recognition metadata and cut positions."""
    sequence = str(dna_sequence).upper()
    results: dict[str, Any] = {
        "explanation": (
            "Output fields:\n"
            "- sequence_info: Information about the input sequence\n"
            "  * length: Length of the sequence in base pairs\n"
            "  * is_circular: Whether sequence is circular or linear\n"
            "- restriction_sites: Dictionary of enzymes and their sites, where each contains:\n"
            "  * recognition_sequence: The DNA sequence the enzyme recognizes\n"
            "  * cut_positions: Details about where enzyme cuts relative to site\n"
            "    - 5_prime: Cut position on 5' strand relative to start of recognition site\n"
            "    - 3_prime: Cut position on 3' strand relative to start of recognition site\n"
            "    - overhang: Length of overhang produced (negative for 3' overhang)\n"
            "    - overhang_type: 'sticky' for overhanging cuts, 'blunt' for even cuts\n"
            "  * sites: List of positions where enzyme cuts in the sequence (0-based)"
        ),
        "sequence_info": {"length": len(sequence), "is_circular": is_circular},
        "restriction_sites": {},
    }

    for enzyme_name in enzymes:
        spec = _enzyme_spec(enzyme_name)
        positions = _search_positions(sequence, spec, is_circular)
        if positions:
            results["restriction_sites"][str(enzyme_name)] = {
                "recognition_sequence": spec["elucidate"],
                "cut_positions": {
                    "5_prime": spec["fst5"],
                    "3_prime": spec["fst3"],
                    "overhang": spec["ovhg"],
                    "overhang_type": "sticky" if spec["ovhg"] != 0 else "blunt",
                },
                "sites": positions,
            }
        else:
            results["restriction_sites"][str(enzyme_name)] = {
                "recognition_sequence": spec["elucidate"],
                "sites": [],
            }
    return results


def find_restriction_enzymes(sequence: str, is_circular: bool = False) -> dict[str, Any]:
    """Scan a template with the curated common-enzyme batch."""
    template = str(sequence).upper()
    sites: dict[str, list[int]] = {}
    for enzyme_name in COMMON_ENZYMES:
        spec = RESTRICTION_ENZYMES[enzyme_name]
        positions = _search_positions(template, spec, is_circular)
        if positions:
            sites[enzyme_name] = positions

    return {
        "explanation": (
            "Output fields:\n"
            "- enzyme_sites: Dictionary where keys are enzyme names and values are:\n"
            "  * List of cut positions in the sequence (0-based)\n"
            "  * Empty list means enzyme has no recognition sites\n"
            "  * Positions indicate where the enzyme's recognition sequence begins\n"
            "  * For circular sequences, positions wrap around the sequence end"
        ),
        "enzyme_sites": sites,
    }


def find_sequence_mutations(
    query_sequence: str,
    reference_sequence: str,
    query_start: int = 1,
) -> dict[str, Any]:
    """Compare query against reference and report RefAA_Position_QueryAA."""
    if not all([query_sequence, reference_sequence, query_start]):
        return {
            "explanation": (
                "Output fields:\n"
                "- mutations: List of mutations found, where each mutation is formatted as:\n"
                "  * RefAA_Position_QueryAA\n"
                "  * RefAA: Original amino acid/base in reference sequence\n"
                "  * Position: Position where mutation occurs (1-based)\n"
                "  * QueryAA: New amino acid/base in query sequence\n"
                "  * Example: 'A123T' means position 123 changed from A to T\n"
                "- success: Boolean indicating if comparison was successful"
            ),
            "mutations": [],
            "success": False,
        }

    mutations = []
    for i, (query_aa, ref_aa) in enumerate(zip(query_sequence, reference_sequence, strict=False)):
        if ref_aa not in (query_aa, "-") and query_aa != "-":
            mutations.append(f"{ref_aa}{query_start + i}{query_aa}")

    return {
        "explanation": (
            "Output fields:\n"
            "- mutations: List of mutations found, where each mutation is formatted as:\n"
            "  * RefAA_Position_QueryAA\n"
            "  * RefAA: Original amino acid/base in reference sequence\n"
            "  * Position: Position where mutation occurs (1-based)\n"
            "  * QueryAA: New amino acid/base in query sequence\n"
            "  * Example: 'A123T' means position 123 changed from A to T\n"
            "- success: Boolean indicating if comparison was successful"
        ),
        "mutations": mutations,
        "success": True,
    }


def design_primer(
    sequence: str,
    start_pos: int,
    primer_length: int = 20,
    min_gc: float = 0.4,
    max_gc: float = 0.6,
    min_tm: float = 55.0,
    max_tm: float = 65.0,
    search_window: int = 100,
) -> dict[str, Any] | None:
    """Pick the best GC/Tm candidate in a window, as upstream does."""
    primer_region_start = start_pos
    primer_region_end = min(start_pos + search_window, len(sequence))
    primer_region = sequence[primer_region_start:primer_region_end]

    if len(primer_region) < primer_length:
        return None

    best_primer = None
    best_score = float("inf")
    for j in range(len(primer_region) - primer_length + 1):
        candidate = primer_region[j:j + primer_length]
        candidate_gc = (candidate.count("G") + candidate.count("C")) / primer_length
        if candidate_gc < min_gc or candidate_gc > max_gc:
            continue
        tm = melting_temperature(candidate)
        if tm < min_tm or tm > max_tm:
            continue
        ideal_gc = (min_gc + max_gc) / 2
        ideal_tm = (min_tm + max_tm) / 2
        score = abs(candidate_gc - ideal_gc) * 100 + abs(tm - ideal_tm)
        if score < best_score:
            best_score = score
            best_primer = {
                "sequence": candidate,
                "position": primer_region_start + j,
                "gc": candidate_gc,
                "tm": tm,
                "score": score,
            }
    return best_primer


def find_n_glycosylation_motifs(sequence: str, allow_overlap: bool = False) -> str:
    """Scan for N-X-[S/T] sequons (X != P) and return the upstream research log."""
    seq = (sequence or "").upper()
    results: list[dict[str, Any]] = []

    i = 0
    while i <= len(seq) - 3:
        tri = seq[i:i + 3]
        if tri[0] == "N" and tri[1] != "P" and tri[2] in {"S", "T"}:
            results.append({"position": i + 1, "motif": tri})
            i = i + (1 if allow_overlap else 3)
        else:
            i += 1

    log = ["# N-linked glycosylation sequon scan (N-X-[S/T], X\u2260P)"]
    log.append(f"Sequence length: {len(seq)}")
    log.append(f"Total sequons found: {len(results)}")
    if results:
        log.append("\nPositions (1-based):")
        for entry in results[:100]:
            log.append(f"- {entry['position']}: {entry['motif']}")
        if len(results) > 100:
            log.append(f"... and {len(results) - 100} more")
    else:
        log.append("No canonical N-linked sequons detected.")
    return "\n".join(log)


def predict_o_glycosylation_hotspots(
    sequence: str,
    window: int = 7,
    min_st_fraction: float = 0.4,
    disallow_proline_next: bool = True,
) -> str:
    """Heuristic S/T-density O-glycosylation hotspots, matching upstream text."""
    if window < 3 or window % 2 == 0:
        window = 7
    seq = (sequence or "").upper()
    half = window // 2

    candidates: list[dict[str, Any]] = []
    for i, aa in enumerate(seq):
        if aa not in {"S", "T"}:
            continue
        start = max(0, i - half)
        end = min(len(seq), i + half + 1)
        segment = seq[start:end]
        st_count = sum(1 for c in segment if c in {"S", "T"})
        frac = st_count / max(1, len(segment))
        if disallow_proline_next and i + 1 < len(seq) and seq[i + 1] == "P":
            continue
        if frac >= min_st_fraction:
            candidates.append(
                {
                    "position": i + 1,
                    "residue": aa,
                    "st_fraction": round(frac, 3),
                    "window": f"{start + 1}-{end}",
                }
            )

    log = ["# Heuristic O-glycosylation hotspot prediction (S/T density based)"]
    log.append(f"Sequence length: {len(seq)} | window={window} | threshold={min_st_fraction}")
    log.append(f"Total candidate sites: {len(candidates)}")
    if candidates:
        log.append("\nTop candidates:")
        for candidate in candidates[:100]:
            log.append(
                f"- pos {candidate['position']} ({candidate['residue']}): "
                f"S/T fraction={candidate['st_fraction']} in window {candidate['window']}"
            )
        if len(candidates) > 100:
            log.append(f"... and {len(candidates) - 100} more")
    else:
        log.append("No candidate O-glycosylation hotspots met the heuristic threshold.")

    log.append("\nNote: For state-of-the-art O-glycosite prediction, use NetOGlyc 4.0 (web service).")
    return "\n".join(log)


def get_oligo_annealing_protocol() -> dict[str, Any]:
    """Return the upstream static oligo-annealing protocol."""
    return {
        "title": "Oligo Annealing Protocol",
        "description": "Standard protocol for annealing complementary oligonucleotides",
        "steps": [
            {
                "step_number": 1,
                "title": "Prepare annealing reaction",
                "description": "Mix the following components in a PCR tube:",
                "components": [
                    {"name": "Forward oligo (100 \u03bcM)", "volume": "1 \u03bcl"},
                    {"name": "Reverse oligo (100 \u03bcM)", "volume": "1 \u03bcl"},
                    {"name": "Nuclease-free water", "volume": "8 \u03bcl"},
                ],
                "total_volume": "10 \u03bcl",
            },
            {
                "step_number": 2,
                "title": "Anneal in thermocycler",
                "description": "Run the following program on a thermocycler:",
                "program": [
                    {
                        "temperature": "95\u00b0C",
                        "time": "5 minutes",
                        "description": "Initial denaturation",
                    },
                    {
                        "temperature": "Ramp down to 25\u00b0C",
                        "rate": "5\u00b0C/minute",
                        "description": "Slow cooling for proper annealing",
                    },
                ],
            },
            {
                "step_number": 3,
                "title": "Dilute annealed oligos",
                "description": "Dilute the annealed oligos 1:200 in nuclease-free water",
                "details": "Add 1 \u03bcl of annealed oligos to 199 \u03bcl of nuclease-free water",
            },
        ],
        "notes": [
            "Store annealed and diluted oligos at -20\u00b0C for long-term storage",
            "Diluted oligos can be used directly in ligation reactions",
        ],
    }


def get_golden_gate_assembly_protocol(
    num_inserts: int = 1,
    enzyme_name: str | None = None,
    vector_length: int | None = None,
    vector_amount_ng: float = 75.0,
    insert_lengths: list[int] | None = None,
    is_library_prep: bool = False,
) -> dict[str, Any]:
    """Return the upstream parameterised Golden Gate protocol."""
    supported_enzymes = ["BsaI", "BsmBI", "BbsI", "Esp3I", "BtgZI", "SapI"]
    if enzyme_name not in supported_enzymes:
        raise ValueError(
            f"Unsupported enzyme: {enzyme_name}. Currently supporting: {', '.join(supported_enzymes)}"
        )
    if vector_length is None:
        raise ValueError("vector_length is required to compute Golden Gate molar amounts")

    if num_inserts == 1:
        if is_library_prep:
            thermal_protocol = [
                {"temperature": "37\u00b0C", "time": "1 hour", "description": "Cleavage and ligation"}
            ]
        else:
            thermal_protocol = [
                {"temperature": "37\u00b0C", "time": "5 minutes", "description": "Cleavage and ligation"}
            ]
        thermal_protocol.append(
            {"temperature": "60\u00b0C", "time": "5 minutes", "description": "Enzyme inactivation"}
        )
    elif 2 <= num_inserts <= 10:
        thermal_protocol = [
            {
                "temperature": "Cycle (30x)",
                "description": "Cleavage and ligation cycles",
                "cycles": [
                    {"temperature": "37\u00b0C", "time": "1 minute", "description": "Restriction digestion"},
                    {"temperature": "16\u00b0C", "time": "1 minute", "description": "Ligation"},
                ],
            },
            {"temperature": "60\u00b0C", "time": "5 minutes", "description": "Enzyme inactivation"},
        ]
    else:
        thermal_protocol = [
            {
                "temperature": "Cycle (30x)",
                "description": "Cleavage and ligation cycles",
                "cycles": [
                    {"temperature": "37\u00b0C", "time": "5 minutes", "description": "Restriction digestion"},
                    {"temperature": "16\u00b0C", "time": "5 minutes", "description": "Ligation"},
                ],
            },
            {"temperature": "60\u00b0C", "time": "5 minutes", "description": "Enzyme inactivation"},
        ]

    assembly_mix_volume = "2 \u03bcl" if num_inserts > 10 else "1 \u03bcl"
    vector_pmol = vector_amount_ng / (vector_length * 650) * 1000000

    insert_components = []
    if insert_lengths:
        for i, length in enumerate(insert_lengths):
            insert_pmol = 2 * vector_pmol
            insert_ng = (insert_pmol * length * 650) / 1000000
            insert_components.append(
                {
                    "name": f"Insert {i + 1} ({length} bp)",
                    "amount": f"{insert_ng:.1f} ng ({insert_pmol:.3f} pmol)",
                    "molar_ratio": "2:1 (insert:vector)",
                }
            )
    else:
        insert_components = [
            {
                "name": "Insert DNA (precloned or amplicon)",
                "amount": "Variable based on length and concentration",
                "note": "Use 2:1 molar ratio (insert:vector) for optimal assembly",
            }
        ]

    reaction_components = [
        {
            "name": f"Destination Vector ({vector_length} bp)",
            "amount": f"{vector_amount_ng} ng ({vector_pmol:.3f} pmol)",
        }
    ]
    reaction_components.extend(insert_components)
    reaction_components.extend(
        [
            {"name": "T4 DNA Ligase Buffer (10X)", "volume": "2 \u03bcl"},
            {"name": f"NEB Golden Gate Assembly Mix ({enzyme_name})", "volume": assembly_mix_volume},
            {"name": "Nuclease-free H\u2082O", "volume": "to 20 \u03bcl"},
        ]
    )

    return {
        "title": f"Golden Gate Assembly Protocol ({enzyme_name})",
        "description": f"Customized protocol for Golden Gate assembly with {enzyme_name} and {num_inserts} insert(s)",
        "steps": [
            {
                "step_number": 1,
                "title": "Prepare assembly reaction",
                "description": "Mix the following components in a PCR tube:",
                "components": reaction_components,
                "total_volume": "20 \u03bcl",
            },
            {
                "step_number": 2,
                "title": "Run assembly reaction",
                "description": "Run the following program on a thermocycler:",
                "program": thermal_protocol,
            },
        ],
        "notes": [
            f"Destination vector must possess {enzyme_name} restriction sites in the proper orientation",
            f"Inserts must possess {enzyme_name} restriction sites at both ends in the proper orientation",
            "For amplicon inserts, add 5\u2032 flanking bases (6 recommended) before the restriction sites",
            f"Vector amount: {vector_amount_ng} ng = {vector_pmol:.3f} pmol",
            "Insert:vector molar ratio is 2:1 for optimal assembly efficiency",
        ],
    }


def get_bacterial_transformation_protocol(
    antibiotic: str = "ampicillin",
    is_repetitive: bool = False,
) -> dict[str, Any]:
    """Return the upstream static bacterial transformation protocol."""
    incubation_temp = "30\u00b0C" if is_repetitive else "37\u00b0C"

    return {
        "title": "Bacterial Transformation Protocol",
        "description": "Standard protocol for transforming DNA into competent E. coli cells",
        "steps": [
            {
                "step_number": 1,
                "title": "Add DNA to competent cells",
                "description": "Add 5 \u03bcl of DNA to 50 \u03bcl of competent E. coli cells",
                "note": "Keep cells on ice during this step and handle gently",
            },
            {
                "step_number": 2,
                "title": "Ice incubation",
                "description": "Incubate on ice for 30 minutes",
                "note": "This allows DNA to associate with the cell membrane",
            },
            {
                "step_number": 3,
                "title": "Heat shock",
                "description": "Heat shock at 42\u00b0C for 45 seconds",
                "note": "Precise timing is critical",
            },
            {
                "step_number": 4,
                "title": "Recovery on ice",
                "description": "Return to ice for 2 minutes",
                "note": "This step helps cells recover from heat shock",
            },
            {
                "step_number": 5,
                "title": "Add recovery medium",
                "description": "Add 950 \u03bcl of SOC medium",
                "note": "SOC is preferred, but LB can be used if necessary",
            },
            {
                "step_number": 6,
                "title": "Recovery incubation",
                "description": f"Incubate at {incubation_temp} for 1 hour with shaking (200-250 rpm)",
                "note": "This allows expression of antibiotic resistance genes",
            },
            {
                "step_number": 7,
                "title": "Plate on selective media",
                "description": f"Plate 100 \u03bcl on LB agar plates containing 100 \u03bcg/ml {antibiotic}",
                "note": "Spread thoroughly using sterile glass beads or a spreader",
            },
            {
                "step_number": 8,
                "title": "Incubate plates",
                "description": f"Incubate overnight (16-18 hours) at {incubation_temp}",
                "note": "Invert plates to prevent condensation from dripping onto colonies",
            },
        ],
        "notes": [
            "Always include positive and negative controls for transformation",
            f"For repetitive sequences, the lower temperature ({incubation_temp}) helps maintain sequence integrity"
            if is_repetitive
            else "Standard incubation at 37\u00b0C works well for most plasmids",
            f"Use fresh plates containing {antibiotic} for best results",
        ],
    }