# One request, end to end

This follows a single `POST /v1/signature_requests` from the Worker entry
to the queued webhook event. Each stop names one file and the one thing
that file decides. Read it with the files open.

The point of the layout: to change one stop, you read that stop's file
and the types in its signature. You should not need the stops before or
after it.

## The map

| Folder | What it is | Who may import it |
|---|---|---|
| `src/api/` | The API Worker's shell: entry, middleware order, route mounting | Nobody, tests and test utilities aside. It is a leaf. |
| `src/api-kit/` | What a route file needs: context types, schemas, idempotency wiring, upload body parsing | Route files, `requests`, `uploads`, tests |
| `src/http/` | Security headers, shared by every Worker that answers HTTP | Any Worker |
| `src/logging/` | The one structured log call | Anything |
| `src/<feature>/` | A feature. Other features enter through `<feature>-contract.ts` only | Per the contract |

`pnpm lint` enforces every row. The messages name the rule that fired.

## The stops

### 1. `src/api/api-worker.ts`: what the outside world is

`readAPIDeps` turns Cloudflare bindings and secrets into one typed
object, `APIDeps`: the database, the vault client, the pdf Worker client,
blob storage, the queue, the clock. This is the only file that knows a
binding's name. A test builds the same object from fakes.

It decides: which real thing stands behind each dependency.

### 2. `src/api/create-api-app.ts`: the order of checks

Every `/v1` route shares one sequence: request ID, security headers, a rate
limit by connection, the API version, key authentication, a rate limit
by key, and a request log row afterwards. The order is the security
property. The connection limit runs before the key is looked up so that
guessing keys is throttled.

It decides: what happens to every request before any feature sees it.

### 3. `src/api-kit/authenticate-api-key.ts`: who is calling

`authenticateAPIKey` hashes the raw key and looks it up. It returns an
`AuthenticatedKey`. That type carries a brand: a property keyed by a
symbol no other file can name. So an `AuthenticatedKey` cannot be made
by accident: a literal does not type-check, and lint refuses a cast to
it outside this file.

It decides: whether there is a caller, and which account and mode.

### 4. `src/requests/requests-routes.ts`: HTTP in, HTTP out

The route declares its OpenAPI shape, reads the body, and calls one
operation. It is the last file on the path that handles the request
object, apart from two helpers it calls. For create, those are:

- `readPDFUploadBody` and `runWithUpload` (stop 5), because the body may
  carry a PDF.
- `runIdempotentRoute` (`src/api-kit/run-idempotent-route.ts`), because a
  retried POST with the same `Idempotency-Key` must replay the first
  answer and not create a second request.

Then it calls `createSignatureRequest(readAccountScope(c), body, bind)`.

It decides: the wire shape of the route. Nothing about what create means.

### 5. `src/uploads/uploads-contract.ts`: receiving a PDF

A PDF can arrive in the multipart body or by URL. Either way it is read
once, as a stream. As the bytes pass, this file counts them, hashes
them, sends one copy to the vault to be sealed into storage, and sends
another to the pdf Worker to be surveyed. It never holds a large file
whole.

It decides: whether the bytes are an acceptable PDF, and where the
sealed original lives. What happens to a stored file later is
`src/files/`.

### 6. `src/api-kit/api-context.ts`: the scope

`AccountScope<K>` is what an operation receives in place of the request
object: the authenticated key, plus the dependencies named by `K`. The
database and the clock are always included.

`create-signature-request.ts` declares near its top:

```ts
type Scope = AccountScope<keyof UploadDeps | keyof TransitionDeps | 'mail' | 'queue' | 'secrets'>;
```

That one line is the list of everything create can touch. A reader does
not have to search the body to learn it, and the type checker stops the
body from reaching anything else.

`runAccountTransaction(scope, work)` opens a transaction under the
scope's key. Row-level security in Postgres then holds every read and
write to that key's account and mode, even where a query forgets a
filter.

It decides: what "acting for this caller" means in code.

### 7. `src/requests/create-signature-request.ts`: the operation

Read `createSignatureRequest` at the bottom first. It has three phases.

1. `prepareRequest`: everything that can refuse. Options, the daily test
   cap, the file, the address, the signature fields. Then the pdf Worker
   stamps the PDF and the vault seals it. Nothing is charged yet.
2. `writeRequest`: the one commit. One transaction writes the request,
   binds the idempotency claim to it, and records the
   `signature_request.created` event with its outbox row.
3. After the commit: the outbox row goes to the queue, and a mailed
   request goes to the mail provider.

The `try` ends at the commit, on purpose. Before it, a failure removes
every object this create stored. After it, a charged request points at
those objects, so nothing may remove them.

It decides: what creating a request means, and in what order.

### 8. `src/events/events-contract.ts`: the event

`recordEvent` runs inside the caller's transaction. It seals a snapshot
of the request and writes the event row and the outbox row. Because it
shares the transaction, an event exists if and only if the change it
describes committed.

It decides: that state and its event cannot disagree.

### 9. `src/webhooks/webhooks-contract.ts`: the queue

`enqueueOutboxRows` sends the outbox ID to the queue after the commit.
If that send fails, the row is still in the outbox, and the webhooks
Worker's sweeper finds it. From here the request is the webhooks
Worker's (`src/webhooks/webhooks-worker.ts`), which never imports
anything under `src/api/` or `src/api-kit/`. Lint checks that on the
bundled graph.

It decides: nothing new. It hands off.

## Where to make a change

| You want to | Open | You can ignore |
|---|---|---|
| Add a field to the create body | `src/requests/signature-request-schemas.ts`, then stop 7 | Stops 1 to 3, 5 |
| Change a size or page limit on uploads | `src/files/files-shared.ts` | Everything in `src/requests/` |
| Add a check every route must pass | `src/api/create-api-app.ts` | Every feature folder |
| Give an operation a new dependency | Its `type Scope` line | The route: its scope already fits |
| Add a binding | `src/api/api-worker.ts`, `APIDeps`, the wrangler config | Operations that do not name it |
| Change what a webhook receiver gets | `src/events/`, `src/webhooks/` | The API shell and kit |

## Finding out why a line is the way it is

Comments say why the code is the way it is. They do not carry plan or
review numbers. For the history of a line:

```sh
git blame -C -C --ignore-revs-file .git-blame-ignore-revs <file>
```

`-C -C` follows a line through file moves. The ignore file skips the
commits that only moved files or only rewrote comments. The commit you
land on ends with a `Plan:` trailer, and that plan holds the reasoning
and its reviews.

If that commit changed the line and did not introduce it, run blame
again from its parent:

```sh
git blame -C -C --ignore-revs-file .git-blame-ignore-revs <commit>^ -- <file>
```
