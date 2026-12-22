# paperfulpost

Rust SDK for the paperfulpost API: send a PDF to a person, have them sign it on paper, and follow it to the result.

```sh
cargo add paperfulpost
cargo add tokio --features macros,rt-multi-thread
```

```rust,no_run
use paperfulpost::{Paperful, Upload, types};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pf = Paperful::new(std::env::var("PAPERFUL_KEY")?)?;
    let request = pf
        .signature_requests()
        .create_with_upload(
            types::SignatureRequestCreate::builder()
                .signer(types::SignatureRequestCreateSigner::builder().name("Example Holdings Test Co")),
            Upload::from_path("agreement.pdf"),
        )
        .await?;
    println!("{}", request.id);
    Ok(())
}
```

Test keys (`pfp_test_...`) never print, mail or charge. Async on tokio, HTTP by `reqwest` with rustls. Request and response types are in `paperfulpost::types`. Keys and secret links are `SecretText`, redacted in `Debug` output; read one with `expose_secret()`.

## Docs

Full documentation: https://app.paperfulpost.com/docs (for agents: https://app.paperfulpost.com/docs/llms.txt).

## License

MIT
