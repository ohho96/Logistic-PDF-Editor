import CoreGraphics
import PDFKit

/// Converts between PencilKit/view coordinates and web-compatible PDF page space.
///
/// Web (pdf.js) uses a top-left origin in unscaled page units.
/// PDFKit page space uses a bottom-left origin.
public enum PDFCoordinateConverter {
    /// Convert a point in `pdfView` coordinates into web-compatible page units.
    public static func webPagePoint(
        fromViewPoint viewPoint: CGPoint,
        pdfView: PDFView,
        page: PDFPage
    ) -> Point {
        let pdfPoint = pdfView.convert(viewPoint, to: page)
        let bounds = page.bounds(for: pdfView.displayBox)
        return Point(
            x: Double(pdfPoint.x),
            y: Double(bounds.height - pdfPoint.y)
        )
    }

    /// Convert a web-compatible page point into `pdfView` coordinates for overlay rendering.
    public static func viewPoint(
        fromWebPagePoint point: Point,
        pdfView: PDFView,
        page: PDFPage
    ) -> CGPoint {
        let bounds = page.bounds(for: pdfView.displayBox)
        let pdfPoint = CGPoint(x: point.x, y: bounds.height - point.y)
        return pdfView.convert(pdfPoint, from: page)
    }

    public static func viewPoints(
        fromWebPagePoints points: [Point],
        pdfView: PDFView,
        page: PDFPage
    ) -> [CGPoint] {
        points.map { viewPoint(fromWebPagePoint: $0, pdfView: pdfView, page: page) }
    }
}
