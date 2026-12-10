# Security verification

Production Cloudflare API requests require configured secrets. Viewer, operator and administrator roles are enforced by the shared handler. Simulation controls and backup/restore require an administrator. Network operators coordinate across facilities. Named facility members receive scoped access. Network keys still identify roles rather than individual users. Only synthetic records belong in this demonstration.

Transfer approval re-runs the planner and writes the reservation and audit record in one transaction. Receiving or cancelling requires an approved record. Duplicate approval and receipt are covered in workerd. JSON requests have a 1.25 MB ceiling. Record writes validate field sets, references, quantities and dates. Queries use bound parameters. Same-origin POST checks, strict same-site HttpOnly cookies, HTTPS secure cookies, CSP and sanitized error responses are shared across runtimes. Node local unrestricted mode should be bound to loopback. Cloudflare has no public unrestricted mode.

npm audit reported zero known vulnerabilities in the lockfile during this run. This is a dependency advisory check. No penetration testing or regulatory certification was performed. Login rate limits are memory-resident and can reset when an instance restarts. Short-lived proposals and plan requests run against the current snapshot. Large-scale ingestion, identity-provider accounts, and per-facility database tenancy require further engineering.

## Authorization matrix

| Identity | Read scope | Inventory changes | Transfer decisions |
|---|---|---|---|
| Network administrator | Network and simulation | All, including imports, deletes and restore | Approve, reject, cancel, receive |
| Network coordinator (operator) | Network operations | Save and import | Approve, reject, cancel, receive |
| Network viewer | Network operations | None | None |
| Facility administrator | Assigned facilities and shared product catalogue | Save/delete assigned batches, demand and policies | None |
| Facility inventory personnel | Assigned facilities and shared product catalogue | Save assigned batches and demand | None |
| Facility viewer | Assigned facilities and shared product catalogue | None | None |
| Demo user | Synthetic simulation | Simulation records and scenario controls | Simulation only |

Facility users can see movements involving their facilities. Network audit and backup data are restricted. Facility-specific planning uses a membership-filtered snapshot. Network coordination requires the network operator or administrator role. Changing membership updates the effective scope of an existing session. Key rotation invalidates its session. Existing sessions from the earlier signing format require sign-in again.
