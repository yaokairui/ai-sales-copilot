import AppKit
import SwiftUI
import UniformTypeIdentifiers

@MainActor
final class ShareViewController: NSViewController {
    private let model = DeliveryModel()

    override func loadView() {
        view = NSHostingView(rootView: DeliveryScreen(model: model, inExtension: true, close: { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil)
        }))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        let providers = items.flatMap { $0.attachments ?? [] }
        Task {
            model.busy = true
            defer { model.busy = false }
            for provider in providers {
                do {
                    let type = [UTType.zip.identifier, UTType.fileURL.identifier, UTType.data.identifier]
                        .first(where: { provider.hasItemConformingToTypeIdentifier($0) })
                    guard let type else { throw DeliveryError("分享内容里没有可读取的聊天文件。") }
                    let file = try await Self.readFile(provider, type: type)
                    try model.add(file.data, filename: file.name)
                } catch { model.report(error) }
            }
        }
    }

    private static func readFile(_ provider: NSItemProvider, type: String) async throws -> (data: Data, name: String) {
        // Read while the system-provided representation is still valid.
        let suggestedName = provider.suggestedName
        if type == UTType.fileURL.identifier {
            return try await withCheckedThrowingContinuation { continuation in
                provider.loadItem(forTypeIdentifier: type, options: nil) { item, error in
                    if let error { continuation.resume(throwing: error); return }
                    let url = (item as? URL) ?? (item as? Data).flatMap { URL(dataRepresentation: $0, relativeTo: nil) }
                    guard let url else { continuation.resume(throwing: DeliveryError("分享没有提供可读取的文件。")); return }
                    continuation.resume(with: Result { try copy(url, suggestedName: suggestedName) })
                }
            }
        }
        return try await withCheckedThrowingContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
                if let error { continuation.resume(throwing: error); return }
                guard let url else { continuation.resume(throwing: DeliveryError("分享没有提供可读取的文件。")); return }
                continuation.resume(with: Result { try copy(url, suggestedName: suggestedName) })
            }
        }
    }

    private nonisolated static func copy(_ url: URL, suggestedName: String?) throws -> (data: Data, name: String) {
        guard url.isFileURL else { throw DeliveryError("请选择本机聊天文件。") }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let size = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard size.isRegularFile == true, let count = size.fileSize, count > 0, count <= DeliveryQueue.maxBytes else {
            throw DeliveryError("分享文件为空、不可读取或超过 32 MB。")
        }
        let bytes = try Data(contentsOf: url)
        let supported: (String) -> Bool = { DeliveryQueue.supportedExtensions.contains(($0 as NSString).pathExtension.lowercased()) }
        let name: String
        if let suggestedName, supported(suggestedName) {
            name = suggestedName
        } else if supported(url.lastPathComponent) {
            name = url.lastPathComponent
        } else if bytes.starts(with: [0x50, 0x4b, 0x03, 0x04]) {
            name = "微信聊天.zip"
        } else {
            throw DeliveryError("未能识别分享文件类型，请在微信中选择聊天记录。")
        }
        return (bytes, name)
    }
}
