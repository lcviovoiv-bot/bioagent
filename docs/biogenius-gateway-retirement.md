# Retiring the BioGenius gateway and SKU track

[ADR 0001](adr/0001-single-product-path.md) selects upstream Biomni A1 as the
product path. Admission and retirement are separate release changes.

The plan endpoint rejects new SKU drafts before writing records, and the
confirmation route rejects new SKU submissions before billing or scheduler
calls. A repeat request for an existing owned job returns its
current record. The job read, download, cancellation, and settlement paths
continue to use the original owner and funding authority. Existing approvals
and pending confirmations must be reconciled before removing their runtime.
Reviewed upstream plans use the existing versioned runtime approval path.
The legacy confirmation endpoint returns a dedicated error for those plans
before creating a run or bill.

Before retiring the service, run the read-only drain report against a
consistent local SQLite backup:

```bash
python3 scripts/check-legacy-gateway-drain.py /path/to/backup-copy.db
```

The report counts non-terminal gateway jobs and jobs with missing,
unconfirmed, or mismatched bill records. It exposes aggregate counts and
performs no writes. A nonzero result requires reconciliation with the actual
scheduler and billing authority. A zero result is limited to the supplied
SQLite snapshot.

Keep the gateway unit and existing work-directory and kernel connection
preflight checks while historical jobs still depend on them. The release that
removes the unit needs a verified rollback and evidence that historical
results remain downloadable, cross-account access is rejected, and the
original cancel and settlement paths are safe to retire. Review direct Go
job creation and existing chat draft callers as separate admissions before
removing the SKU catalog and its CI coverage.

Production acceptance needs the pinned upstream source and a verified
runtime configuration, plus a user-approved test conversation with evidence
of the actual selected upstream route. An answer on another route cannot
validate the upstream connection.
