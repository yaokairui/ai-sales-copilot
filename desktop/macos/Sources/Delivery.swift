import Foundation

enum ChatSource: String, CaseIterable, Identifiable {
    case wechat, wecom

    var id: Self { self }
    var label: String { self == .wechat ? "个人微信" : "企业微信" }
}

struct SharedChat: Identifiable {
    let id = UUID()
    let filename: String
    let file: URL
}

struct DeliveryReceipt: Decodable {
    struct Chat: Decodable {
        let id: UUID
        let status: String
        let skippedCount: Int
    }
    let chat: Chat
    let duplicate: Bool
}

struct DeliveryError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

struct DeliveryQueue {
    static let maxBytes = 32 * 1024 * 1024
    static let supportedExtensions = ["zip", "txt", "md", "csv"]
    let root: URL

    static func local() throws -> Self {
        let manager = FileManager.default
        let group = Bundle.main.object(forInfoDictionaryKey: "CopilotAppGroup") as? String
        let storage: URL
        if let group, !group.isEmpty {
            guard let shared = manager.containerURL(forSecurityApplicationGroupIdentifier: group) else {
                throw DeliveryError("无法访问销售助手的共享收件目录，请检查安装签名。")
            }
            storage = shared
        } else {
            storage = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        }
        return Self(root: storage.appendingPathComponent("SalesCopilotPending", isDirectory: true))
    }

    private func directory() throws -> URL {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        return root
    }

    func pending() throws -> [SharedChat] {
        let items = try FileManager.default.contentsOfDirectory(at: directory(), includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles])
        return try items.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }).compactMap { folder in
            guard UUID(uuidString: folder.lastPathComponent) != nil,
                  try folder.resourceValues(forKeys: [.isDirectoryKey]).isDirectory == true else { return nil }
            let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isRegularFileKey], options: [.skipsHiddenFiles])
            guard let file = files.first, files.count == 1, try file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
                throw DeliveryError("存在无法读取的待投递文件，请检查接收目录。")
            }
            return SharedChat(filename: file.lastPathComponent, file: file)
        }
    }

    func store(_ bytes: Data, filename: String) throws -> SharedChat {
        let basename = (filename as NSString).lastPathComponent
        let ext = (basename as NSString).pathExtension.lowercased()
        guard Self.supportedExtensions.contains(ext) else { throw DeliveryError("请选择微信分享 ZIP、TXT、Markdown 或 CSV。") }
        let normalized = "聊天." + ext
        let limit = ext == "zip" ? Self.maxBytes : 512 * 1024
        guard !bytes.isEmpty, bytes.count <= limit else { throw DeliveryError("文件为空或超出大小限制，请缩短聊天范围后分享。") }
        let directory = try directory()
        let id = UUID().uuidString
        let staging = directory.appendingPathComponent("." + id, isDirectory: true)
        let ready = directory.appendingPathComponent(id, isDirectory: true)
        let manager = FileManager.default
        try manager.createDirectory(at: staging, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        do {
            let cleanName = basename.contains(where: { $0.isNewline || $0 == "\"" || $0 == "\\" }) || basename.count > 120 ? normalized : basename
            let file = staging.appendingPathComponent(cleanName)
            try bytes.write(to: file, options: .atomic)
            try manager.moveItem(at: staging, to: ready)
            return SharedChat(filename: cleanName, file: ready.appendingPathComponent(cleanName))
        } catch {
            do {
                try manager.removeItem(at: staging)
            } catch {
                throw DeliveryError("保存分享失败，临时目录也未能清理，请重新打开接收组件。")
            }
            throw error
        }
    }

    func store(file: URL) throws -> SharedChat {
        let scoped = file.startAccessingSecurityScopedResource()
        defer { if scoped { file.stopAccessingSecurityScopedResource() } }
        let size = try file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        guard size.isRegularFile == true, let count = size.fileSize, count > 0, count <= Self.maxBytes else {
            throw DeliveryError("无法读取聊天文件，或文件超过 32 MB。")
        }
        return try store(Data(contentsOf: file), filename: file.lastPathComponent)
    }

    func remove(_ item: SharedChat) throws {
        try FileManager.default.removeItem(at: item.file.deletingLastPathComponent())
    }

    func source(for item: SharedChat, selecting selected: ChatSource) throws -> ChatSource {
        let marker = item.file.deletingLastPathComponent().appendingPathComponent(".source")
        if !FileManager.default.fileExists(atPath: marker.path) {
            do {
                try Data(selected.rawValue.utf8).write(to: marker, options: .withoutOverwriting)
            } catch CocoaError.fileWriteFileExists {
                // Another window submitted the same pending item first.
            }
        }
        let value = try String(contentsOf: marker, encoding: .utf8)
        guard let source = ChatSource(rawValue: value) else { throw DeliveryError("无法核对这份聊天的来源。") }
        return source
    }
}

private final class LocalOnlyConnection: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum InboxDelivery {
    struct Reply: Decodable {
        struct Failure: Decodable { let message: String }
        let data: DeliveryReceipt?
        let error: Failure?
    }

    static func send(_ item: SharedChat, source: ChatSource, port: String) async throws -> DeliveryReceipt {
        guard let portNumber = UInt16(port), portNumber != 0,
              let url = URL(string: "http://127.0.0.1:\(portNumber)/api/inbox") else {
            throw DeliveryError("请输入正确的本机端口。")
        }
        let boundary = UUID().uuidString
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 25
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        var body = Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"source\"\r\n\r\n\(source.rawValue)\r\n".utf8)
        body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(item.filename)\"\r\nContent-Type: application/octet-stream\r\n\r\n".utf8))
        let file = try Data(contentsOf: item.file)
        guard file.count <= DeliveryQueue.maxBytes else { throw DeliveryError("文件超过 32 MB。") }
        body.append(file)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        let configuration = URLSessionConfiguration.ephemeral
        configuration.connectionProxyDictionary = [:]
        let session = URLSession(configuration: configuration, delegate: LocalOnlyConnection(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let response: (Data, URLResponse)
        do {
            response = try await session.upload(for: request, from: body)
        } catch {
            throw DeliveryError("无法连接本机销售助手。打开工作台后，可以重试这份文件。")
        }
        let reply = try? JSONDecoder().decode(Reply.self, from: response.0)
        if (response.1 as? HTTPURLResponse)?.statusCode == 201, let receipt = reply?.data { return receipt }
        throw DeliveryError(reply?.error?.message ?? "销售助手未返回入箱回执，请查看本机工作台状态。")
    }
}
