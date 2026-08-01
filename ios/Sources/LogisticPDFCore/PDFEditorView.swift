import SwiftUI
import PDFKit
import PencilKit

public struct PDFEditorView: UIViewRepresentable {
    public let pdfURL: URL
    @Binding public var currentPage: Int
    public let annotations: [Annotation]
    public let selectedTool: DocumentEditorViewModel.EditorTool
    public let onFreehandComplete: ([Point]) -> Void
    public let canAnnotate: Bool

    public init(
        pdfURL: URL,
        currentPage: Binding<Int>,
        annotations: [Annotation],
        selectedTool: DocumentEditorViewModel.EditorTool,
        onFreehandComplete: @escaping ([Point]) -> Void,
        canAnnotate: Bool
    ) {
        self.pdfURL = pdfURL
        self._currentPage = currentPage
        self.annotations = annotations
        self.selectedTool = selectedTool
        self.onFreehandComplete = onFreehandComplete
        self.canAnnotate = canAnnotate
    }

    public func makeUIView(context: Context) -> PDFEditorUIView {
        let view = PDFEditorUIView()
        view.configure(
            url: pdfURL,
            onFreehandComplete: onFreehandComplete,
            canAnnotate: canAnnotate
        )
        return view
    }

    public func updateUIView(_ uiView: PDFEditorUIView, context: Context) {
        uiView.goToPage(currentPage)
        uiView.setDrawingEnabled(selectedTool == .freehand && canAnnotate)
        uiView.updateAnnotations(annotations.filter { $0.page == currentPage })
    }
}

public final class PDFEditorUIView: UIView {
    private let pdfView = PDFView()
    private let overlayView = AnnotationOverlayUIView()
    private let canvasView = PKCanvasView()
    private var onFreehandComplete: (([Point]) -> Void)?
    private var canAnnotate = false

    public override init(frame: CGRect) {
        super.init(frame: frame)
        setupViews()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        setupViews()
    }

    private func setupViews() {
        pdfView.translatesAutoresizingMaskIntoConstraints = false
        pdfView.autoScales = true
        pdfView.displayMode = .singlePage
        pdfView.displayDirection = .vertical

        overlayView.translatesAutoresizingMaskIntoConstraints = false
        overlayView.isUserInteractionEnabled = false
        overlayView.backgroundColor = .clear
        overlayView.pdfView = pdfView

        canvasView.translatesAutoresizingMaskIntoConstraints = false
        canvasView.backgroundColor = .clear
        canvasView.isOpaque = false
        canvasView.drawingPolicy = .anyInput
        canvasView.delegate = self
        canvasView.isHidden = true
        // Prefer Pencil when available; still allow finger via .anyInput.
        canvasView.tool = PKInkingTool(.pen, color: .black, width: 2)

        addSubview(pdfView)
        addSubview(overlayView)
        addSubview(canvasView)

        NSLayoutConstraint.activate([
            pdfView.topAnchor.constraint(equalTo: topAnchor),
            pdfView.leadingAnchor.constraint(equalTo: leadingAnchor),
            pdfView.trailingAnchor.constraint(equalTo: trailingAnchor),
            pdfView.bottomAnchor.constraint(equalTo: bottomAnchor),
            overlayView.topAnchor.constraint(equalTo: pdfView.topAnchor),
            overlayView.leadingAnchor.constraint(equalTo: pdfView.leadingAnchor),
            overlayView.trailingAnchor.constraint(equalTo: pdfView.trailingAnchor),
            overlayView.bottomAnchor.constraint(equalTo: pdfView.bottomAnchor),
            canvasView.topAnchor.constraint(equalTo: pdfView.topAnchor),
            canvasView.leadingAnchor.constraint(equalTo: pdfView.leadingAnchor),
            canvasView.trailingAnchor.constraint(equalTo: pdfView.trailingAnchor),
            canvasView.bottomAnchor.constraint(equalTo: pdfView.bottomAnchor),
        ])
    }

    public func configure(url: URL, onFreehandComplete: @escaping ([Point]) -> Void, canAnnotate: Bool) {
        self.onFreehandComplete = onFreehandComplete
        self.canAnnotate = canAnnotate

        if let document = PDFDocument(url: url) {
            pdfView.document = document
        }
    }

    public func goToPage(_ page: Int) {
        guard let document = pdfView.document, page >= 1, page <= document.pageCount else {
            return
        }
        if let pdfPage = document.page(at: page - 1) {
            pdfView.go(to: pdfPage)
        }
        overlayView.setNeedsDisplay()
    }

    public func updateAnnotations(_ annotations: [Annotation]) {
        overlayView.annotations = annotations
        overlayView.setNeedsDisplay()
    }

    public func setDrawingEnabled(_ enabled: Bool) {
        canvasView.isHidden = !enabled
        canvasView.isUserInteractionEnabled = enabled && canAnnotate
        if !enabled {
            canvasView.drawing = PKDrawing()
        }
    }

    private func currentPage() -> PDFPage? {
        pdfView.currentPage
    }

