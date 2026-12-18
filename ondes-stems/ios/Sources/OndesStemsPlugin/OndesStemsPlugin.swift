// Ondes — module Capacitor « OndesStems » (iPhone).
// prepare({accel}) : télécharge le modèle une fois (stocké dans l'app, exclu de la sauvegarde iCloud) et l'ouvre.
//   accel = true essaie Core ML (puce du téléphone) ; par défaut, processeur (le plus sûr pour la mémoire).
// separate({pcm}) : pcm = son stéréo 44,1 kHz en entiers 16 bits entrelacés, encodé en base64 ; renvoie les 4 pistes au même format.
// Événement « progress » : {phase: 'download' | 'separate', value: 0…1, thermal}.
// status() : {thermal (0 normal … 3 critique), memMB, lowPower} — l'application suspend la séparation quand le téléphone chauffe.
// Le calcul lui-même est en C (OndesDemucs), vérifié contre le code JavaScript d'origine avec la vraie bibliothèque ONNX Runtime.
import Foundation
import Capacitor
import OndesDemucs

enum OndesStemsError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let m) = self { return m }; return nil }
}

@objc(OndesStemsPlugin)
public class OndesStemsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OndesStemsPlugin"
    public let jsName = "OndesStems"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "prepare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "separate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise)
    ]
    static let modelURL = URL(string: "https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx")!
    // priorité « utilitaire » : le système place le calcul de préférence sur les cœurs économes (moins de chaleur)
    private let queue = DispatchQueue(label: "ondes.stems", qos: .utility)
    /// État thermique de l'iPhone : 0 normal, 1 tiède, 2 chaud, 3 critique (ProcessInfo.ThermalState).
    static func thermal() -> Int { ProcessInfo.processInfo.thermalState.rawValue }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve(["thermal": Self.thermal(), "memMB": ondes_available_memory_mb(), "lowPower": ProcessInfo.processInfo.isLowPowerModeEnabled])
    }
    private var handle: OpaquePointer?
    private var backend = ""

    @objc func prepare(_ call: CAPPluginCall) {
        let accel = call.getBool("accel") ?? false
        queue.async {
            let t0 = Date()
            do {
                try self.ensure(accel: accel)
                call.resolve(["backend": self.backend, "loadMs": Int(Date().timeIntervalSince(t0) * 1000), "memMB": ondes_available_memory_mb(), "thermal": Self.thermal()])
            } catch { call.reject("Modèle IA indisponible : \(error.localizedDescription)") }
        }
    }

    @objc func separate(_ call: CAPPluginCall) {
        guard let b64 = call.getString("pcm"), let data = Data(base64Encoded: b64) else { call.reject("Son manquant"); return }
        queue.async {
            do {
                try self.ensure(accel: false)
                guard let h = self.handle else { throw OndesStemsError.message("modèle non chargé") }
                let t0 = Date(), n = data.count / 4
                var l = [Float](repeating: 0, count: n), r = [Float](repeating: 0, count: n)
                data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
                    for i in 0..<n {
                        let a = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: 4 * i, as: Int16.self))
                        let b = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: 4 * i + 2, as: Int16.self))
                        l[i] = Float(a) / 32768
                        r[i] = Float(b) / 32768
                    }
                }
                var out = [Float](repeating: 0, count: 8 * n)
                var err = [CChar](repeating: 0, count: 512)
                let ctx = Unmanaged.passUnretained(self).toOpaque()
                let progress: ondes_progress_fn = { done, total, ctx in
                    guard let ctx = ctx else { return }
                    let plugin = Unmanaged<OndesStemsPlugin>.fromOpaque(ctx).takeUnretainedValue()
                    let t = max(Int(total), 1), d = Int(done)
                    plugin.notifyListeners("progress", data: ["phase": "separate", "value": Double(d) / Double(t),
                                                              "segment": min(d + 1, t), "segments": t,
                                                              "memMB": ondes_available_memory_mb(), "thermal": OndesStemsPlugin.thermal()])
                }
                let rc = l.withUnsafeBufferPointer { lp in
                    r.withUnsafeBufferPointer { rp in
                        out.withUnsafeMutableBufferPointer { op in
                            err.withUnsafeMutableBufferPointer { ep in
                                ondes_demucs_separate(h, lp.baseAddress, rp.baseAddress, n, op.baseAddress, progress, ctx,
                                                      ep.baseAddress, Int32(ep.count))
                            }
                        }
                    }
                }
                if rc != 0 { throw OndesStemsError.message(String(cString: err)) }
                var res: [String: Any] = ["ms": Int(Date().timeIntervalSince(t0) * 1000), "backend": self.backend, "memMB": ondes_available_memory_mb(), "thermal": Self.thermal()]
                let names = ["drums", "bass", "other", "vocals"]
                out.withUnsafeBufferPointer { op in
                    for t in 0..<4 { res[names[t]] = Self.encode(op, left: 2 * t * n, right: (2 * t + 1) * n, count: n) }
                }
                call.resolve(res)
            } catch { call.reject("Séparation impossible : \(error.localizedDescription)") }
        }
    }

    private static func encode(_ p: UnsafeBufferPointer<Float>, left: Int, right: Int, count n: Int) -> String {
        var d = Data(count: n * 4)
        d.withUnsafeMutableBytes { (raw: UnsafeMutableRawBufferPointer) in
            func q(_ x: Float) -> Int16 { Int16(max(-32768, min(32767, (x * 32768).rounded()))) }
            for i in 0..<n {
                raw.storeBytes(of: q(p[left + i]).littleEndian, toByteOffset: 4 * i, as: Int16.self)
                raw.storeBytes(of: q(p[right + i]).littleEndian, toByteOffset: 4 * i + 2, as: Int16.self)
            }
        }
        return d.base64EncodedString()
    }

    private func ensure(accel: Bool) throws {
        if handle != nil { return }
        let file = try modelFile()
        var err = [CChar](repeating: 0, count: 512)
        let h = err.withUnsafeMutableBufferPointer { ep in
            ondes_demucs_open(file.path, accel ? 1 : 0, ep.baseAddress, Int32(ep.count))
        }
        guard let opened = h else { throw OndesStemsError.message(String(cString: err)) }
        handle = opened
        backend = String(cString: ondes_demucs_backend(opened))
    }

    private func modelFile() throws -> URL {
        let fm = FileManager.default
        var dir = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("ondes", isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        let file = dir.appendingPathComponent("htdemucs_embedded.onnx")
        if fm.fileExists(atPath: file.path) { return file }
        let tmp = try Downloader(plugin: self).fetch(Self.modelURL)
        try? fm.removeItem(at: file)
        try fm.moveItem(at: tmp, to: file)
        return file
    }

    deinit { if let h = handle { ondes_demucs_close(h) } }
}

