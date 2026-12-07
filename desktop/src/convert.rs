//! Convert: Word (.docx), Excel/CSV, JPG/PNG and PDF files -> PDF.

use std::io::Read;
use std::path::Path;

use anyhow::{Context, Result, anyhow, bail};
use calamine::{Data, Reader, open_workbook_auto};
use quick_xml::events::Event;

use crate::fill::parse_spreadsheet_text;
use crate::model::{extension_of, sanitize_file_name};
use crate::pdf::{self, Block};

pub const CONVERT_EXTENSIONS: [&str; 10] = ["pdf", "jpg", "jpeg", "png", "docx", "xlsx", "xls", "xlsm", "ods", "csv"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Pdf,
    Image,
    Word,
    Spreadsheet,
}

pub fn kind_of(file_name: &str) -> Result<Kind> {
    Ok(match extension_of(file_name).as_str() {
        "pdf" => Kind::Pdf,
        "jpg" | "jpeg" | "png" => Kind::Image,
        "docx" => Kind::Word,
        "xlsx" | "xls" | "xlsm" | "xlsb" | "ods" | "csv" | "tsv" => Kind::Spreadsheet,
        "doc" => bail!("Older Word .doc files need to be saved as .docx first"),
        _ => bail!("Use a JPG, PNG, Word (.docx), Excel, CSV, or PDF file"),
    })
}

pub fn pdf_name_for(file_name: &str) -> String {
    let safe = sanitize_file_name(file_name);
    let base = match safe.rfind('.') {
        Some(dot) if dot > 0 => &safe[..dot],
        _ => safe.as_str(),
    };
    format!("{}.pdf", if base.is_empty() { "document" } else { base })
}

/// Converts one file to PDF bytes.
pub fn convert_file(path: &Path) -> Result<Vec<u8>> {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    let kind = kind_of(name)?;
    let bytes = std::fs::read(path).with_context(|| format!("Could not read {name}"))?;
    if bytes.is_empty() {
        bail!("{name} is empty");
    }
    match kind {
        Kind::Pdf => {
            pdf::page_count(&bytes)?;
            Ok(bytes)
        }
        Kind::Image => pdf::image_to_pdf(&bytes),
        Kind::Word => pdf::blocks_to_pdf(&docx_blocks(&bytes)?),
        Kind::Spreadsheet => spreadsheet_to_pdf(path),
    }
}

fn data_to_string(cell: &Data) -> String {
    match cell {
        Data::Empty => String::new(),
        Data::String(text) => text.trim().to_string(),
        Data::Float(value) => {
            if value.fract() == 0.0 && value.abs() < 1e15 {
                format!("{}", *value as i64)
            } else {
                value.to_string()
            }
        }
        Data::Int(value) => value.to_string(),
        Data::Bool(value) => value.to_string(),
        Data::DateTime(value) => value
            .as_datetime()
            .map(|dt| {
                if dt.time() == chrono::NaiveTime::MIN {
                    dt.format("%m/%d/%Y").to_string()
                } else {
                    dt.format("%m/%d/%Y %H:%M").to_string()
                }
            })
            .unwrap_or_else(|| value.to_string()),
        Data::DateTimeIso(text) | Data::DurationIso(text) => text.clone(),
        Data::Error(error) => format!("#{error:?}"),
    }
}

/// First (or preferred) sheet of a workbook as trimmed strings, blank rows dropped.
pub fn excel_grid(path: &Path, preferred_sheet: Option<&str>) -> Result<Vec<Vec<String>>> {
    let mut workbook = open_workbook_auto(path).map_err(|e| anyhow!("Could not read that Excel file ({e})"))?;
    let names = workbook.sheet_names().to_vec();
    let name = preferred_sheet
        .and_then(|wanted| names.iter().find(|n| n.trim().eq_ignore_ascii_case(wanted)))
        .or_else(|| names.first())
        .cloned()
        .ok_or_else(|| anyhow!("That Excel file has no sheets"))?;
    let range = workbook.worksheet_range(&name).map_err(|e| anyhow!("Could not read sheet {name} ({e})"))?;
    Ok(range
        .rows()
        .map(|row| row.iter().map(data_to_string).collect::<Vec<_>>())
        .filter(|row| row.iter().any(|cell| !cell.is_empty()))
        .collect())
}

