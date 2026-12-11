import UIKit
import Capacitor
import WebKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = RideBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

// Keep a native return control available even when the backup page is old or offline.
final class RideBridgeViewController: CAPBridgeViewController {
    private let returnButton = UIButton(type: .system)
    private var urlObservation: NSKeyValueObservation?

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        var configuration = UIButton.Configuration.filled()
        configuration.title = "返回 App 内置"
        configuration.image = UIImage(systemName: "arrow.uturn.backward")
        configuration.imagePadding = 6
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 11, leading: 13, bottom: 11, trailing: 13)
        configuration.baseBackgroundColor = UIColor(white: 0.06, alpha: 0.96)
        configuration.baseForegroundColor = UIColor(red: 0.78, green: 1, blue: 0.43, alpha: 1)
        returnButton.configuration = configuration
        returnButton.tintColor = UIColor(red: 0.78, green: 1, blue: 0.43, alpha: 1)
        returnButton.backgroundColor = UIColor(white: 0.06, alpha: 0.96)
        returnButton.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
        returnButton.layer.cornerRadius = 20
        returnButton.layer.borderWidth = 1
        returnButton.layer.borderColor = UIColor(white: 0.35, alpha: 0.8).cgColor
        returnButton.accessibilityLabel = "返回 App 内置骑行仪表"
        returnButton.translatesAutoresizingMaskIntoConstraints = false
        returnButton.isHidden = true
        returnButton.addTarget(self, action: #selector(returnToLocalDashboard), for: .touchUpInside)
        view.addSubview(returnButton)
        NSLayoutConstraint.activate([
            returnButton.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            returnButton.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -14)
        ])
        urlObservation = webView?.observe(\.url, options: [.initial, .new]) { [weak self] webView, _ in
            let url = webView.url
            let isLocal = url?.scheme == "capacitor" || url?.host == "localhost" || url == nil
            self?.returnButton.isHidden = isLocal
            self?.returnButton.isEnabled = true
        }
    }

    @objc private func returnToLocalDashboard() {
        guard let localURL = bridge?.config.localURL else { return }
        var target = URLComponents(url: localURL, resolvingAgainstBaseURL: false)
        target?.queryItems = [URLQueryItem(name: "view", value: "ride")]
        guard let destination = target?.url else { return }
        returnButton.isEnabled = false
        // Stop this app's Ninebot BLE session before changing JavaScript contexts.
        let targetString = destination.absoluteString
        let script = """
        (() => {
          const go = () => location.replace('\(targetString)');
          const cap = window.Capacitor;
          if (!cap || !cap.nativePromise) { go(); return; }
          const disconnect = cap.nativePromise('BluetoothLe', 'getConnectedDevices', {
            services: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e', '6e400001-0000-0000-006e-696e65626f74']
          }).then(result => Promise.all((result.devices || []).map(device =>
            cap.nativePromise('BluetoothLe', 'disconnect', { deviceId: device.deviceId })
          )));
          const stop = Promise.all([disconnect, cap.nativePromise('KeepAwake', 'allowSleep', {})]);
          Promise.race([stop, new Promise(resolve => setTimeout(resolve, 1500))]).catch(() => {}).then(go);
        })();
        """
        webView?.evaluateJavaScript(script) { [weak self] _, error in
            if error != nil { self?.webView?.load(URLRequest(url: destination)) }
        }
    }
}
