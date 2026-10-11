#!/usr/bin/env Rscript
# Volcano plot (ggplot2 + ggrepel). Reads a differential table, writes
# volcano.{pdf,svg,png}, volcano.result.tsv and volcano.provenance.json.
#
# Drawn directly rather than through EnhancedVolcano: that package hard-codes
# font sizes, borders and a legend that fight the shared journal theme. ggrepel
# gives the same label avoidance with full control of the output.
#
# Usage: volcano.R --input deg.tsv --out DIR [--padj 0.05] [--abs-log2fc 1]
#                  [--top-n 10] [--title TEXT]

args <- commandArgs(trailingOnly = TRUE)
script_dir <- dirname(sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1]))
source(file.path(script_dir, "theme.R"))
suppressPackageStartupMessages(library(ggrepel))

input <- zs_arg(args, "input")
outdir <- zs_arg(args, "out", ".")
padj_cut <- zs_num(zs_arg(args, "padj"), 0.05)
fc_cut <- zs_num(zs_arg(args, "abs-log2fc"), 1)
top_n <- as.integer(zs_num(zs_arg(args, "top-n"), 10))
title <- zs_arg(args, "title", "Differential expression")
if (is.null(input) || !file.exists(input)) zs_fail("missing --input")

df <- read.delim(input, sep = "\t", check.names = FALSE, stringsAsFactors = FALSE)
gene_c <- zs_col(df, c("gene", "gene_id", "symbol", "id"))
fc_c <- zs_col(df, c("log2fc", "log2foldchange", "logfc"))
p_c <- zs_col(df, c("padj", "fdr", "qvalue", "pvalue"))
if (is.na(gene_c) || is.na(fc_c) || is.na(p_c)) {
  zs_fail("need gene, log2FC and padj/pvalue columns")
}

d <- data.frame(
  gene = as.character(df[[gene_c]]),
  fc = suppressWarnings(as.numeric(df[[fc_c]])),
  p = suppressWarnings(as.numeric(df[[p_c]])),
  stringsAsFactors = FALSE
)
d <- d[is.finite(d$fc) & is.finite(d$p) & d$p >= 0 & d$p <= 1, , drop = FALSE]
if (nrow(d) < 2) zs_fail("fewer than 2 usable rows")

# Exact values stay in the result table. Only the displayed -log10(p) is capped,
# because a handful of p = 0 rows would otherwise flatten every other point.
# The cap is the largest finite -log10(p) among the rest, rounded up, plus a margin.
nlp <- ifelse(d$p > 0, -log10(d$p), Inf)
finite_max <- max(nlp[is.finite(nlp)], 2)
y_cap <- ceiling(finite_max / 5) * 5 + 5
capped <- nlp > y_cap
nlp_plot <- pmin(nlp, y_cap)
n_capped <- sum(capped)

sig <- d$p <= padj_cut & abs(d$fc) >= fc_cut
direction <- ifelse(sig & d$fc > 0, "Up", ifelse(sig & d$fc < 0, "Down", "NS"))
n_up <- sum(direction == "Up")
n_down <- sum(direction == "Down")

pts <- data.frame(gene = d$gene, fc = d$fc, y = nlp_plot, direction = factor(direction, c("NS", "Down", "Up")), capped = capped)
# Label the most significant hits; break p ties (and p = 0) by effect size.
ord <- order(d$p, -abs(d$fc))
pick <- ord[seq_len(min(top_n, length(ord)))]
pick <- pick[sig[pick]]
lab <- pts[pick, , drop = FALSE]
n_label_requested <- nrow(lab)
x_lim <- max(abs(d$fc)) * 1.08

# Genes pinned at the display cap share one y (and often one x), so ggrepel has
# nowhere to put their labels except on top of each other. A readable figure
# labels at most a handful of them: keep the strongest by effect size and say so
# in the provenance. Every gene stays in volcano.result.tsv.
max_capped_labels <- 6L
cap_rows <- which(lab$capped)
n_cap_requested <- length(cap_rows)
if (length(cap_rows) > max_capped_labels) {
  keep_cap <- cap_rows[order(-abs(lab$fc[cap_rows]))][seq_len(max_capped_labels)]
  lab <- lab[sort(c(setdiff(seq_len(nrow(lab)), cap_rows), keep_cap)), , drop = FALSE]
}
# Capped labels are laid out explicitly instead of left to the repel solver, which
# cannot separate wide labels that start from one point: one row per label below
# the cap line, left-pointing labels in a left column and the rest in a right
# column, so no two labels can share a row on the same side.
# Uncapped labels are always drawn (max.overlaps = Inf), so how many there are has
# to be bounded here: a 89 x 80 mm panel holds about this many without printing
# labels through each other. ggrepel's own max.overlaps would instead drop labels
# silently, leaving a figure with none while the provenance says they were drawn.
max_free_labels <- 10L
free_rows <- which(!lab$capped)
if (length(free_rows) > max_free_labels) {
  lab <- lab[-free_rows[seq(max_free_labels + 1L, length(free_rows))], , drop = FALSE]
}
# Long identifiers are shortened on the figure only (full names stay in the result
# table and the provenance), so two columns of labels always fit the panel width.
max_label_chars <- 12L
lab$label <- ifelse(nchar(lab$gene) > max_label_chars, paste0(substr(lab$gene, 1, max_label_chars - 1), "\u2026"), lab$gene)
lab$lab_x <- lab$fc
lab$lab_y <- lab$y
lab$hjust <- 0.5
cap_idx <- which(lab$capped)
# The labels sit in headroom added above the cap line, so they never share space
# with the data cloud or with the repelled labels below it. Each side is a single
# row of labels with alternating heights, spaced along x so neighbours do not touch.
y_top <- y_cap
if (length(cap_idx) > 0) {
  y_top <- y_cap * 1.5
  cap_idx <- cap_idx[order(-lab$fc[cap_idx])]
  side_right <- lab$fc[cap_idx] >= 0
  for (side in c(TRUE, FALSE)) {
    rows <- cap_idx[side_right == side]
    if (length(rows) == 0) next
    # One label per row, so two labels on a side can never share horizontal space
    # whatever their length; a side holds at most max_capped_labels rows.
    k <- seq_along(rows)
    lab$lab_y[rows] <- y_cap + (y_top - y_cap) * (k - 0.5) / max_capped_labels
    lab$lab_x[rows] <- if (side) x_lim * 0.97 else -x_lim * 0.97
    lab$hjust[rows] <- if (side) 1 else 0
  }
}

