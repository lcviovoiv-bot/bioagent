import sys,json
sys.path.insert(0,r'D:\BioAgent-model-authority-state-20261102\services\biomni-worker')
from a1_model_authority_state import *
i=AuthorityIdentity(b'binding',b'policy',b'registration',b'pin')
o=ValidatedLeaseObservation(i,110,110)
s=ModelAuthorityState.from_trusted_initial_observation(o,children=('sender','payload'),policy_expires_at=200,fixed_wall_deadline=200,fixed_monotonic_deadline=200,now=ClockSample(100,10))
before=s.inspect().deadline_monotonic
t=s.begin_refresh(ClockSample(101,15))
r=s.complete_refresh(t,o,ClockSample(101,15))
after=s.inspect().deadline_monotonic
print(json.dumps({'initialDeadline':before,'unchangedLeaseAfterRefresh':after,'extendedWithoutNewLease':after>before}))
for name,policy,wall in [('policy',125,200),('fixed_wall',200,125)]:
    o=ValidatedLeaseObservation(i,200,200)
    s=ModelAuthorityState.from_trusted_initial_observation(o,children=('sender','payload'),policy_expires_at=policy,fixed_wall_deadline=wall,fixed_monotonic_deadline=200,now=ClockSample(100,20))
    t=s.begin_refresh(ClockSample(124,21))
    s.complete_refresh(t,o,ClockSample(124,21))
    deadline=s.inspect().deadline_monotonic
    print(json.dumps({'bound':name,'afterForwardWall':deadline,'expectedAtMost':22,'stateAtMonotonicExpiry':s.check(ClockSample(124,22)).state.value}))
