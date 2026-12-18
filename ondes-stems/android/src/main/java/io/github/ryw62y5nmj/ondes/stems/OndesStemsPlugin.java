package io.github.ryw62y5nmj.ondes.stems;

import android.os.SystemClock;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.ShortBuffer;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Ondes — module Capacitor « OndesStems » (Android).
 * prepare() : télécharge le modèle une fois (stockage interne de l'app) et ouvre la session ONNX.
 * separate({pcm}) : pcm = son stéréo 44,1 kHz en entiers 16 bits entrelacés (petit-boutiste), en base64 ; renvoie les 4 pistes au même format.
 * Événement « progress » : {phase: "download" | "separate", value: 0…1}.
 */
@CapacitorPlugin(name = "OndesStems")
public class OndesStemsPlugin extends Plugin {
    private static final String MODEL_URL = "https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private DemucsSeparator separator;

    @PluginMethod
    public void prepare(PluginCall call) {
        worker.execute(() -> {
            long t0 = SystemClock.elapsedRealtime();
            try {
                DemucsSeparator s = ensure();
                JSObject r = new JSObject();
                r.put("backend", s.backend);
                r.put("loadMs", SystemClock.elapsedRealtime() - t0);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Modèle IA indisponible : " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void separate(PluginCall call) {
        String b64 = call.getString("pcm");
        if (b64 == null) { call.reject("Son manquant"); return; }
        worker.execute(() -> {
            try {
                DemucsSeparator s = ensure();
                long t0 = SystemClock.elapsedRealtime();
                ShortBuffer pcm = ByteBuffer.wrap(Base64.decode(b64, Base64.DEFAULT)).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer();
                int n = pcm.remaining() / 2;
                float[] l = new float[n], r = new float[n];
                for (int i = 0; i < n; i++) { l[i] = pcm.get(2 * i) / 32768f; r[i] = pcm.get(2 * i + 1) / 32768f; }
                Map<String, float[][]> out = s.separate(l, r, v -> {
                    JSObject p = new JSObject(); p.put("phase", "separate"); p.put("value", v); notifyListeners("progress", p);
                });
                JSObject res = new JSObject();
                res.put("ms", SystemClock.elapsedRealtime() - t0);
                res.put("backend", s.backend);
                for (Map.Entry<String, float[][]> e : out.entrySet()) res.put(e.getKey(), encode(e.getValue()[0], e.getValue()[1]));
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Séparation impossible : " + e.getMessage());
            }
        });
    }

    private static String encode(float[] l, float[] r) {
        ByteBuffer bb = ByteBuffer.allocate(l.length * 4).order(ByteOrder.LITTLE_ENDIAN);
        for (int i = 0; i < l.length; i++) {
            bb.putShort((short) Math.max(-32768, Math.min(32767, Math.round(l[i] * 32768))));
            bb.putShort((short) Math.max(-32768, Math.min(32767, Math.round(r[i] * 32768))));
        }
        return Base64.encodeToString(bb.array(), Base64.NO_WRAP);
    }

    private synchronized DemucsSeparator ensure() throws Exception {
        if (separator != null) return separator;
        File f = new File(getContext().getFilesDir(), "htdemucs_embedded.onnx");
        if (!f.exists()) download(f);
        separator = new DemucsSeparator(f.getAbsolutePath());
        return separator;
    }

    private void download(File dest) throws Exception {
        File tmp = new File(dest.getParentFile(), dest.getName() + ".part");
        HttpURLConnection c = (HttpURLConnection) java.net.URI.create(MODEL_URL).toURL().openConnection();
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        if (c.getResponseCode() != 200) throw new IllegalStateException("téléchargement refusé (" + c.getResponseCode() + ")");
        long total = c.getContentLengthLong(), got = 0, last = 0;
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(tmp)) {
            byte[] buf = new byte[1 << 16];
            for (int k; (k = in.read(buf)) > 0; ) {
                out.write(buf, 0, k); got += k;
                long now = SystemClock.elapsedRealtime();
                if (total > 0 && now - last > 400) {
                    last = now;
                    JSObject p = new JSObject(); p.put("phase", "download"); p.put("value", (double) got / total); notifyListeners("progress", p);
                }
            }
        } finally { c.disconnect(); }
        if (!tmp.renameTo(dest)) throw new IllegalStateException("enregistrement du modèle impossible");
    }
}
