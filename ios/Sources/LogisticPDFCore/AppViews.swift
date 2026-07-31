import SwiftUI

@MainActor
public final class DocumentEditorViewModel: ObservableObject {
    @Published public var document: DocumentDetail?
    @Published public var annotations: [Annotation] = []
    @Published public var formFields: [FormFieldValue] = []
    @Published public var currentPage = 1
    @Published public var totalPages = 1
    @Published public var syncState: SyncConnectionState = .disconnected
    @Published public var selectedTool: EditorTool = .select
    @Published public var selectedStamp = stampLabels[0]
    @Published public var errorMessage: String?

    private let apiClient: APIClient
    private let userId: String
    private var sync: YjsWebSocketSync?
    private let offlineQueue = OfflineUpdateQueue()

    public enum EditorTool: String, CaseIterable {
        case select
        case highlight
        case stamp
        case freehand
        case signature
    }

    public init(apiClient: APIClient, userId: String) {
        self.apiClient = apiClient
        self.userId = userId
    }

    public var canAnnotate: Bool {
        guard let role = document?.role else { return false }
        return permissions(for: role).canAnnotate
    }

    public func loadDocument(id: String) async {
        do {
            document = try await apiClient.getDocument(id: id)
            let wsInfo = try await apiClient.getWsToken(documentId: id)

            let syncClient = YjsWebSocketSync(
                documentId: id,
                token: wsInfo.token,
                wsBaseUrl: wsInfo.wsUrl
            )
            sync = syncClient
            await syncClient.connect()
            syncState = .connected
        } catch {
            errorMessage = error.localizedDescription
            syncState = .disconnected
        }
    }

    public func addStamp(at rect: PdfRect) {
        guard canAnnotate else { return }

        let annotation = Annotation(
            id: UUID().uuidString,
            type: .stamp,
            page: currentPage,
            authorId: userId,
            createdAt: ISO8601DateFormatter().string(from: Date()),
            payload: .stamp(rect: rect, label: selectedStamp, color: "#dc2626")
        )
        annotations.append(annotation)
    }

    public func addFreehand(points: [Point]) {
        guard canAnnotate, points.count > 1 else { return }

        let annotation = Annotation(
            id: UUID().uuidString,
            type: .freehand,
            page: currentPage,
            authorId: userId,
            createdAt: ISO8601DateFormatter().string(from: Date()),
            payload: .freehand(points: points, strokeWidth: 2, color: "#000000")
        )
        annotations.append(annotation)
    }

    public func addHighlight(at rect: PdfRect) {
        guard canAnnotate else { return }

        let annotation = Annotation(
            id: UUID().uuidString,
            type: .highlight,
            page: currentPage,
            authorId: userId,
            createdAt: ISO8601DateFormatter().string(from: Date()),
            payload: .highlight(rect: rect, color: "#ffff0080")
        )
        annotations.append(annotation)
    }

    public func disconnect() {
        sync?.disconnect()
    }
}

public struct DocumentEditorScreen: View {
    @StateObject private var viewModel: DocumentEditorViewModel
    public let pdfURL: URL?

    public init(viewModel: DocumentEditorViewModel, pdfURL: URL?) {
        _viewModel = StateObject(wrappedValue: viewModel)
        self.pdfURL = pdfURL
    }

    public var body: some View {
        VStack(spacing: 0) {
            editorToolbar

            if let url = pdfURL {
                PDFEditorView(
                    pdfURL: url,
                    currentPage: $viewModel.currentPage,
                    annotations: viewModel.annotations,
                    onFreehandComplete: { points in
                        viewModel.addFreehand(points: points)
                    },
                    canAnnotate: viewModel.canAnnotate
                )
            } else {
                ContentUnavailableView(
                    "No PDF Loaded",
                    systemImage: "doc.text",
                    description: Text("Upload a PDF from the web client to begin.")
                )
            }
        }
        .navigationTitle(viewModel.document?.title ?? "Editor")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var editorToolbar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 12) {
                ForEach(DocumentEditorViewModel.EditorTool.allCases, id: \.self) { tool in
                    Button {
                        viewModel.selectedTool = tool
                    } label: {
                        Text(tool.rawValue.capitalized)
                            .font(.subheadline.weight(.medium))
                            .padding(.horizontal, 16)
                            .padding(.vertical, 10)
                            .background(viewModel.selectedTool == tool ? Color.blue : Color.gray.opacity(0.15))
                            .foregroundStyle(viewModel.selectedTool == tool ? .white : .primary)
                            .clipShape(Capsule())
                    }
                    .disabled(!viewModel.canAnnotate && tool != .select)
                }

                if viewModel.selectedTool == .stamp {
                    Picker("Stamp", selection: $viewModel.selectedStamp) {
                        ForEach(stampLabels, id: \.self) { label in
                            Text(label).tag(label)
                        }
                    }
                    .pickerStyle(.menu)
                }

                Spacer()

                HStack(spacing: 4) {
                    Circle()
                        .fill(syncColor)
                        .frame(width: 8, height: 8)
                    Text(viewModel.syncState == .connected ? "Synced" : "Offline")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal)
            .padding(.vertical, 8)
        }
        .background(.bar)
    }

    private var syncColor: Color {
        switch viewModel.syncState {
        case .connected: return .green
        case .connecting: return .yellow
        case .disconnected: return .red
        }
    }
}

