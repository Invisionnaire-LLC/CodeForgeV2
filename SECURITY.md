# Security

## Model

CodeForge's server runs coding agents, terminals and Git on the machine that holds your files.
Anyone who can send it commands can, in effect, run code on that machine. The design follows from
that:

- The server listens on loopback only by default. Listening on any other address needs remote
  access enabled, and either TLS or an explicit, warned opt-in.
- Every client authenticates, including the local desktop app, which gets a bootstrap token
  through a private channel. Remote devices pair with a short-lived, single-use code and receive
  a device token that the server stores only hashed.
- Each device has scopes (read, run, files-write, terminal, admin) and a permission-mode ceiling.
  The server checks both on every call. Paired devices default to read + run, capped at
  supervised mode.
- Revoking a device invalidates its token and closes its connections immediately.
- WebSocket connections need a single-use ticket (valid 30 seconds, bound to one device) obtained
  over HTTP with the device token, so tokens never appear in URLs. Pairing codes travel in the URL
  fragment, which browsers never send to servers, and are removed from the address bar at once.
- Pairing and token failures are rate-limited (five per minute per address, then a one-minute
  lockout). A grant can never exceed the scopes and ceiling of the device that creates it.
- Requests from other sites' pages are refused (Origin checks on every API call and socket).
- File reads are confined to project roots, except for admin-scope clients.
- Provider credentials stay in the providers' own config directories or the OS keychain, never in
  CodeForge's database. Tokens and credential-like fields are redacted from logs.

## Reporting a vulnerability

Please report security issues privately to the maintainers rather than in a public issue. Include
the version (`codeforge-server version`), the steps to reproduce, and the impact you observed.
