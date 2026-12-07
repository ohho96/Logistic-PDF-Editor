// Dev helper: render page 1 of a PDF to PNG. `cargo run --example render -- in.pdf out.png [width]`
fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let bytes = std::fs::read(&args[1])?;
    let width = args.get(3).and_then(|w| w.parse().ok()).unwrap_or(1200);
    logistic_pdf_editor::pdf::render_page(&bytes, 0, width)?.save(&args[2])?;
    Ok(())
}