fn trim_grid(mut grid: Vec<Vec<String>>) -> Vec<Vec<String>> {
    let width = grid
        .iter()
        .map(|row| row.iter().rposition(|cell| !cell.is_empty()).map(|i| i + 1).unwrap_or(0))
        .max()
        .unwrap_or(0);
    for row in &mut grid {
        row.resize(width, String::new());
    }
    grid
}

fn spreadsheet_to_pdf(path: &Path) -> Result<Vec<u8>> {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    let ext = extension_of(name);
    let mut blocks = Vec::new();
    if ext == "csv" || ext == "tsv" {
        let text = String::from_utf8_lossy(&std::fs::read(path)?).to_string();
        let grid = trim_grid(parse_spreadsheet_text(&text));
        push_table(&mut blocks, &grid);
    } else {
        let mut workbook = open_workbook_auto(path).map_err(|e| anyhow!("Could not read that spreadsheet ({e})"))?;
        let names = workbook.sheet_names().to_vec();
        if names.is_empty() {
            bail!("That spreadsheet has no sheets");
        }
        for (index, sheet) in names.iter().enumerate() {
            let Ok(range) = workbook.worksheet_range(sheet) else { continue };
            let grid: Vec<Vec<String>> = range
                .rows()
                .map(|row| row.iter().map(data_to_string).collect::<Vec<_>>())
                .filter(|row| row.iter().any(|c| !c.is_empty()))
                .collect();
            if grid.is_empty() {
                continue;
            }
            if index > 0 && !blocks.is_empty() {
                blocks.push(Block::PageBreak);
            }
            if names.len() > 1 {
                blocks.push(Block::Heading(sheet.clone()));
            }
            push_table(&mut blocks, &trim_grid(grid));
        }
    }
    if blocks.is_empty() {
        bail!("That spreadsheet is empty");
    }
    pdf::blocks_to_pdf(&blocks)
}

fn push_table(blocks: &mut Vec<Block>, grid: &[Vec<String>]) {
    for (index, row) in grid.iter().enumerate() {
        blocks.push(Block::Row { cells: row.clone(), header: index == 0 });
    }
}