/// Téléchargement synchrone (appelé hors du fil principal) avec suivi de progression.
private final class Downloader: NSObject, URLSessionDownloadDelegate {
    weak var plugin: CAPPlugin?
    private let done = DispatchSemaphore(value: 0)
    private var result: Result<URL, Error> = .failure(URLError(.unknown))
    private var lastReport = Date.distantPast
    init(plugin: CAPPlugin) { self.plugin = plugin }

    func fetch(_ url: URL) throws -> URL {
        let session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
        session.downloadTask(with: url).resume()
        done.wait()
        session.finishTasksAndInvalidate()
        return try result.get()
    }
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard totalBytesExpectedToWrite > 0, Date().timeIntervalSince(lastReport) > 0.4 else { return }
        lastReport = Date()
        plugin?.notifyListeners("progress", data: ["phase": "download", "value": Double(totalBytesWritten) / Double(totalBytesExpectedToWrite),
                                                   "memMB": ondes_available_memory_mb()])
    }
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        // le fichier temporaire disparaît à la fin de cette fonction : on le déplace tout de suite
        let keep = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".onnx")
        do {
            if let http = downloadTask.response as? HTTPURLResponse, http.statusCode != 200 { throw URLError(.badServerResponse) }
            try FileManager.default.moveItem(at: location, to: keep)
            result = .success(keep)
        } catch { result = .failure(error) }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let e = error { result = .failure(e) }
        done.signal()
    }
}
