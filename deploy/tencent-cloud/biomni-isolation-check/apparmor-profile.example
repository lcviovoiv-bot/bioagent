# PROPOSAL ONLY: not loaded by any script or unit.
# First verify installed AppArmor ABI/parser and whether this exact helper needs
# a userns exception. Syntax must pass the host's parser without loading it.
abi <abi/4.0>,
include <tunables/global>
profile biogenius_isocheck_c0465ef9 /opt/biogenius-isolation-check-c0465ef9/bin/bwrap flags=(unconfined) {
  userns,
}
