#!/usr/bin/env Rscript
# Box plot with raw points for one gene across groups. Input is a gene x sample
# matrix plus metadata (sample, group). Two groups get a Welch t-test p value.
#
# Usage: box.R --input counts.tsv --meta metadata.tsv --out DIR [--gene ID] [--title TEXT]

args <- commandArgs(trailingOnly = TRUE)
script_dir <- dirname(sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1]))
source(file.path(script_dir, "theme.R"))
suppressPackageStartupMessages(library(ggbeeswarm))

input <- zs_arg(args, "input")
meta_path <- zs_arg(args, "meta")
outdir <- zs_arg(args, "out", ".")
gene <- zs_arg(args, "gene")
if (is.null(input) || !file.exists(input)) zs_fail("missing --input")
if (is.null(meta_path) || !file.exists(meta_path)) zs_fail("missing --meta")

raw <- read.delim(input, sep = "\t", check.names = FALSE, stringsAsFactors = FALSE)
ids <- make.unique(as.character(raw[[1]]))
m <- as.matrix(raw[, -1, drop = FALSE])
storage.mode(m) <- "numeric"
rownames(m) <- ids
meta <- read.delim(meta_path, sep = "\t", check.names = FALSE, stringsAsFactors = FALSE)
sc <- zs_col(meta, c("sample", "id", "sample_id"))
gc <- zs_col(meta, c("group", "condition"))
if (is.na(sc) || is.na(gc)) zs_fail("metadata needs sample and group columns")

grp <- meta[[gc]][match(colnames(m), meta[[sc]])]
ok <- !is.na(grp)
if (sum(ok) < 4) zs_fail("fewer than 4 samples matched to a group")
m <- m[, ok, drop = FALSE]
grp <- factor(grp[ok], levels = unique(grp[ok]))

lm <- log2(m + 1)
if (is.null(gene)) gene <- rownames(lm)[which.max(apply(lm, 1, stats::var))]
if (!gene %in% rownames(lm)) zs_fail(sprintf("gene %s not in matrix", gene))
d <- data.frame(group = grp, value = as.numeric(lm[gene, ]))

p_text <- NULL
p_val <- NA_real_
if (nlevels(grp) == 2) {
  a <- d$value[d$group == levels(grp)[1]]
  b <- d$value[d$group == levels(grp)[2]]
  if (length(a) >= 2 && length(b) >= 2) {
    p_val <- stats::t.test(a, b)$p.value
    p_text <- sprintf("Welch t-test, P = %s", format(p_val, digits = 2, scientific = TRUE))
  }
}

cols <- setNames(ZS_PALETTE[2:9][seq_len(nlevels(grp))], levels(grp))
pl <- ggplot(d, aes(group, value, colour = group)) +
  geom_boxplot(width = 0.5, outlier.shape = NA, linewidth = 0.4, fill = NA) +
  geom_quasirandom(size = 1.2, width = 0.15, alpha = 0.9) +
  scale_colour_manual(values = cols, guide = "none") +
  # Zero-based axis: a truncated axis makes a small difference look large.
  scale_y_continuous(limits = c(0, NA), expand = expansion(mult = c(0, 0.08))) +
  labs(title = zs_arg(args, "title", gene), x = NULL, y = expression(log[2]~"(count + 1)")) +
  theme_zs()
if (!is.null(p_text)) pl <- pl + labs(subtitle = p_text) + theme(plot.subtitle = element_text(size = ZS_BASE_PT - 1))

zs_save(pl, outdir, "box", width_mm = 60, height_mm = 70, kind = "box", extra = list(
  input = basename(input), gene = gene, groups = levels(grp),
  n_per_group = as.list(table(grp)), welch_p = if (is.na(p_val)) NULL else p_val
))
write.table(cbind(sample = colnames(lm), d), file.path(outdir, "box.result.tsv"), sep = "\t", quote = FALSE, row.names = FALSE)
