#!/usr/bin/env Rscript
# Bar chart from a two-column table (label, value). Draws absolute values to
# match the existing plot-agent contract, and says so in the axis label.
#
# Usage: bar.R --input table.tsv --out DIR [--title TEXT] [--max-bars 40]

args <- commandArgs(trailingOnly = TRUE)
script_dir <- dirname(sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1]))
source(file.path(script_dir, "theme.R"))

input <- zs_arg(args, "input")
outdir <- zs_arg(args, "out", ".")
max_bars <- as.integer(zs_num(zs_arg(args, "max-bars"), 40))
if (is.null(input) || !file.exists(input)) zs_fail("missing --input")

df <- read.delim(input, sep = "\t", check.names = FALSE, stringsAsFactors = FALSE)
if (ncol(df) < 2 || nrow(df) < 1) zs_fail("need a label column and a value column")
d <- data.frame(
  label = as.character(df[[1]]),
  value = abs(suppressWarnings(as.numeric(df[[2]]))),
  stringsAsFactors = FALSE
)
d$value[!is.finite(d$value)] <- 0
shown <- head(d, max_bars)
shown$label <- factor(shown$label, levels = unique(shown$label))

pl <- ggplot(shown, aes(label, value)) +
  geom_col(fill = ZS_PALETTE[6], width = 0.7) +
  labs(title = zs_arg(args, "title", "Bar chart"), x = NULL, y = sprintf("|%s|", names(df)[2])) +
  theme_zs() +
  theme(axis.text.x = element_text(angle = 45, hjust = 1))

w <- max(60, min(180, 25 + 5 * nrow(shown)))
zs_save(pl, outdir, "bar", width_mm = w, height_mm = 70, kind = "bar", extra = list(
  input = basename(input), n_rows = nrow(d), n_shown = nrow(shown), value_transform = "absolute value"
))
write.table(d, file.path(outdir, "bar.result.tsv"), sep = "\t", quote = FALSE, row.names = FALSE)
