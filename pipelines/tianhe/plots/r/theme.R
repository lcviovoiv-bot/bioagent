# Shared publication theme and writer for every R figure template.
# Sourced by each template. Keeps one place for fonts, palette and file output.
#
# Journal baseline (Nature figure guide): vector PDF with live text, sans-serif
# 5-7 pt, axes with ticks and units, colour-blind-safe palette, no gridlines,
# raster only at >= 300 dpi.

suppressPackageStartupMessages({
  library(ggplot2)
  library(jsonlite)
})

# Okabe-Ito, colour-blind safe. Index 1 is reserved for "no change / neutral".
ZS_PALETTE <- c(
  "#999999", "#E69F00", "#56B4E9", "#009E73",
  "#F0E442", "#0072B2", "#D55E00", "#CC79A7", "#000000"
)
ZS_UP <- "#D55E00"
ZS_DOWN <- "#0072B2"
ZS_NS <- "#999999"

# Fixed by default so the same job draws the same figure on every Tianhe node
# (probing installed fonts made the choice depend on which node ran the job).
# ZS_FONT_FAMILY opts into another family. The family is recorded in the provenance file.
zs_font_family <- function() {
  want <- Sys.getenv("ZS_FONT_FAMILY", "DejaVu Sans")
  have <- tryCatch(unique(systemfonts::system_fonts()$family), error = function(e) character())
  if (!(want %in% have)) stop(sprintf("font '%s' is not installed; set ZS_FONT_FAMILY to an installed family", want), call. = FALSE)
  want
}

ZS_FAMILY <- zs_font_family()
ZS_BASE_PT <- 7

theme_zs <- function(base_size = ZS_BASE_PT) {
  theme_classic(base_size = base_size, base_family = ZS_FAMILY) %+replace%
    theme(
      axis.line = element_line(linewidth = 0.4, colour = "black"),
      axis.ticks = element_line(linewidth = 0.4, colour = "black"),
      axis.ticks.length = unit(1.6, "mm"),
      axis.text = element_text(size = base_size, colour = "black"),
      axis.title = element_text(size = base_size + 1, colour = "black"),
      legend.title = element_text(size = base_size, colour = "black"),
      legend.text = element_text(size = base_size - 1, colour = "black"),
      legend.key.size = unit(3, "mm"),
      plot.title = element_text(size = base_size + 2, colour = "black", hjust = 0, face = "plain"),
      panel.grid = element_blank(),
      strip.background = element_blank(),
      strip.text = element_text(size = base_size, colour = "black"),
      plot.margin = margin(4, 6, 4, 4)
    )
}

zs_arg <- function(args, key, default = NULL) {
  hit <- which(args == paste0("--", key))
  if (length(hit) == 0 || hit[1] >= length(args)) return(default)
  args[hit[1] + 1]
}

zs_num <- function(x, default) {
  if (is.null(x) || length(x) == 0) return(default)
  v <- suppressWarnings(as.numeric(x[1]))
  if (is.na(v)) default else v
}

# Pick the first column whose lower-cased name is in `aliases`; NA when absent.
zs_col <- function(df, aliases) {
  low <- tolower(names(df))
  for (a in aliases) {
    i <- match(a, low)
    if (!is.na(i)) return(names(df)[i])
  }
  NA_character_
}

zs_fail <- function(msg) {
  cat(sprintf("[zs-plot] ERROR %s\n", msg), file = stderr())
  quit(status = 2, save = "no")
}

# Write PDF (fonts embedded, text kept as text), SVG and a 450 dpi PNG, then a
# provenance record that the Python gate and the delivery step read back.
zs_save <- function(plot, outdir, stem, width_mm, height_mm, kind, extra = list()) {
  dir.create(outdir, recursive = TRUE, showWarnings = FALSE)
  w_in <- width_mm / 25.4
  h_in <- height_mm / 25.4
  pdf_path <- file.path(outdir, paste0(stem, ".pdf"))
  svg_path <- file.path(outdir, paste0(stem, ".svg"))
  png_path <- file.path(outdir, paste0(stem, ".png"))
  ggsave(pdf_path, plot, width = w_in, height = h_in, device = grDevices::cairo_pdf)
  ggsave(svg_path, plot, width = w_in, height = h_in, device = svglite::svglite)
  ggsave(png_path, plot, width = w_in, height = h_in, dpi = 450, device = ragg::agg_png, bg = "white")
  prov <- c(
    list(
      figure = stem,
      kind = kind,
      engine = "r",
      r_version = R.version.string,
      ggplot2 = as.character(utils::packageVersion("ggplot2")),
      font_family = ZS_FAMILY,
      base_pt = ZS_BASE_PT,
      width_mm = width_mm,
      height_mm = height_mm,
      png_dpi = 450,
      files = c(basename(pdf_path), basename(svg_path), basename(png_path))
    ),
    extra
  )
  write(toJSON(prov, auto_unbox = TRUE, pretty = TRUE, null = "null"),
        file.path(outdir, paste0(stem, ".provenance.json")))
  cat(sprintf("[zs-plot] wrote %s (%s)\n", stem, kind))
  invisible(prov)
}