/// Text, headings and tables from a .docx (layout and images are not kept).
pub fn docx_blocks(bytes: &[u8]) -> Result<Vec<Block>> {
    let mut archive =
        zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| anyhow!("That is not a valid .docx file"))?;
    let mut xml = String::new();
    archive
        .by_name("word/document.xml")
        .map_err(|_| anyhow!("That is not a valid .docx file"))?
        .read_to_string(&mut xml)?;

    let mut reader = quick_xml::Reader::from_str(&xml);
    let mut blocks = Vec::new();
    let mut paragraph = String::new();
    let mut heading = false;
    let mut in_text = false;
    let mut table_depth = 0usize;
    let mut row: Vec<String> = Vec::new();
    let mut cell = String::new();
    let mut table_rows = 0usize;

    loop {
        match reader.read_event().map_err(|e| anyhow!("Could not read the document ({e})"))? {
            Event::Start(tag) | Event::Empty(tag) if tag.name().as_ref() == b"w:pStyle" => {
                let style = tag
                    .attributes()
                    .flatten()
                    .find(|a| a.key.as_ref() == b"w:val")
                    .map(|a| String::from_utf8_lossy(&a.value).to_lowercase())
                    .unwrap_or_default();
                heading = style.starts_with("heading") || style == "title";
            }
            Event::Start(tag) => match tag.name().as_ref() {
                b"w:t" => in_text = true,
                b"w:tbl" => {
                    table_depth += 1;
                    table_rows = 0;
                }
                b"w:tr" => row.clear(),
                b"w:tc" => cell.clear(),
                b"w:p" => {
                    paragraph.clear();
                    heading = false;
                }
                _ => {}
            },
            Event::Empty(tag) => match tag.name().as_ref() {
                b"w:tab" => paragraph.push(' '),
                b"w:br" | b"w:cr" => paragraph.push('\n'),
                _ => {}
            },
            Event::Text(text) if in_text => {
                paragraph.push_str(&text.unescape().map(|t| t.into_owned()).unwrap_or_default());
            }
            Event::End(tag) => match tag.name().as_ref() {
                b"w:t" => in_text = false,
                b"w:p" => {
                    let text = paragraph.trim().to_string();
                    if table_depth > 0 {
                        if !cell.is_empty() && !text.is_empty() {
                            cell.push('\n');
                        }
                        cell.push_str(&text);
                    } else if !text.is_empty() {
                        blocks.push(if heading { Block::Heading(text) } else { Block::Paragraph(text) });
                    }
                    paragraph.clear();
                }
                b"w:tc" => row.push(std::mem::take(&mut cell)),
                b"w:tr" => {
                    if row.iter().any(|c| !c.trim().is_empty()) {
                        blocks.push(Block::Row { cells: std::mem::take(&mut row), header: table_rows == 0 });
                        table_rows += 1;
                    }
                }
                b"w:tbl" => {
                    table_depth = table_depth.saturating_sub(1);
                    blocks.push(Block::Paragraph(String::new()));
                }
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }
    if blocks.iter().all(|b| matches!(b, Block::Paragraph(t) if t.is_empty())) {
        bail!("That document has no text to convert");
    }
    Ok(blocks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn tiny_docx() -> Vec<u8> {
        let mut out = Vec::new();
        {
            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut out));
            zip.start_file("word/document.xml", zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(
                br#"<w:document xmlns:w="w"><w:body>
                <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Rate Con</w:t></w:r></w:p>
                <w:p><w:r><w:t>Pickup &amp; deliver</w:t></w:r><w:r><w:tab/><w:t>today</w:t></w:r></w:p>
                <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Container</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Size</w:t></w:r></w:p></w:tc></w:tr>
                <w:tr><w:tc><w:p><w:r><w:t>MSCU1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>40</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
                </w:body></w:document>"#,
            )
            .unwrap();
            zip.finish().unwrap();
        }
        out
    }

    #[test]
    fn reads_docx_text_headings_and_tables() {
        let blocks = docx_blocks(&tiny_docx()).unwrap();
        assert!(matches!(&blocks[0], Block::Heading(t) if t == "Rate Con"));
        assert!(matches!(&blocks[1], Block::Paragraph(t) if t == "Pickup & deliver today"));
        assert!(matches!(&blocks[2], Block::Row { cells, header: true } if cells == &["Container", "Size"]));
        assert!(matches!(&blocks[3], Block::Row { cells, header: false } if cells == &["MSCU1", "40"]));
    }

    #[test]
    fn names_and_kinds() {
        assert_eq!(pdf_name_for("Rate Con #4.docx"), "Rate-Con-4.pdf");
        assert_eq!(kind_of("a.JPG").unwrap(), Kind::Image);
        assert!(kind_of("old.doc").unwrap_err().to_string().contains(".docx"));
    }

    #[test]
    fn converts_csv_and_docx_end_to_end() {
        if !crate::pdf::tests::engine_available() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let csv = dir.path().join("loads.csv");
        std::fs::write(&csv, "Container,Size\nMSCU1,40\n").unwrap();
        assert!(convert_file(&csv).unwrap().starts_with(b"%PDF"));
        let docx = dir.path().join("rate.docx");
        std::fs::write(&docx, tiny_docx()).unwrap();
        assert!(convert_file(&docx).unwrap().starts_with(b"%PDF"));
    }
}
