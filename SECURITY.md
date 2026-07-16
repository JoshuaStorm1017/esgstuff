# Security

ESGStuff is designed for deployment behind an authenticated reverse proxy or on a trusted local network. The built-in actor model is authorization context, not an internet-grade password system.

- Bind to loopback by default. Put TLS and authentication in a reverse proxy before exposing the service.
- Enable `ESGSTUFF_TRUST_PROXY_AUTH=true` only when direct access to the Node process is blocked and the proxy overwrites `X-ESGStuff-Actor-Id`.
- Configure trusted proxy addresses in Settings. Loopback remains trusted for local administration.
- Back up the JSON data file and restrict its filesystem permissions; it contains evidence references and organization inventory data.
- State-changing requests require same-origin JSON requests. Security headers disallow framing, external scripts, and broad browser capabilities.
- Reports and attestations are application-level immutable records. For regulated assurance, pair exports with signed external retention/WORM controls.
- Backup SHA-256 digests detect accidental or unsophisticated file tampering but are not signatures: anyone able to rewrite a backup can calculate a new digest. Use signed external retention when authenticity must be independently provable.

Report vulnerabilities privately to the repository owner. Do not include production data or credentials in reports.
