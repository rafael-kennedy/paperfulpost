# Glossary

One word per concept (conventions rule 4). Lint (`id-denylist` in
`eslint.config.mjs`) and spell-check (`flagWords` in `cspell.json`) flag the
banned synonyms. The glossary is not policy: agents add terms in ordinary
plans, checked by the ASR. These entries are proposed in plan 0002, unit 0;
Rafael may change any of them. The public API's names already match.

| Term | Meaning | Not |
|---|---|---|
| **account** | The paying party that owns API keys, requests and endpoints. | customer, caller, tenant (in identifiers; "caller" stays in prose about API clients) |
| **signer** | The person who signs a document. | recipient |
| **signature request** | A document sent to be signed. Short form: **request**. | job, order |
| **signature field** | A place on a page where the signer signs. | signature block |
| **page code** | The code printed on a stamped page that ties a scan to its request. | |
| **return sheet** | The sheet a signer sends back with the signed pages. | |
| **endpoint** | A webhook endpoint registered by an account. | hook, subscription |
| **event** | Something that happened to a request, recorded for delivery. | |
| **delivery** | One attempt set to one endpoint. | |
| **outbox row** | A pending event delivery stored in the database. | |
| **signer coordinates** | A signer's latitude and longitude (`signer.coordinates`), checked and not stored (plan 0003). | geo, latlng, position (for a signer's place only; "position" keeps its other meanings, such as a field's order or the event log position, so only geo and latlng are linted) |
