package io.github.ryw62y5nmj.ondes.stems;

import ai.onnxruntime.NodeInfo;
import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OnnxValue;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;
import ai.onnxruntime.TensorInfo;
import java.nio.FloatBuffer;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Ondes — séparation HTDemucs en 4 pistes, en natif (Android).
 * Transcription fidèle du calcul de demucs-web (licence MIT, © 2024) : tranches de 343 980 échantillons, STFT Hann périodique
 * 4096 points / pas 1024 / normalisation 1/√N, mêmes tenseurs. Le modèle ONNX tourne avec ONNX Runtime (XNNPACK si disponible).
 */
final class DemucsSeparator {
    interface Progress { void on(double value); }

    static final int SR = 44100, N = 4096, HOP = 1024, TS = 343_980, BINS = 2048, FRAMES = 336;
    static final float OVERLAP = 0.25f;
    static final String[] NAMES = {"drums", "bass", "other", "vocals"};

    final String backend;
    private final OrtEnvironment env;
    private final OrtSession session;
    private String waveName, magName;
    private final float[] window = new float[N];
    private final Fft fft = new Fft(N);

    DemucsSeparator(String modelPath) throws OrtException {
        for (int i = 0; i < N; i++) window[i] = (float) (0.5 * (1 - Math.cos(2 * Math.PI * i / N)));
        env = OrtEnvironment.getEnvironment();
        OrtSession.SessionOptions so = new OrtSession.SessionOptions();
        so.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.BASIC_OPT);
        // 2 fils au plus et pas d'attente active : moins de chaleur, la séparation tourne en arrière-plan pendant la lecture
        so.setIntraOpNumThreads(Runtime.getRuntime().availableProcessors() > 2 ? 2 : 1);
        so.addConfigEntry("session.intra_op.allow_spinning", "0");
        so.addConfigEntry("session.inter_op.allow_spinning", "0");
        // mémoire rendue après chaque tranche (sinon le pic du 1er passage reste réservé et un 2e bloc s'y ajoute)
        so.setCPUArenaAllocator(false);
        so.setMemoryPatternOptimization(false);
        String used = "processeur, mode économe";
        try { so.addXnnpack(Collections.emptyMap()); used = "processeur optimisé (XNNPACK), mode économe"; } catch (Exception ignored) { }
        session = env.createSession(modelPath, so);
        backend = used;
        Map<String, NodeInfo> in = session.getInputInfo();
        for (Map.Entry<String, NodeInfo> e : in.entrySet()) {
            long[] shape = ((TensorInfo) e.getValue().getInfo()).getShape();
            if (shape.length == 3 && waveName == null) waveName = e.getKey();
            else if (shape.length == 4 && magName == null) magName = e.getKey();
        }
        if (waveName == null) waveName = in.keySet().iterator().next();
    }

    /** Sépare un extrait stéréo à 44,1 kHz : renvoie pour chaque piste {gauche, droite}. */
    Map<String, float[][]> separate(float[] left, float[] right, Progress progress) throws OrtException {
        int n = left.length, stride = (int) (TS * (1 - OVERLAP));
        int segments = Math.max(1, (int) Math.ceil((double) (n - TS) / stride) + 1), done = 0;
        float[][] outL = new float[4][n], outR = new float[4][n];
        float[] weights = new float[n];
        for (int start = 0; start < n; start += stride) {
            int end = Math.min(start + TS, n), segLen = end - start;
            float[] segL = new float[TS], segR = new float[TS];
            System.arraycopy(left, start, segL, 0, segLen);
            System.arraycopy(right, start, segR, 0, segLen);
            float[][][] tracks = runSegment(segL, segR);
            for (int i = 0; i < segLen; i++) {
                float fadeIn = Math.min(i / (stride * 0.5f), 1f), fadeOut = Math.min((segLen - i) / (stride * 0.5f), 1f), w = Math.min(fadeIn, fadeOut);
                for (int t = 0; t < 4; t++) { outL[t][start + i] += tracks[t][0][i] * w; outR[t][start + i] += tracks[t][1][i] * w; }
                weights[start + i] += w;
            }
            done++;
            if (progress != null) progress.on(Math.min(1.0, (double) done / segments));
        }
        for (int i = 0; i < n; i++) if (weights[i] > 0) for (int t = 0; t < 4; t++) { outL[t][i] /= weights[i]; outR[t][i] /= weights[i]; }
        Map<String, float[][]> res = new HashMap<>();
        for (int t = 0; t < 4; t++) res.put(NAMES[t], new float[][]{outL[t], outR[t]});
        return res;
    }

    private float[][][] runSegment(float[] segL, float[] segR) throws OrtException {
        int le = (int) Math.ceil((double) TS / HOP), pad = (HOP / 2) * 3, padRight = pad + le * HOP - TS, center = N / 2;
        Spec sl = stft(reflectPad(reflectPad(segL, pad, padRight), center, center));
        Spec sr = stft(reflectPad(reflectPad(segR, pad, padRight), center, center));
        int BF = BINS * FRAMES;
        float[] mag = new float[4 * BF];
        for (int f = 0; f < FRAMES; f++) {
            int src = f + 2;
            for (int b = 0; b < BINS; b++) {
                int k = src * sl.nb + b, o = b * FRAMES + f;
                mag[o] = sl.re[k]; mag[BF + o] = sl.im[k]; mag[2 * BF + o] = sr.re[k]; mag[3 * BF + o] = sr.im[k];
            }
        }
        float[] wave = new float[2 * TS];
        System.arraycopy(segL, 0, wave, 0, TS);
        System.arraycopy(segR, 0, wave, TS, TS);
        Map<String, OnnxTensor> feeds = new LinkedHashMap<>();
        try (OnnxTensor w = OnnxTensor.createTensor(env, FloatBuffer.wrap(wave), new long[]{1, 2, TS});
             OnnxTensor m = OnnxTensor.createTensor(env, FloatBuffer.wrap(mag), new long[]{1, 4, BINS, FRAMES})) {
            feeds.put(waveName, w);
            if (magName != null) feeds.put(magName, m);
            float[] time = null, freq = null; long[] timeShape = null;
            try (OrtSession.Result r = session.run(feeds)) {
                for (Map.Entry<String, OnnxValue> e : r) {
                    OnnxTensor t = (OnnxTensor) e.getValue();
                    long[] shape = t.getInfo().getShape();
                    FloatBuffer fb = t.getFloatBuffer();
                    float[] arr = new float[fb.remaining()];
                    fb.get(arr);
                    if (shape.length == 4 && shape[2] == 2) { time = arr; timeShape = shape; }
                    else if (shape.length == 5 && shape[2] == 4) freq = arr;
                }
            }
            if (time == null) throw new IllegalStateException("sortie temporelle du modèle introuvable");
            int nT = (int) timeShape[1], nC = (int) timeShape[2], S = (int) timeShape[3];
            float[][][] tracks = new float[nT][2][S];
            for (int t = 0; t < nT; t++) {
                System.arraycopy(time, t * nC * S, tracks[t][0], 0, S);
                System.arraycopy(time, t * nC * S + S, tracks[t][1], 0, S);
                if (freq != null) {
                    float[] fl = ispec(freq, t, 0, 1), fr = ispec(freq, t, 2, 3);
                    for (int i = 0; i < Math.min(S, TS); i++) { tracks[t][0][i] += fl[i]; tracks[t][1][i] += fr[i]; }
                }
            }
            return tracks;
        }
    }

    /** Équivalent de standaloneMask + standaloneIspec pour une piste et un canal (parties réelle cr et imaginaire ci). */
    private float[] ispec(float[] fd, int t, int cr, int ci) {
        int pb = BINS + 1, pf = FRAMES + 4, BF = BINS * FRAMES, base = t * 4 * BF;
        float[] re = new float[pf * pb], im = new float[pf * pb];
        for (int f = 0; f < FRAMES; f++) for (int b = 0; b < BINS; b++) {
            int src = b * FRAMES + f, dst = (f + 2) * pb + b;
            re[dst] = fd[base + cr * BF + src]; im[dst] = fd[base + ci * BF + src];
        }
        float[] out = istft(re, im, pf, pb, (pf - 1) * HOP + N);
        int off = N / 2 + (HOP / 2) * 3;
        float[] o = new float[TS];
        System.arraycopy(out, off, o, 0, Math.min(TS, out.length - off));
        return o;
    }

    private static final class Spec { float[] re, im; int nb; }

    private Spec stft(float[] s) {
        int nf = (s.length - N) / HOP + 1, nb = N / 2 + 1;
        float scale = (float) (1 / Math.sqrt(N));
        Spec sp = new Spec(); sp.re = new float[nf * nb]; sp.im = new float[nf * nb]; sp.nb = nb;
        float[] fr = new float[N], fi = new float[N];
        for (int f = 0; f < nf; f++) {
            int st = f * HOP;
            for (int i = 0; i < N; i++) { fr[i] = s[st + i] * window[i]; fi[i] = 0; }
            fft.run(fr, fi, -1);
            for (int k = 0; k < nb; k++) { sp.re[f * nb + k] = fr[k] * scale; sp.im[f * nb + k] = fi[k] * scale; }
        }
        return sp;
    }

    private float[] istft(float[] re, float[] im, int nf, int nb, int length) {
        float scale = (float) Math.sqrt(N);
        float[] out = new float[length], wsum = new float[length], fr = new float[N], fi = new float[N];
        for (int f = 0; f < nf; f++) {
            java.util.Arrays.fill(fr, 0); java.util.Arrays.fill(fi, 0);
            for (int k = 0; k < nb; k++) { fr[k] = re[f * nb + k]; fi[k] = im[f * nb + k]; }
            for (int k = 1; k < nb - 1; k++) { fr[N - k] = fr[k]; fi[N - k] = -fi[k]; }
            fft.run(fr, fi, 1);
            for (int i = 0; i < N; i++) { fr[i] /= N; }
            int st = f * HOP;
            for (int i = 0; i < N && st + i < length; i++) { out[st + i] += fr[i] * window[i] * scale; wsum[st + i] += window[i] * window[i]; }
        }
        for (int i = 0; i < length; i++) if (wsum[i] > 1e-8f) out[i] /= wsum[i];
        return out;
    }

    private static float[] reflectPad(float[] x, int l, int r) {
        int n = x.length;
        float[] o = new float[l + n + r];
        for (int i = 0; i < l; i++) o[i] = x[Math.min(l - i, n - 1)];
        System.arraycopy(x, 0, o, l, n);
        for (int i = 0; i < r; i++) o[l + n + i] = x[Math.max(0, n - 2 - i)];
        return o;
    }

    /** FFT radix 2 en place ; sign = -1 directe, +1 inverse (sans division : faite par l'appelant, comme demucs-web). */
    static final class Fft {
        private final int n; private final float[] cosT, sinT; private final int[] rev;
        Fft(int n) {
            this.n = n; cosT = new float[n / 2]; sinT = new float[n / 2]; rev = new int[n];
            for (int k = 0; k < n / 2; k++) { cosT[k] = (float) Math.cos(2 * Math.PI * k / n); sinT[k] = (float) Math.sin(2 * Math.PI * k / n); }
            int bits = Integer.numberOfTrailingZeros(n);
            for (int i = 0; i < n; i++) { int r = 0, v = i; for (int b = 0; b < bits; b++) { r = (r << 1) | (v & 1); v >>= 1; } rev[i] = r; }
        }
        void run(float[] re, float[] im, int sign) {
            for (int i = 0; i < n; i++) { int j = rev[i]; if (j > i) { float t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
            for (int size = 2; size <= n; size <<= 1) {
                int half = size >> 1, step = n / size;
                for (int i = 0; i < n; i += size) for (int j = 0; j < half; j++) {
                    int k = j * step, a = i + j, b = a + half;
                    float tr = cosT[k], ti = sign * sinT[k];
                    float or = re[b] * tr - im[b] * ti, oi = re[b] * ti + im[b] * tr;
                    re[b] = re[a] - or; im[b] = im[a] - oi; re[a] += or; im[a] += oi;
                }
            }
        }
    }
}
