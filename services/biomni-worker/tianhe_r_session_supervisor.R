#!/usr/bin/env Rscript
# Persistent A1 R session supervisor (Tianhe compute node).
#
# Runs inside one long-lived yhbatch allocation. It keeps a single R
# environment alive for the whole job and serves request files written by the
# bridge into requests/: <id>.R (code), <id>.meta (timeout seconds) and
# <id>.ok (ready marker). Responses are written atomically to
# responses/<id>.body in a length-prefixed format the Python bridge parses
# without needing a JSON library on either side.
#
# The session ends on a shutdown marker, an idle timeout, or the maximum
# lifetime (kept below the scheduler walltime so the job exits cleanly before
# Slurm kills it). Every exit writes a state file with the reason.
#
# This file is generated/staged as part of the session job; it is not run on
# the worker host.

options(warn = 1)

session_dir <- getwd()
requests_dir <- file.path(session_dir, "requests")
responses_dir <- file.path(session_dir, "responses")
dir.create(requests_dir, showWarnings = FALSE, recursive = TRUE)
dir.create(responses_dir, showWarnings = FALSE, recursive = TRUE)

number_env <- function(name, default, minimum) {
  value <- suppressWarnings(as.numeric(Sys.getenv(name, "")))
  if (!is.finite(value) || value < minimum) default else value
}

idle_timeout <- number_env("A1_IDLE_TIMEOUT", 600, 10)
max_lifetime <- number_env("A1_MAX_LIFETIME", 3300, 60)
default_timeout <- number_env("A1_REQUEST_TIMEOUT", 120, 1)
poll_seconds <- number_env("A1_POLL_SECONDS", 1, 0.2)
max_text <- number_env("A1_MAX_OUTPUT_CHARS", 100000, 1000)

started_at <- Sys.time()
last_activity <- started_at
session_env <- new.env(parent = globalenv())

write_atomic <- function(path, bytes) {
  tmp <- paste0(path, ".tmp")
  con <- file(tmp, "wb")
  writeBin(bytes, con)
  close(con)
  if (!file.rename(tmp, path)) {
    file.remove(path)
    file.rename(tmp, path)
  }
}

write_state <- function(reason) {
  write_atomic(file.path(session_dir, "state"),
               charToRaw(paste0(reason, " ", as.integer(Sys.time()), "\n")))
}

heartbeat <- function(status) {
  write_atomic(file.path(session_dir, "heartbeat"),
               charToRaw(paste0(as.integer(Sys.time()), " ", status, "\n")))
}

session_token <- Sys.getenv("A1_SESSION_TOKEN", "")
if (!nzchar(session_token)) {
  write_state("token_missing")
  quit(save = "no", status = 2)
}

reject <- function(id, meta_path, code_path) {
  unlink(c(meta_path, code_path, file.path(requests_dir, paste0(id, ".ok"))))
  cat(id, as.integer(Sys.time()), "\n",
      file = file.path(session_dir, "rejected"), append = TRUE)
}

write_response <- function(id, ok, exit_code, timedout, text, stderr) {
  text <- paste(text, collapse = "\n")
  stderr <- paste(stderr, collapse = "\n")
  if (nchar(text, type = "bytes") > max_text) {
    text <- paste0(substr(text, 1, max_text), "\n[... truncated ...]")
  }
  if (nchar(stderr, type = "bytes") > max_text) {
    stderr <- paste0(substr(stderr, 1, max_text), "\n[... truncated ...]")
  }
  header <- sprintf(
    "A1R1\nid=%s\nok=%d\nexit=%d\ntimedout=%d\ntext=%d\nstderr=%d\n\n",
    id, as.integer(ok), as.integer(exit_code), as.integer(timedout),
    nchar(text, type = "bytes"), nchar(stderr, type = "bytes"))
  write_atomic(file.path(responses_dir, paste0(id, ".body")),
               c(charToRaw(header), charToRaw(text), charToRaw(stderr)))
}

