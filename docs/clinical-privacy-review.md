# SuwaDora · clinical privacy review

Independent project inspired by Colombo National Hospital. No affiliation or clinical approval. Use fabricated data only.

## Scope and decision

Source review of the API startup, Firebase handler, queue projection, clinical endpoints and patient resource hook. No production record inspection, penetration test, clinical validation or compliance certification. Keep real records out until the following checks have owners and documented evidence.

| Area | Observation | Before real use |
| --- | --- | --- |
| Patient | ClinicalEndpoints filters visit notes and results by patient and publication. Doctor publication checks care assignment. | With two fictional accounts verify only each owner's published records appear. Test sign-out, back navigation and account switching on shared devices. |
| Laboratory | LabStaff worklist returns all outstanding requests and entered values. The same operator can enter and verify. | Scope access by assigned laboratory. Require separate verifiers and test with two lab operators. Preserve doctor release. |
| Sessions | FirebaseBearerHandler validates ID tokens without an explicit revocation check. | Verify disabled and revoked users lose access, including existing hub sessions. Require staff MFA and idle sign-out. |
| Exposure | DoctorEndpoints public display projects token and room. This change requests no storage of API and hub responses and scopes UI snapshots to user and resource. | Check deployed headers, proxy logs and telemetry. Exclude clinical text, identifiers, query tokens and authorization headers from logs. |
| Governance | Hosting controls, backups and read auditing are unverified. | Review consent or other lawful basis, retention and deletion, vendor access, encryption, restore tests, incident response and access audit trails with privacy and clinical leads. Rotate previously shared credentials. |

Sample panels are local illustrations. They do not write to the database, trigger notifications or represent validated clinical intervals. Keep real identities and results out of test environments.

Guidance [OWASP REST security](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html) and [Firebase sessions](https://firebase.google.com/docs/auth/admin/manage-sessions).
