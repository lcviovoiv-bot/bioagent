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

x_lim <- max(abs(d$fc)) * 1.08
y_cut <- -log10(padj_cut)
pl <- ggplot(pts, aes(fc, y)) +
  geom_vline(xintercept = c(-fc_cut, fc_cut), linewidth = 0.25, linetype = "dashed", colour = "grey50") +
  geom_hline(yintercept = y_cut, linewidth = 0.25, linetype = "dashed", colour = "grey50") +
  geom_point(aes(colour = direction), size = 0.9, alpha = 0.8, stroke = 0) +
  geom_point(data = pts[pts$capped, , drop = FALSE], aes(colour = direction), size = 1.6, shape = 17) +
  geom_text_repel(
    data = lab, aes(label = gene), size = ZS_BASE_PT * 0.3528 * 0.85, family = ZS_FAMILY,
    min.segment.length = 0, segment.size = 0.2, segment.colour = "grey40",
    box.padding = 0.35, point.padding = 0.2, max.overlaps = Inf, seed = 1
  ) +
  scale_colour_manual(values = c(NS = ZS_NS, Down = ZS_DOWN, Up = ZS_UP), guide = "none") +
  scale_x_continuous(limits = c(-x_lim, x_lim)) +
  scale_y_continuous(expand = expansion(mult = c(0.02, 0.06))) +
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
  labelled = lab$gene
))

res <- data.frame(gene = d$gene, log2FC = d$fc, padj = d$p, neglog10_padj = nlp, significant = sig,
                  direction = tolower(direction), displayed_capped = capped)
write.table(res, file.path(outdir, "volcano.result.tsv"), sep = "\t", quote = FALSE, row.names = FALSE)