    private func convertStrokePointsToWebPageSpace(_ strokes: [PKStroke]) -> [Point] {
        guard let page = currentPage() else { return [] }

        var points: [Point] = []
        for stroke in strokes {
            for pathPoint in stroke.path {
                // PencilKit points are in canvas/view coordinates.
                let viewPoint = canvasView.convert(pathPoint.location, to: pdfView)
                let webPoint = PDFCoordinateConverter.webPagePoint(
                    fromViewPoint: viewPoint,
                    pdfView: pdfView,
                    page: page
                )
                points.append(webPoint)
            }
        }
        return points
    }
}

extension PDFEditorUIView: PKCanvasViewDelegate {
    public func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {}

    public func canvasViewDidEndUsingTool(_ canvasView: PKCanvasView) {
        let strokes = canvasView.drawing.strokes
        guard !strokes.isEmpty else { return }

        let points = convertStrokePointsToWebPageSpace(strokes)
        guard points.count > 1 else {
            canvasView.drawing = PKDrawing()
            return
        }

        onFreehandComplete?(points)
        canvasView.drawing = PKDrawing()
    }
}

public final class AnnotationOverlayUIView: UIView {
    public weak var pdfView: PDFView?
    public var annotations: [Annotation] = []

    public override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext(),
              let pdfView,
              let page = pdfView.currentPage else { return }

        for annotation in annotations {
            switch annotation.payload {
            case .highlight(let pdfRect, let color):
                let topLeft = PDFCoordinateConverter.viewPoint(
                    fromWebPagePoint: Point(x: pdfRect.x, y: pdfRect.y),
                    pdfView: pdfView,
                    page: page
                )
                let bottomRight = PDFCoordinateConverter.viewPoint(
                    fromWebPagePoint: Point(
                        x: pdfRect.x + pdfRect.width,
                        y: pdfRect.y + pdfRect.height
                    ),
                    pdfView: pdfView,
                    page: page
                )
                let drawRect = CGRect(
                    x: min(topLeft.x, bottomRight.x),
                    y: min(topLeft.y, bottomRight.y),
                    width: abs(bottomRight.x - topLeft.x),
                    height: abs(bottomRight.y - topLeft.y)
                )
                let uiColor = UIColor(hex: color) ?? UIColor.yellow.withAlphaComponent(0.4)
                context.setFillColor(uiColor.cgColor)
                context.fill(drawRect)

            case .stamp(let pdfRect, let label, _):
                let topLeft = PDFCoordinateConverter.viewPoint(
                    fromWebPagePoint: Point(x: pdfRect.x, y: pdfRect.y),
                    pdfView: pdfView,
                    page: page
                )
                let bottomRight = PDFCoordinateConverter.viewPoint(
                    fromWebPagePoint: Point(
                        x: pdfRect.x + pdfRect.width,
                        y: pdfRect.y + pdfRect.height
                    ),
                    pdfView: pdfView,
                    page: page
                )
                let drawRect = CGRect(
                    x: min(topLeft.x, bottomRight.x),
                    y: min(topLeft.y, bottomRight.y),
                    width: abs(bottomRight.x - topLeft.x),
                    height: abs(bottomRight.y - topLeft.y)
                )
                context.setStrokeColor(UIColor.red.cgColor)
                context.setLineWidth(2)
                context.stroke(drawRect)

                let attrs: [NSAttributedString.Key: Any] = [
                    .font: UIFont.boldSystemFont(ofSize: 14),
                    .foregroundColor: UIColor.red,
                ]
                label.draw(in: drawRect, withAttributes: attrs)

            case .freehand(let points, let strokeWidth, let color):
                guard points.count > 1 else { continue }
                let viewPoints = PDFCoordinateConverter.viewPoints(
                    fromWebPagePoints: points,
                    pdfView: pdfView,
                    page: page
                )
                guard let first = viewPoints.first else { continue }

                context.setStrokeColor((UIColor(hex: color) ?? .black).cgColor)
                context.setLineWidth(CGFloat(strokeWidth))
                context.setLineCap(.round)
                context.setLineJoin(.round)
                context.beginPath()
                context.move(to: first)
                for point in viewPoints.dropFirst() {
                    context.addLine(to: point)
                }
                context.strokePath()

            case .signature:
                break
            }
        }
    }
}

private extension UIColor {
    convenience init?(hex: String) {
        var hexSanitized = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        if hexSanitized.hasPrefix("#") {
            hexSanitized.removeFirst()
        }

        if hexSanitized.count == 8 {
            var rgba: UInt64 = 0
            guard Scanner(string: hexSanitized).scanHexInt64(&rgba) else { return nil }
            self.init(
                red: CGFloat((rgba >> 24) & 0xFF) / 255,
                green: CGFloat((rgba >> 16) & 0xFF) / 255,
                blue: CGFloat((rgba >> 8) & 0xFF) / 255,
                alpha: CGFloat(rgba & 0xFF) / 255
            )
            return
        }

        var rgb: UInt64 = 0
        guard Scanner(string: hexSanitized).scanHexInt64(&rgb) else { return nil }
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}
