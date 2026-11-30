# RDS trust bundle

`global-bundle.pem` is the public AWS RDS CA bundle, downloaded 2026-11-30 from https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem. It contains public certificates, not credentials.

Refresh from that official HTTPS URL before a CA rotation. Never disable certificate validation. `DB_CA_BUNDLE` can override the file path; `DB_TLS_SERVER_NAME` supports a local SSM tunnel while checking the real RDS hostname. See https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html.
