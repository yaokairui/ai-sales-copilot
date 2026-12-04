import SwiftUI

@main
struct ReceiverApp: App {
    @StateObject private var model = DeliveryModel()

    var body: some Scene {
        WindowGroup("销售助手") {
            DeliveryScreen(model: model, inExtension: false, close: {})
        }
        .windowResizability(.contentSize)
    }
}
