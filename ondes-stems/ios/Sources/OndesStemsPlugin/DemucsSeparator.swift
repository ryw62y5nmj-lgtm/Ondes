// Ondes — séparation HTDemucs en 4 pistes, en natif (iOS).
// Transcription fidèle du calcul de demucs-web (licence MIT, © 2024) : même découpage en tranches de 343 980 échantillons,
// même STFT (Hann périodique, 4096 points, pas de 1024, normalisation 1/√N), mêmes tenseurs d'entrée et de sortie.
// Le modèle ONNX est exécuté par ONNX Runtime ; Core ML est demandé quand il est disponible, sinon le processeur.
import Foundation
import OnnxRuntimeBindings

enum DemucsError: LocalizedError {
    case output(String)
    var errorDescription: String? { if case .output(let m) = self { return m }; return nil }
}

final class DemucsSeparator {
    static let sampleRate = 44100
    static let fftSize = 4096, hop = 1024, trainingSamples = 343_980, bins = 2048, frames = 336
    static let overlap: Float = 0.25

    private let env: ORTEnv
    private let session: ORTSession
    private let inputNames: [String]
    private let outputNames: [String]
    let backend: String
    private let fft = FFT(n: DemucsSeparator.fftSize)
    private let window: [Float] = (0..<DemucsSeparator.fftSize).map { 0.5 * (1 - cos(2 * Float.pi * Float($0) / Float(DemucsSeparator.fftSize))) }

    init(modelPath: String) throws {
        env = try ORTEnv(loggingLevel: .warning)
        // 1er essai : Core ML (puce Neural Engine / GPU) ; si la session refuse, repli sur le processeur
        var made: (ORTSession, String)? = nil
        if ORTIsCoreMLExecutionProviderAvailable() {
            if let o = try? ORTSessionOptions() {
                try? o.setGraphOptimizationLevel(.basic)
                if (try? o.appendCoreMLExecutionProvider(with: ORTCoreMLExecutionProviderOptions())) != nil,
                   let s = try? ORTSession(env: env, modelPath: modelPath, sessionOptions: o) {
                    made = (s, "Core ML (puce du téléphone)")
                }
            }
        }
        if made == nil {
            let o = try ORTSessionOptions()
            try o.setGraphOptimizationLevel(.basic)
            try o.setIntraOpNumThreads(Int32(max(1, ProcessInfo.processInfo.activeProcessorCount - 1)))
            made = (try ORTSession(env: env, modelPath: modelPath, sessionOptions: o), "processeur")
        }
        session = made!.0
        backend = made!.1
        inputNames = try session.inputNames()
        outputNames = try session.outputNames()
    }

    /// Sépare un extrait stéréo à 44,1 kHz. Renvoie [nom: (gauche, droite)] pour drums, bass, other, vocals.
    func separate(_ left: [Float], _ right: [Float], progress: (Double) -> Void) throws -> [String: ([Float], [Float])] {
        let n = left.count, ts = Self.trainingSamples
        let stride = Int(Float(ts) * (1 - Self.overlap))
        let segments = max(1, Int(ceil(Double(n - ts) / Double(stride))) + 1)
        var outL = [[Float]](repeating: [Float](repeating: 0, count: n), count: 4)
        var outR = outL
        var weights = [Float](repeating: 0, count: n)
        var done = 0
        var start = 0
        while start < n {
            let end = min(start + ts, n), segLen = end - start
            var segL = [Float](repeating: 0, count: ts), segR = [Float](repeating: 0, count: ts)
            for i in 0..<segLen { segL[i] = left[start + i]; segR[i] = right[start + i] }
            let tracks = try runSegment(segL, segR)
            for i in 0..<segLen {
                let fadeIn = min(Float(i) / (Float(stride) * 0.5), 1), fadeOut = min(Float(segLen - i) / (Float(stride) * 0.5), 1)
                let w = min(fadeIn, fadeOut)
                for t in 0..<4 { outL[t][start + i] += tracks[t].0[i] * w; outR[t][start + i] += tracks[t].1[i] * w }
                weights[start + i] += w
            }
            done += 1
            progress(min(1, Double(done) / Double(segments)))
            start += stride
        }
        for i in 0..<n where weights[i] > 0 { for t in 0..<4 { outL[t][i] /= weights[i]; outR[t][i] /= weights[i] } }
        let names = ["drums", "bass", "other", "vocals"]
        var res: [String: ([Float], [Float])] = [:]
        for t in 0..<4 { res[names[t]] = (outL[t], outR[t]) }
        return res
    }