y_cut <- -log10(padj_cut)
pl <- ggplot(pts, aes(fc, y)) +
  geom_vline(xintercept = c(-fc_cut, fc_cut), linewidth = 0.25, linetype = "dashed", colour = "grey50") +
  geom_hline(yintercept = y_cut, linewidth = 0.25, linetype = "dashed", colour = "grey50") +
  geom_point(aes(colour = direction), size = 0.9, alpha = 0.8, stroke = 0) +
  geom_point(data = pts[pts$capped, , drop = FALSE], aes(colour = direction), size = 1.6, shape = 17) +
  geom_segment(
    data = lab[lab$capped, , drop = FALSE], aes(x = fc, y = y, xend = lab_x, yend = lab_y),
    linewidth = 0.2, colour = "grey40"
  ) +
  geom_text(
    data = lab[lab$capped, , drop = FALSE], aes(x = lab_x, y = lab_y, label = label, hjust = hjust),
    size = ZS_BASE_PT * 0.3528 * 0.85, family = ZS_FAMILY
  ) +
  geom_text_repel(
    data = lab[!lab$capped, , drop = FALSE], aes(label = gene), size = ZS_BASE_PT * 0.3528 * 0.85, family = ZS_FAMILY,
    min.segment.length = 0, segment.size = 0.2, segment.colour = "grey40",
    box.padding = 0.5, point.padding = 0.25, force = 3, force_pull = 0.5, max.overlaps = Inf, seed = 1,
    max.time = 8, max.iter = 100000, xlim = c(-x_lim, x_lim * 0.98)
  ) +
  scale_colour_manual(values = c(NS = ZS_NS, Down = ZS_DOWN, Up = ZS_UP), guide = "none") +
  scale_x_continuous(limits = c(-x_lim, x_lim)) +
  scale_y_continuous(
    limits = c(NA, if (length(cap_idx) > 0) y_top else NA),
    breaks = function(lim) { b <- scales::extended_breaks()(c(lim[1], if (length(cap_idx) > 0) y_cap else lim[2])); b[b <= max(y_cap, 0) | length(cap_idx) == 0] },
    expand = expansion(mult = c(0.02, if (any(!lab$capped)) 0.22 else 0.06))
  ) +
  labs(
    title = title,
    x = expression(log[2]~"fold change"),
    y = if (n_capped > 0) bquote(-log[10]~"adjusted P (capped at"~.(y_cap)*")") else expression(-log[10]~"adjusted P")
  ) +
  theme_zs()

zs_save(pl, outdir, "volcano", width_mm = 89, height_mm = 80, kind = "volcano", extra = list(
  input = basename(input),
  n_plotted = nrow(d), n_up = n_up, n_down = n_down, n_ns = nrow(d) - n_up - n_down,
  n_displayed_capped = n_capped, display_cap_neglog10p = if (n_capped > 0) y_cap else NULL,
  padj_cutoff = padj_cut, abs_log2fc_cutoff = fc_cut,
  label_repel = paste("ggrepel", as.character(utils::packageVersion("ggrepel"))),
  labelled = lab$gene,
  n_labels_requested = n_label_requested, n_labels_drawn = nrow(lab),
  n_labels_dropped = n_label_requested - nrow(lab),
  n_capped_labels_dropped = n_cap_requested - sum(lab$capped)
))

res <- data.frame(gene = d$gene, log2FC = d$fc, padj = d$p, neglog10_padj = nlp, significant = sig,
                  direction = tolower(direction), displayed_capped = capped)
write.table(res, file.path(outdir, "volcano.result.tsv"), sep = "\t", quote = FALSE, row.names = FALSE)
