import SwiftUI
import PDFKit
import PencilKit

public struct PDFEditorView: UIViewRepresentable {
    public let pdfURL: URL
    @Binding public var currentPage: Int
    public let annotations: [Annotation]
    public let onFreehandComplete: ([Point]) -> Void
    public let canAnnotate: Bool

    public init(
        pdfURL: URL,
        currentPage: Binding<Int>,
        annotations: [Annotation],
        onFreehandComplete: @escaping ([Point]) -> Void,
        canAnnotate: Bool
    ) {
        self.pdfURL = pdfURL
        self._currentPage = currentPage
        self.annotations = annotations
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

        canvasView.translatesAutoresizingMaskIntoConstraints = false
        canvasView.backgroundColor = .clear
        canvasView.isOpaque = false
        canvasView.drawingPolicy = .anyInput
        canvasView.delegate = self
        canvasView.isHidden = true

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
}

extension PDFEditorUIView: PKCanvasViewDelegate {
    public func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {}

    public func canvasViewDidEndUsingTool(_ canvasView: PKCanvasView) {
        let strokes = canvasView.drawing.strokes
        guard !strokes.isEmpty else { return }

        var points: [Point] = []
        for stroke in strokes {
            for pathPoint in stroke.path {
                points.append(Point(x: Double(pathPoint.location.x), y: Double(pathPoint.location.y)))
            }
        }

        onFreehandComplete?(points)
        canvasView.drawing = PKDrawing()
    }
}

public final class AnnotationOverlayUIView: UIView {
    public var annotations: [Annotation] = []

    public override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }

        for annotation in annotations {
            switch annotation.payload {
            case .highlight(let pdfRect, let color):
                let uiColor = UIColor(hex: color) ?? UIColor.yellow.withAlphaComponent(0.4)
                context.setFillColor(uiColor.cgColor)
                context.fill(CGRect(x: pdfRect.x, y: pdfRect.y, width: pdfRect.width, height: pdfRect.height))

            case .stamp(let pdfRect, let label, _):
                let rect = CGRect(x: pdfRect.x, y: pdfRect.y, width: pdfRect.width, height: pdfRect.height)
                context.setStrokeColor(UIColor.red.cgColor)
                context.setLineWidth(2)
                context.stroke(rect)

                let attrs: [NSAttributedString.Key: Any] = [
                    .font: UIFont.boldSystemFont(ofSize: 14),
                    .foregroundColor: UIColor.red,
                ]
                label.draw(in: rect, withAttributes: attrs)

            case .freehand(let points, let strokeWidth, let color):
                guard points.count > 1 else { continue }
                context.setStrokeColor((UIColor(hex: color) ?? .black).cgColor)
                context.setLineWidth(CGFloat(strokeWidth))
                context.beginPath()
                context.move(to: CGPoint(x: points[0].x, y: points[0].y))
                for point in points.dropFirst() {
                    context.addLine(to: CGPoint(x: point.x, y: point.y))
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
