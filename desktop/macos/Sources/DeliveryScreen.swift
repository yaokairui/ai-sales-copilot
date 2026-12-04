import AppKit
import SwiftUI
import UniformTypeIdentifiers

@MainActor
final class DeliveryModel: ObservableObject {
    @Published var items: [SharedChat] = []
    @Published var source: ChatSource?
    @Published var port = "3000"
    @Published var message = ""
    @Published var busy = false
    @Published var failed = false
    private let queue: DeliveryQueue?

    init() {
        do {
            let queue = try DeliveryQueue.local()
            let pending = try queue.pending()
            self.queue = queue
            items = pending
        } catch {
            queue = nil
            report(error)
        }
    }

    func report(_ error: Error) {
        failed = true
        message = error.localizedDescription
    }

    func add(_ files: [URL]) {
        guard let queue else { return }
        for file in files {
            do { items.append(try queue.store(file: file)) }
            catch { report(error) }
        }
    }

    func add(_ bytes: Data, filename: String) throws {
        guard let queue else { throw DeliveryError("无法访问本机待投递目录。") }
        items.append(try queue.store(bytes, filename: filename))
    }

    func remove(_ item: SharedChat) {
        guard let queue else { return }
        do {
            try queue.remove(item)
            items.removeAll { $0.id == item.id }
        } catch { report(error) }
    }

    func deliver() async {
        guard let source, let queue, !busy, !items.isEmpty else { return }
        busy = true
        defer { busy = false }
        var delivered = 0
        var repeated = 0
        var skipped = 0
        var failures: [String] = []
        for item in items {
            do {
                let savedSource = try queue.source(for: item, selecting: source)
                let receipt = try await InboxDelivery.send(item, source: savedSource, port: port)
                try queue.remove(item)
                items.removeAll { $0.id == item.id }
                if receipt.duplicate {
                    repeated += 1
                } else {
                    delivered += 1
                    skipped += receipt.chat.skippedCount
                }
            } catch {
                failures.append("\(item.filename)  \(error.localizedDescription)")
            }
        }
        failed = !failures.isEmpty
        let summary = "新入箱 \(delivered) 份" + (repeated > 0 ? "，已有 \(repeated) 份" : "")
            + (skipped > 0 ? "，跳过 \(skipped) 条附件或系统消息" : "")
        message = ([summary] + failures).joined(separator: "\n")
    }
}

struct DeliveryScreen: View {
    @ObservedObject var model: DeliveryModel
    let inExtension: Bool
    let close: () -> Void
    @State private var importing = false
    @State private var removal: SharedChat?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("发送到聊天收件箱").font(.title2.weight(.semibold))
            HStack {
                Picker("来源", selection: $model.source) {
                    Text("选择微信类型").tag(nil as ChatSource?)
                    ForEach(ChatSource.allCases) { Text($0.label).tag(Optional($0)) }
                }
                Spacer()
                TextField("端口", text: $model.port, prompt: Text("3000")).frame(width: 70)
                    .accessibilityLabel("本机端口")
            }
            if !model.items.isEmpty {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(model.items) { item in
                            HStack {
                                Image(systemName: "doc")
                                Text(item.filename).lineLimit(1)
                                Spacer()
                                Button("移除", role: .destructive) { removal = item }.buttonStyle(.borderless)
                            }.padding(.vertical, 5)
                        }
                    }.padding(.horizontal, 10)
                }
                .frame(maxHeight: 125)
            }
            if !model.message.isEmpty {
                Text(model.message).font(.callout)
                    .foregroundStyle(model.failed ? Color.red : Color.secondary)
                    .textSelection(.enabled)
            }
            HStack {
                if inExtension { Button("关闭", action: close) }
                else { Button("选取文件") { importing = true } }
                Spacer()
                if !inExtension {
                    Button("打开收件箱") {
                        if let port = UInt16(model.port), port != 0, let url = URL(string: "http://127.0.0.1:\(port)/inbox"),
                           NSWorkspace.shared.open(url) { return }
                        model.report(DeliveryError("无法打开本机收件箱，请检查端口。"))
                    }
                }
                Button("加入收件箱") { Task { await model.deliver() } }
                    .keyboardShortcut(.defaultAction)
                    .disabled(model.source == nil || model.items.isEmpty)
            }
        }
        .disabled(model.busy)
        .padding(20)
        .frame(width: 430)
        .fileImporter(isPresented: $importing, allowedContentTypes: [.zip, .plainText, .commaSeparatedText, UTType(filenameExtension: "md") ?? .plainText],
                      allowsMultipleSelection: true) { result in
            do { model.add(try result.get()) }
            catch { model.report(error) }
        }
        .alert("移除这份待投递聊天？", isPresented: Binding(get: { removal != nil }, set: { if !$0 { removal = nil } })) {
            Button("移除", role: .destructive) { if let removal { model.remove(removal) }; removal = nil }
            Button("取消", role: .cancel) { removal = nil }
        }
    }
}