public struct DocumentListScreen: View {
    @StateObject private var viewModel: DocumentListViewModel

    public init(viewModel: DocumentListViewModel) {
        _viewModel = StateObject(wrappedValue: viewModel)
    }

    public var body: some View {
        NavigationStack {
            Group {
                if viewModel.isLoading {
                    ProgressView("Loading documents...")
                } else if viewModel.documents.isEmpty {
                    ContentUnavailableView(
                        "No Documents",
                        systemImage: "doc.on.doc",
                        description: Text("Create a document from the web client.")
                    )
                } else {
                    List(viewModel.documents) { doc in
                        NavigationLink {
                            DocumentEditorScreen(
                                viewModel: DocumentEditorViewModel(
                                    apiClient: viewModel.apiClient,
                                    userId: viewModel.userId
                                ),
                                pdfURL: nil
                            )
                            .task {
                                await viewModel.loadDocumentEditor(doc.documentId)
                            }
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(doc.title)
                                    .font(.headline)
                                Text(doc.status.rawValue.capitalized)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }
            }
            .navigationTitle("Documents")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Text(viewModel.role.rawValue.capitalized)
                        .font(.caption)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(.gray.opacity(0.15))
                        .clipShape(Capsule())
                }
            }
            .task {
                await viewModel.loadDocuments()
            }
            .refreshable {
                await viewModel.loadDocuments()
            }
        }
    }
}

@MainActor
public final class DocumentListViewModel: ObservableObject {
    @Published public var documents: [DocumentSummary] = []
    @Published public var isLoading = false
    @Published public var role: UserRole = .terminal

    public let apiClient: APIClient
    public let userId: String

    public init(apiClient: APIClient, userId: String, role: UserRole) {
        self.apiClient = apiClient
        self.userId = userId
        self.role = role
    }

    public func loadDocuments() async {
        isLoading = true
        defer { isLoading = false }

        do {
            documents = try await apiClient.listDocuments()
        } catch {
            documents = []
        }
    }

    public func loadDocumentEditor(_ documentId: String) async {
        _ = documentId
    }
}

public struct LoginScreen: View {
    public let onLogin: (UserRole) -> Void

    public init(onLogin: @escaping (UserRole) -> Void) {
        self.onLogin = onLogin
    }

    public var body: some View {
        VStack(spacing: 24) {
            Image(systemName: "doc.text.fill")
                .font(.system(size: 64))
                .foregroundStyle(.blue)

            Text("Logistic PDF Editor")
                .font(.largeTitle.bold())

            Text("Real-time collaborative PDF editing for terminal operations")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal)

            VStack(spacing: 12) {
                Button("Login as Terminal") {
                    onLogin(.terminal)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)

                Button("Login as Dispatcher") {
                    onLogin(.dispatcher)
                }
                .buttonStyle(.bordered)
                .controlSize(.large)
            }
        }
        .padding()
    }
}

public struct LogisticPDFEditorApp: App {
    @StateObject private var appState = AppState()

    public init() {}

    public var body: some Scene {
        WindowGroup {
            Group {
                if appState.isAuthenticated, let apiClient = appState.apiClient {
                    DocumentListScreen(
                        viewModel: DocumentListViewModel(
                            apiClient: apiClient,
                            userId: appState.userId,
                            role: appState.role
                        )
                    )
                } else {
                    LoginScreen { role in
                        Task { await appState.login(role: role) }
                    }
                }
            }
        }
    }
}

@MainActor
public final class AppState: ObservableObject {
    @Published public var isAuthenticated = false
    @Published public var apiClient: APIClient?
    @Published public var userId = ""
    @Published public var role: UserRole = .terminal

    private let apiBaseURL = URL(string: "http://localhost:3001/api")!

    public func login(role: UserRole) async {
        let userId = role == .dispatcher ? "dispatcher-1" : "terminal-1"

        do {
            let token = try await fetchDevToken(baseURL: apiBaseURL, userId: userId, role: role)
            self.userId = userId
            self.role = role
            self.apiClient = APIClient(baseURL: apiBaseURL, token: token)
            self.isAuthenticated = true
        } catch {
            self.isAuthenticated = false
        }
    }
}
