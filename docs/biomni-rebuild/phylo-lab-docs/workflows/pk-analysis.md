# DMPK scientist: run a PK analysis you can defend

> Turn a concentration-time table into a transparent non-compartmental analysis (NCA) with auditable code, linear/log plots, and an exportable report

## 1. Upload concentration-time data

Upload a tidy CSV (`subject`, `time_h`, `conc_ng_mL`, `dose_mg`) with explicit units in the column headers.

## 2. State NCA methodology up front

```text
Run a non-compartmental analysis on pk_study.csv (single oral dose).
Report Cmax, Tmax, AUC0-t, AUC0-inf, terminal half-life, and CL/F per subject,
and summarize by geometric mean and CV%. Use linear-up/log-down for AUC and
list the exact points and R^2 used for each terminal slope. Plot individual and
mean concentration-time profiles on linear and semi-log scales.
```

## 3. Inspect terminal-phase selection and code

Review BLQ handling and `%AUCextrap`, audit the Python/R calculation cells behind every parameter, run sensitivity follow-ups if needed, and export the report.
