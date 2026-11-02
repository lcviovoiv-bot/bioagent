CREATE TABLE IF NOT EXISTS A1RuntimePrincipal (
 id TEXT NOT NULL PRIMARY KEY,
 tokenSha256 TEXT NOT NULL UNIQUE CHECK(length(tokenSha256)=64 AND tokenSha256 NOT GLOB '*[^0-9a-f]*'),
 instance TEXT NOT NULL, deploymentId TEXT NOT NULL, signerId TEXT NOT NULL, kid TEXT NOT NULL,
 outcomeKeyFingerprint TEXT NOT NULL CHECK(length(outcomeKeyFingerprint)=64 AND outcomeKeyFingerprint NOT GLOB '*[^0-9a-f]*'),
 status TEXT NOT NULL CHECK(status IN ('active','revoked'))
);
CREATE TABLE IF NOT EXISTS A1ExecutionTicketKey (
 kid TEXT NOT NULL PRIMARY KEY, publicKeyPem TEXT NOT NULL CHECK(publicKeyPem LIKE '-----BEGIN PUBLIC KEY-----%'),
 issuer TEXT NOT NULL, audience TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','revoked')),
 notBeforeMs BIGINT NOT NULL CHECK(typeof(notBeforeMs)='integer' AND notBeforeMs BETWEEN 0 AND 9007199254740991),
 notAfterMs BIGINT NOT NULL CHECK(typeof(notAfterMs)='integer' AND notAfterMs BETWEEN 1 AND 9007199254740991 AND notAfterMs>notBeforeMs)
);
