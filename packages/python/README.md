# paperfulpost

Python SDK for the paperfulpost API: send a PDF to a person, have them sign it on paper, and follow it to the result.

```sh
pip install paperfulpost
```

```python
import os
from pathlib import Path

from paperfulpost import Paperful

pf = Paperful(os.environ["PAPERFUL_KEY"])
request = pf.signature_requests.create(file=Path("agreement.pdf"), signer={"name": "Example Holdings Test Co"})
print(request.signer_url)  # shown once: give it to the signer
```

Test keys (`pfp_test_...`) never print, mail or charge. Python 3.11 or later. Methods are synchronous.

`file` takes a `file_` ID or an `https` URL as a `str`, or the PDF itself as bytes, a `pathlib.Path`, an open binary file or an iterator of bytes. A `str` is never opened as a local path. Errors are `PaperfulError`, `PaperfulConnectionError` and `PaperfulWebhookError`.

## Docs

Full documentation: https://app.paperfulpost.com/docs (for agents: https://app.paperfulpost.com/docs/llms.txt).

## License

MIT
