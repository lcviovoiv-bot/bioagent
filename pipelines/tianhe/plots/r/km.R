#!/usr/bin/env Rscript
# Kaplan-Meier curves with survminer: confidence bands, log-rank P, risk table.
#
# Usage: km.R --input survival.tsv --out DIR [--title TEXT]
# Input columns: time, event (0/1), group.

args <- commandArgs(trailingOnly = TRUE)
script_dir <- dirname(sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1]))
source(file.path(script_dir, "theme.R"))
suppressPackageStartupMessages({
  library(survival)
  library(survminer)
})

input <- zs_arg(args, "input")
outdir <- zs_arg(args, "out", ".")
if (is.null(input) || !file.exists(input)) zs_fail("missing --input")

df <- read.delim(input, sep = "\t", check.names = FALSE, stringsAsFactors = FALSE)
tc <- zs_col(df, c("time", "os", "pfs", "os_time"))
ec <- zs_col(df, c("event", "status", "os_event"))
gc <- zs_col(df, c("group", "arm"))
if (is.na(tc) || is.na(ec) || is.na(gc)) zs_fail("need time, event and group columns")

d <- data.frame(
  time = suppressWarnings(as.numeric(df[[tc]])),
  event = suppressWarnings(as.numeric(df[[ec]])),
  group = factor(df[[gc]]),
  stringsAsFactors = FALSE
)
d <- d[is.finite(d$time) & d$event %in% c(0, 1) & !is.na(d$group), , drop = FALSE]
if (nlevels(droplevels(d$group)) < 2) zs_fail("need at least two groups")
d$group <- droplevels(d$group)

fit <- survfit(Surv(time, event) ~ group, data = d)
lr <- survdiff(Surv(time, event) ~ group, data = d)
p_lr <- stats::pchisq(lr$chisq, df = length(lr$n) - 1, lower.tail = FALSE)

cols <- ZS_PALETTE[2:9][seq_len(nlevels(d$group))]
t_max <- max(d$time)
gs <- ggsurvplot(
  fit, data = d, palette = cols, conf.int = TRUE, conf.int.alpha = 0.12,
  legend.labs = levels(d$group),
  # Top-right is empty for a decaying survival curve; keeps the P value off the lines.
  pval = sprintf("Log-rank P = %s", format(p_lr, digits = 2)),
  pval.coord = c(t_max * 0.62, 0.92),
  pval.size = ZS_BASE_PT * 0.3528 * 0.9,
  risk.table = TRUE, risk.table.height = 0.25,
  risk.table.fontsize = ZS_BASE_PT * 0.3528 * 0.9, censor.size = 1.6, size = 0.5,
  legend = "top", legend.title = "", xlab = "Time", ylab = "Survival probability",
  font.x = ZS_BASE_PT + 1, font.y = ZS_BASE_PT + 1, font.tickslab = ZS_BASE_PT, font.legend = ZS_BASE_PT,
  ggtheme = theme_zs(),
  # Name the risk-table rows in the group colours instead of anonymous keys.
  risk.table.y.text = TRUE, risk.table.y.text.col = TRUE,
  tables.theme = theme_zs()
)
gs$table <- gs$table + labs(title = "Number at risk", x = NULL) +
  theme(plot.title = element_text(size = ZS_BASE_PT, face = "plain"))

dir.create(outdir, recursive = TRUE, showWarnings = FALSE)
w_in <- 89 / 25.4
h_in <- 95 / 25.4
# print.ggsurvplot() calls grid.newpage() itself; on a fresh PDF device that
# leaves an empty first page. newpage = FALSE keeps it to a single page.
print_fig <- function() print(gs, newpage = FALSE)
grDevices::cairo_pdf(file.path(outdir, "km.pdf"), width = w_in, height = h_in); print_fig(); invisible(dev.off())
svglite::svglite(file.path(outdir, "km.svg"), width = w_in, height = h_in); print_fig(); invisible(dev.off())
ragg::agg_png(file.path(outdir, "km.png"), width = w_in, height = h_in, units = "in", res = 450, background = "white"); print_fig(); invisible(dev.off())

write(toJSON(list(
  figure = "km", kind = "survival", engine = "r",
  r_version = R.version.string,
  survminer = as.character(utils::packageVersion("survminer")),
  survival = as.character(utils::packageVersion("survival")),
  font_family = ZS_FAMILY, base_pt = ZS_BASE_PT, width_mm = 89, height_mm = 95, png_dpi = 450,
  input = basename(input), n = nrow(d), groups = levels(d$group),
  logrank_chisq = unname(lr$chisq), logrank_p = p_lr,
  files = c("km.pdf", "km.svg", "km.png")
), auto_unbox = TRUE, pretty = TRUE), file.path(outdir, "km.provenance.json"))

write.table(
  data.frame(group_a = levels(d$group)[1], group_b = levels(d$group)[2], chi2 = unname(lr$chisq), pvalue = p_lr, n = nrow(d)),
  file.path(outdir, "km.result.tsv"), sep = "\t", quote = FALSE, row.names = FALSE
)
cat("[zs-plot] wrote km (survival)\n")