    // MARK: - une tranche

    private func runSegment(_ segL: [Float], _ segR: [Float]) throws -> [([Float], [Float])] {
        let ts = Self.trainingSamples, B = Self.bins, F = Self.frames
        // entrée fréquentielle : STFT des deux canaux, après les mêmes rembourrages que demucs-web
        let le = Int(ceil(Double(ts) / Double(Self.hop)))
        let pad = (Self.hop / 2) * 3, padRight = pad + le * Self.hop - ts, center = Self.fftSize / 2
        func spec(_ x: [Float]) -> (re: [Float], im: [Float], nb: Int) {
            let s = reflectPad(reflectPad(x, pad, padRight), center, center)
            return stft(s)
        }
        let sl = spec(segL), sr = spec(segR)
        var mag = [Float](repeating: 0, count: 4 * B * F)
        for f in 0..<F {
            let src = f + 2
            for b in 0..<B {
                let k = src * sl.nb + b, o = b * F + f
                mag[0 * B * F + o] = sl.re[k]; mag[1 * B * F + o] = sl.im[k]
                mag[2 * B * F + o] = sr.re[k]; mag[3 * B * F + o] = sr.im[k]
            }
        }
        let wave = segL + segR
        let waveT = try ORTValue(tensorData: NSMutableData(bytes: wave, length: wave.count * 4), elementType: .float,
                                 shape: [1, 2, NSNumber(value: ts)])
        let magT = try ORTValue(tensorData: NSMutableData(bytes: mag, length: mag.count * 4), elementType: .float,
                                shape: [1, 4, NSNumber(value: B), NSNumber(value: F)])
        var feeds: [String: ORTValue] = [inputNames[0]: waveT]
        if inputNames.count > 1 { feeds[inputNames[1]] = magT }
        let outs = try session.run(withInputs: feeds, outputNames: Set(outputNames), runOptions: nil)

        var timeData: [Float]? = nil, timeShape: [Int] = [], freqData: [Float]? = nil
        for (_, v) in outs {
            let shape = try v.tensorTypeAndShapeInfo().shape.map { $0.intValue }
            let d = try v.tensorData() as Data
            let arr: [Float] = d.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
            if shape.count == 4 && shape[2] == 2 { timeData = arr; timeShape = shape }
            else if shape.count == 5 && shape[2] == 4 { freqData = arr }
        }
        guard let td = timeData else { throw DemucsError.output("sortie temporelle du modèle introuvable") }
        let nT = timeShape[1], nC = timeShape[2], S = timeShape[3]
        var tracks: [([Float], [Float])] = []
        for t in 0..<nT {
            var l = [Float](repeating: 0, count: S), r = [Float](repeating: 0, count: S)
            for i in 0..<S { l[i] = td[t * nC * S + i]; r[i] = td[t * nC * S + S + i] }
            if let fd = freqData {
                let (fl, fr) = ispecTrack(fd, track: t, length: ts)
                for i in 0..<min(S, ts) { l[i] += fl[i]; r[i] += fr[i] }
            }
            tracks.append((l, r))
        }
        return tracks
    }

    /// Sortie fréquentielle d'une piste → signal temporel (équivalent de standaloneMask + standaloneIspec).
    private func ispecTrack(_ fd: [Float], track t: Int, length: Int) -> ([Float], [Float]) {
        let B = Self.bins, F = Self.frames, pb = B + 1, pf = F + 4
        func channel(_ cr: Int, _ ci: Int) -> [Float] {
            var re = [Float](repeating: 0, count: pf * pb), im = re
            let base = t * 4 * B * F
            for f in 0..<F { for b in 0..<B {
                let src = b * F + f, dst = (f + 2) * pb + b
                re[dst] = fd[base + cr * B * F + src]; im[dst] = fd[base + ci * B * F + src]
            } }
            let out = istft(re, im, frames: pf, nb: pb, length: (pf - 1) * Self.hop + Self.fftSize)
            let off = Self.fftSize / 2 + (Self.hop / 2) * 3
            return Array(out[off..<min(out.count, off + length)])
        }
        return (channel(0, 1), channel(2, 3))
    }

