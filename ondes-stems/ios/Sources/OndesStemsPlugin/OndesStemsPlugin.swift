// Ondes — module Capacitor « OndesStems » (iOS).
// prepare() : télécharge le modèle une fois (stocké dans l'app, exclu de la sauvegarde iCloud) et ouvre la session ONNX.
// separate({pcm}) : pcm = son stéréo 44,1 kHz en entiers 16 bits entrelacés, encodé en base64 ; renvoie les 4 pistes au même format.
// Événement « progress » : {phase: 'download' | 'separate', value: 0…1}.
import Foundation
import Capacitor

@objc(OndesStemsPlugin)
public class OndesStemsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OndesStemsPlugin"
    public let jsName = "OndesStems"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "prepare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "separate", returnType: CAPPluginReturnPromise)
    ]
    static let modelURL = URL(string: "https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx")!
    private let queue = DispatchQueue(label: "ondes.stems", qos: .userInitiated)
    private var separator: DemucsSeparator?

    @objc func prepare(_ call: CAPPluginCall) {
        queue.async {
            let t0 = Date()
            do {
                let s = try self.ensure()
                call.resolve(["backend": s.backend, "loadMs": Int(Date().timeIntervalSince(t0) * 1000)])
            } catch { call.reject("Modèle IA indisponible : \(error.localizedDescription)") }
        }
    }

    @objc func separate(_ call: CAPPluginCall) {
        guard let b64 = call.getString("pcm"), let data = Data(base64Encoded: b64) else { call.reject("Son manquant"); return }
        queue.async {
            do {
                let s = try self.ensure()
                let t0 = Date(), n = data.count / 4
                var l = [Float](repeating: 0, count: n), r = [Float](repeating: 0, count: n)
                data.withUnsafeBytes { raw in
                    let p = raw.bindMemory(to: Int16.self)
                    for i in 0..<n { l[i] = Float(Int16(littleEndian: p[2 * i])) / 32768; r[i] = Float(Int16(littleEndian: p[2 * i + 1])) / 32768 }
                }
                let out = try s.separate(l, r) { v in self.notifyListeners("progress", data: ["phase": "separate", "value": v]) }
                var res: [String: Any] = ["ms": Int(Date().timeIntervalSince(t0) * 1000), "backend": s.backend]
                for (name, st) in out { res[name] = Self.encode(st.0, st.1) }
                call.resolve(res)
            } catch { call.reject("Séparation impossible : \(error.localizedDescription)") }
        }
    }

    private static func encode(_ l: [Float], _ r: [Float]) -> String {
        var d = Data(count: l.count * 4)
        d.withUnsafeMutableBytes { raw in
            let p = raw.bindMemory(to: Int16.self)
            for i in 0..<l.count {
                p[2 * i] = Int16(max(-32768, min(32767, (l[i] * 32768).rounded()))).littleEndian
                p[2 * i + 1] = Int16(max(-32768, min(32767, (r[i] * 32768).rounded()))).littleEndian
            }
        }
        return d.base64EncodedString()
    }

    private func ensure() throws -> DemucsSeparator {
        if let s = separator { return s }
        let file = try modelFile()
        let s = try DemucsSeparator(modelPath: file.path)
        separator = s
        return s
    }

    private func modelFile() throws -> URL {
        let fm = FileManager.default
        var dir = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("ondes", isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues(); values.isExcludedFromBackup = true; try? dir.setResourceValues(values)
        let file = dir.appendingPathComponent("htdemucs_embedded.onnx")
        if fm.fileExists(atPath: file.path) { return file }
        let tmp = try Downloader(plugin: self).fetch(Self.modelURL)
        try? fm.removeItem(at: file)
        try fm.moveItem(at: tmp, to: file)
        return file
    }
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
    func urlSession(_ s: URLSession, downloadTask: URLSessionDownloadTask, didWriteData: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard totalBytesExpectedToWrite > 0, Date().timeIntervalSince(lastReport) > 0.4 else { return }
        lastReport = Date()
        plugin?.notifyListeners("progress", data: ["phase": "download", "value": Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)])
    }
    func urlSession(_ s: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        // le fichier temporaire disparaît à la fin de cette fonction : on le déplace tout de suite
        let keep = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".onnx")
        do {
            if let http = downloadTask.response as? HTTPURLResponse, http.statusCode != 200 { throw URLError(.badServerResponse) }
            try FileManager.default.moveItem(at: location, to: keep); result = .success(keep)
        } catch { result = .failure(error) }
    }
    func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let e = error { result = .failure(e) }
        done.signal()
    }
}
