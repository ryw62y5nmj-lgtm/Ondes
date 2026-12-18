package io.github.ryw62y5nmj.ondes.stems;

import android.content.Context;
import android.os.Build;
import android.os.PowerManager;
import android.os.Process;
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
 * Événement « progress » : {phase: "download" | "separate", value: 0…1, thermal}.
 * status() : {thermal (0 normal … 3 critique), lowPower} — l'application suspend la séparation quand le téléphone chauffe.
 */
@CapacitorPlugin(name = "OndesStems")
public class OndesStemsPlugin extends Plugin {
    private static final String MODEL_URL = "https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx";
    // fil de calcul en priorité « arrière-plan » : moins de chaleur, la lecture reste prioritaire
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> new Thread(() -> {
        Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND);
        r.run();
    }, "ondes-stems"));
    private DemucsSeparator separator;

    /** État thermique : 0 normal, 1 tiède, 2 chaud, 3 critique (mêmes valeurs que sur iPhone). */
    private int thermal() {
        if (Build.VERSION.SDK_INT < 29) return 0;
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        if (pm == null) return 0;
        int s = pm.getCurrentThermalStatus(); // 0 aucun, 1 léger, 2 modéré, 3 sévère, 4+ critique
        return s >= 4 ? 3 : s >= 3 ? 2 : s >= 1 ? 1 : 0;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("thermal", thermal());
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        r.put("lowPower", pm != null && pm.isPowerSaveMode());
        call.resolve(r);
    }

    @PluginMethod
    public void prepare(PluginCall call) {
        worker.execute(() -> {
            long t0 = SystemClock.elapsedRealtime();
            try {
                DemucsSeparator s = ensure();
                JSObject r = new JSObject();
                r.put("backend", s.backend);
                r.put("loadMs", SystemClock.elapsedRealtime() - t0);
                r.put("thermal", thermal());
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
                    JSObject p = new JSObject(); p.put("phase", "separate"); p.put("value", v); p.put("thermal", thermal()); notifyListeners("progress", p);
                });
                JSObject res = new JSObject();
                res.put("ms", SystemClock.elapsedRealtime() - t0);
                res.put("backend", s.backend);
                res.put("thermal", thermal());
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