    // MARK: - STFT

    private func stft(_ s: [Float]) -> (re: [Float], im: [Float], nb: Int) {
        let N = Self.fftSize, H = Self.hop, nf = (s.count - N) / H + 1, nb = N / 2 + 1, scale = 1 / sqrt(Float(N))
        var re = [Float](repeating: 0, count: nf * nb), im = re
        var fr = [Float](repeating: 0, count: N), fi = fr
        for f in 0..<nf {
            let st = f * H
            for i in 0..<N { fr[i] = s[st + i] * window[i]; fi[i] = 0 }
            fft.forward(&fr, &fi)
            for k in 0..<nb { re[f * nb + k] = fr[k] * scale; im[f * nb + k] = fi[k] * scale }
        }
        return (re, im, nb)
    }

    private func istft(_ re: [Float], _ im: [Float], frames nf: Int, nb: Int, length: Int) -> [Float] {
        let N = Self.fftSize, H = Self.hop, scale = sqrt(Float(N))
        var out = [Float](repeating: 0, count: length), wsum = out
        var fr = [Float](repeating: 0, count: N), fi = fr
        for f in 0..<nf {
            for i in 0..<N { fr[i] = 0; fi[i] = 0 }
            for k in 0..<nb { fr[k] = re[f * nb + k]; fi[k] = im[f * nb + k] }
            if nb > 2 { for k in 1..<(nb - 1) { fr[N - k] = fr[k]; fi[N - k] = -fi[k] } }
            fft.inverse(&fr, &fi)
            let st = f * H
            for i in 0..<N where st + i < length {
                out[st + i] += fr[i] * window[i] * scale
                wsum[st + i] += window[i] * window[i]
            }
        }
        for i in 0..<length where wsum[i] > 1e-8 { out[i] /= wsum[i] }
        return out
    }

    private func reflectPad(_ x: [Float], _ l: Int, _ r: Int) -> [Float] {
        let n = x.count
        var o = [Float](repeating: 0, count: l + n + r)
        for i in 0..<l { o[i] = x[min(l - i, n - 1)] }
        for i in 0..<n { o[l + i] = x[i] }
        for i in 0..<r { o[l + n + i] = x[max(0, n - 2 - i)] }
        return o
    }
}

/// FFT radix 2 en place (mêmes conventions que demucs-web : directe sans normalisation, inverse divisée par N).
final class FFT {
    let n: Int
    private let cosT: [Float], sinT: [Float], rev: [Int]
    init(n: Int) {
        self.n = n
        cosT = (0..<n / 2).map { cos(2 * Float.pi * Float($0) / Float(n)) }
        sinT = (0..<n / 2).map { sin(2 * Float.pi * Float($0) / Float(n)) }
        let bits = Int(log2(Double(n)))
        rev = (0..<n).map { (i: Int) -> Int in var r = 0, v = i; for _ in 0..<bits { r = (r << 1) | (v & 1); v >>= 1 }; return r }
    }
    func forward(_ re: inout [Float], _ im: inout [Float]) { run(&re, &im, sign: -1) }
    func inverse(_ re: inout [Float], _ im: inout [Float]) {
        run(&re, &im, sign: 1)
        let s = 1 / Float(n)
        for i in 0..<n { re[i] *= s; im[i] *= s }
    }
    private func run(_ re: inout [Float], _ im: inout [Float], sign: Float) {
        for i in 0..<n { let j = rev[i]; if j > i { re.swapAt(i, j); im.swapAt(i, j) } }
        var size = 2
        while size <= n {
            let half = size / 2, step = n / size
            var i = 0
            while i < n {
                for j in 0..<half {
                    let k = j * step, tr = cosT[k], ti = sign * sinT[k]
                    let a = i + j, b = a + half
                    let orr = re[b] * tr - im[b] * ti, oi = re[b] * ti + im[b] * tr
                    re[b] = re[a] - orr; im[b] = im[a] - oi
                    re[a] += orr; im[a] += oi
                }
                i += size
            }
            size *= 2
        }
    }
}