run_request <- function(id) {
  meta_path <- file.path(requests_dir, paste0(id, ".meta"))
  code_path <- file.path(requests_dir, paste0(id, ".R"))
  timeout <- default_timeout
  request_token <- ""
  if (file.exists(meta_path)) {
    meta <- readLines(meta_path, warn = FALSE)
    token_line <- grep("^token=", meta, value = TRUE)
    if (length(token_line) > 0) request_token <- sub("^token=", "", token_line[[1]])
    timeout_line <- grep("^timeout=", meta, value = TRUE)
    if (length(timeout_line) > 0) {
      value <- suppressWarnings(as.numeric(sub("^timeout=", "", timeout_line[[1]])))
      if (is.finite(value) && value >= 1) timeout <- min(value, 3600)
    }
  }
  if (!identical(request_token, session_token)) {
    reject(id, meta_path, code_path)
    return(0L)
  }
  code <- paste(readLines(code_path, warn = FALSE), collapse = "\n")
  ok <- TRUE
  timedout <- FALSE
  err <- character()
  text <- character()
  started <- Sys.time()
  setTimeLimit(elapsed = timeout, transient = TRUE)
  tryCatch({
    text <- capture.output({
      for (expr in parse(text = code)) {
        value <- withVisible(eval(expr, session_env))
        if (value$visible) print(value$value)
      }
    }, type = "output")
  }, error = function(e) {
    message_text <- conditionMessage(e)
    if (grepl("reached elapsed time limit", message_text, fixed = TRUE) ||
        grepl("reached session time limit", message_text, fixed = TRUE)) {
      timedout <<- TRUE
      err <<- paste0("request timeout after ", timeout, "s")
    } else {
      ok <<- FALSE
      err <<- message_text
    }
  })
  setTimeLimit(elapsed = Inf, transient = TRUE)
  write_response(id, ok, if (ok) 0L else 1L, timedout, text, err)
  unlink(c(code_path, meta_path, file.path(requests_dir, paste0(id, ".ok"))))
  as.integer(difftime(Sys.time(), started, units = "secs") * 1000)
}

write_atomic(file.path(session_dir, "ready"), charToRaw(paste0(
  "host=", Sys.info()[["nodename"]],
  " pid=", Sys.getpid(),
  " r=", paste(R.version$major, R.version$minor, sep = "."),
  " started=", as.integer(started_at), "\n")))
heartbeat("idle")

reason <- "exited"
repeat {
  shutdown_path <- file.path(session_dir, "shutdown")
  if (file.exists(shutdown_path)) {
    supplied <- trimws(readLines(shutdown_path, n = 1, warn = FALSE))
    if (identical(supplied, session_token)) {
      reason <- "closed"
      break
    }
    unlink(shutdown_path)
    cat("shutdown", as.integer(Sys.time()), "\n",
        file = file.path(session_dir, "rejected"), append = TRUE)
  }
  now <- Sys.time()
  if (as.numeric(difftime(now, started_at, units = "secs")) > max_lifetime) {
    reason <- "lifetime_exit"
    break
  }
  if (as.numeric(difftime(now, last_activity, units = "secs")) > idle_timeout) {
    reason <- "idle_exit"
    break
  }
  pending <- list.files(requests_dir, pattern = "\\.ok$", full.names = FALSE)
  if (length(pending) > 0) {
    ids <- sort(sub("\\.ok$", "", pending))
    id <- ids[[1]]
    if (file.exists(file.path(requests_dir, paste0(id, ".R")))) {
      heartbeat("busy")
      tryCatch(run_request(id), error = function(e) {
        write_response(id, FALSE, 1L, FALSE, character(),
                      paste0("supervisor error: ", conditionMessage(e)))
        unlink(file.path(requests_dir, paste0(id, c(".R", ".meta", ".ok"))))
      })
      last_activity <- Sys.time()
    } else {
      unlink(file.path(requests_dir, paste0(id, ".ok")))
    }
  } else {
    heartbeat("idle")
  }
  Sys.sleep(poll_seconds)
}

write_state(reason)
quit(save = "no", status = 0)
