/* Ondes — séparation HTDemucs en 4 pistes, en C, pour l'application iPhone.
   Transcription du calcul de demucs-web (licence MIT, © 2024), identique à la version Android vérifiée :
   tranches de 343 980 échantillons avec 25 % de recouvrement, STFT Hann périodique 4096 points / pas 1024 / 1/√N,
   entrée temporelle [1,2,343980] + spectre [1,4,2048,336], sortie temporelle [1,4,2,343980] + spectrale [1,4,4,2048,336].
   Le modèle tourne avec l'API C d'ONNX Runtime (bibliothèque officielle de Microsoft, somme de contrôle vérifiée). */
#include "ondes_demucs.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <pthread.h>
#if defined(__APPLE__)
#include <pthread/qos.h>
#include <os/proc.h>
#include <onnxruntime/onnxruntime_c_api.h>
#include <onnxruntime/coreml_provider_factory.h>
#else
#include <onnxruntime_c_api.h>
#endif

#define NFFT 4096
#define HOP 1024
#define TS 343980
#define BINS 2048
#define FRAMES 336
#define NB (NFFT / 2 + 1)
#define PADLEN 351232            /* TS + 1536 + 1620 + 2 × 2048 */
#define NFR ((PADLEN - NFFT) / HOP + 1) /* 340 trames */
#define PF (FRAMES + 4)
#define PB (BINS + 1)

struct OndesDemucs {
  const OrtApi *api;
  OrtEnv *env;
  OrtSession *sess;
  OrtMemoryInfo *mem;
  char *in_names[2];   /* [0] son, [1] spectre (peut manquer) */
  size_t n_in;
  char **out_names;
  size_t n_out;
  char backend[96];
  float window[NFFT], cosT[NFFT / 2], sinT[NFFT / 2];
  int rev[NFFT];
  /* tampons de travail réutilisés à chaque tranche */
  float *segL, *segR, *pad1, *pad2, *specRe, *specIm, *mag, *wave, *fr, *fi, *re, *im, *iout, *wsum, *tracks;
};

static int fail(const OrtApi *api, OrtStatus *st, char *err, int errlen, const char *what) {
  if (!st) return 0;
  if (err && errlen > 0) snprintf(err, errlen, "%s : %s", what, api->GetErrorMessage(st));
  api->ReleaseStatus(st);
  return 1;
}
#define ORT(call, what) do { if (fail(d->api, (call), err, errlen, what)) goto bad; } while (0)

/* ---------- FFT radix 2 (mêmes conventions que demucs-web) ---------- */
static void fft_run(const OndesDemucs *d, float *re, float *im, float sign) {
  for (int i = 0; i < NFFT; i++) {
    int j = d->rev[i];
    if (j > i) { float t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (int size = 2; size <= NFFT; size <<= 1) {
    int half = size >> 1, step = NFFT / size;
    for (int i = 0; i < NFFT; i += size)
      for (int j = 0; j < half; j++) {
        int k = j * step, a = i + j, b = a + half;
        float tr = d->cosT[k], ti = sign * d->sinT[k];
        float orr = re[b] * tr - im[b] * ti, oi = re[b] * ti + im[b] * tr;
        re[b] = re[a] - orr; im[b] = im[a] - oi; re[a] += orr; im[a] += oi;
      }
  }
}

static void reflect_pad(const float *x, int n, int l, int r, float *o) {
  for (int i = 0; i < l; i++) { int s = l - i; if (s > n - 1) s = n - 1; o[i] = x[s]; }
  memcpy(o + l, x, sizeof(float) * n);
  for (int i = 0; i < r; i++) { int s = n - 2 - i; if (s < 0) s = 0; o[l + n + i] = x[s]; }
}

/* STFT d'un canal déjà rembourré (PADLEN) → specRe/specIm [NFR][NB] */
static void stft(OndesDemucs *d, const float *s) {
  const float scale = 1.0f / sqrtf((float)NFFT);
  for (int f = 0; f < NFR; f++) {
    const float *x = s + (long)f * HOP;
    for (int i = 0; i < NFFT; i++) { d->fr[i] = x[i] * d->window[i]; d->fi[i] = 0; }
    fft_run(d, d->fr, d->fi, -1.0f);
    for (int k = 0; k < NB; k++) { d->specRe[f * NB + k] = d->fr[k] * scale; d->specIm[f * NB + k] = d->fi[k] * scale; }
  }
}

/* iSTFT de re/im [PF][PB] → iout (longueur (PF-1)*HOP + NFFT) */
static void istft(OndesDemucs *d) {
  const int len = (PF - 1) * HOP + NFFT;
  const float scale = sqrtf((float)NFFT);
  memset(d->iout, 0, sizeof(float) * len);
  memset(d->wsum, 0, sizeof(float) * len);
  for (int f = 0; f < PF; f++) {
    memset(d->fr, 0, sizeof(float) * NFFT);
    memset(d->fi, 0, sizeof(float) * NFFT);
    for (int k = 0; k < PB; k++) { d->fr[k] = d->re[f * PB + k]; d->fi[k] = d->im[f * PB + k]; }
    for (int k = 1; k < PB - 1; k++) { d->fr[NFFT - k] = d->fr[k]; d->fi[NFFT - k] = -d->fi[k]; }
    fft_run(d, d->fr, d->fi, 1.0f);
    const int st = f * HOP;
    for (int i = 0; i < NFFT && st + i < len; i++) {
      d->iout[st + i] += (d->fr[i] / NFFT) * d->window[i] * scale;
      d->wsum[st + i] += d->window[i] * d->window[i];
    }
  }
  for (int i = 0; i < len; i++) if (d->wsum[i] > 1e-8f) d->iout[i] /= d->wsum[i];
}

/* sortie spectrale d'une piste et d'un canal (parties réelle cr / imaginaire ci) → ajoutée à dst (TS) */
static void ispec_add(OndesDemucs *d, const float *fd, int t, int cr, int ci, float *dst) {
  const long BF = (long)BINS * FRAMES, base = (long)t * 4 * BF;
  memset(d->re, 0, sizeof(float) * PF * PB);
  memset(d->im, 0, sizeof(float) * PF * PB);
  for (int f = 0; f < FRAMES; f++)
    for (int b = 0; b < BINS; b++) {
      long src = (long)b * FRAMES + f; int dsti = (f + 2) * PB + b;
      d->re[dsti] = fd[base + cr * BF + src]; d->im[dsti] = fd[base + ci * BF + src];
    }
  istft(d);
  const int off = NFFT / 2 + (HOP / 2) * 3;
  for (int i = 0; i < TS; i++) dst[i] += d->iout[off + i];
}

static int tensor_rank(const OrtApi *api, OrtSession *s, size_t i, size_t *rank) {
  OrtTypeInfo *ti = NULL; const OrtTensorTypeAndShapeInfo *tsi = NULL; OrtStatus *st;
  if ((st = api->SessionGetInputTypeInfo(s, i, &ti))) { api->ReleaseStatus(st); return 1; }
  if ((st = api->CastTypeInfoToTensorInfo(ti, &tsi)) || !tsi) { if (st) api->ReleaseStatus(st); api->ReleaseTypeInfo(ti); return 1; }
  if ((st = api->GetDimensionsCount(tsi, rank))) { api->ReleaseStatus(st); api->ReleaseTypeInfo(ti); return 1; }
  api->ReleaseTypeInfo(ti);
  return 0;
}

/* Fils de calcul d'ONNX Runtime créés par nous : priorité « utilitaire » sur iPhone, que le système place de préférence
   sur les cœurs économes (moins de chaleur, calcul plus lent). Sans effet ailleurs que sur Apple. */
typedef struct { OrtThreadWorkerFn fn; void *param; } OndesThreadStart;
static void *ondes_thread_main(void *a) {
  OndesThreadStart s = *(OndesThreadStart *)a;
  free(a);
  s.fn(s.param);
  return NULL;
}
static OrtCustomThreadHandle ondes_create_thread(void *opts, OrtThreadWorkerFn fn, void *param) {
  (void)opts;
  OndesThreadStart *s = (OndesThreadStart *)malloc(sizeof *s);
  if (!s) return NULL;
  s->fn = fn; s->param = param;
  pthread_attr_t at;
  pthread_attr_init(&at);
#if defined(__APPLE__)
  pthread_attr_set_qos_class_np(&at, QOS_CLASS_UTILITY, 0);
#endif
  pthread_t th;
  int rc = pthread_create(&th, &at, ondes_thread_main, s);
  pthread_attr_destroy(&at);
  if (rc) { free(s); return NULL; }
  return (OrtCustomThreadHandle)th;
}
static void ondes_join_thread(OrtCustomThreadHandle h) {
  if (h) pthread_join((pthread_t)h, NULL);
}

static float *falloc(size_t n) { return (float *)calloc(n, sizeof(float)); }

OndesDemucs *ondes_demucs_open(const char *model_path, int accel, char *err, int errlen) {
  OndesDemucs *d = (OndesDemucs *)calloc(1, sizeof(OndesDemucs));
  OrtSessionOptions *so = NULL;
  OrtAllocator *alloc = NULL;
  if (!d) { snprintf(err, errlen, "mémoire insuffisante"); return NULL; }
  d->api = OrtGetApiBase()->GetApi(ORT_API_VERSION);
  if (!d->api) { snprintf(err, errlen, "version d'ONNX Runtime incompatible"); free(d); return NULL; }
  for (int i = 0; i < NFFT; i++) d->window[i] = (float)(0.5 * (1 - cos(2 * M_PI * i / NFFT)));
  for (int k = 0; k < NFFT / 2; k++) { d->cosT[k] = (float)cos(2 * M_PI * k / NFFT); d->sinT[k] = (float)sin(2 * M_PI * k / NFFT); }
  for (int i = 0; i < NFFT; i++) { int r = 0, v = i; for (int b = 0; b < 12; b++) { r = (r << 1) | (v & 1); v >>= 1; } d->rev[i] = r; }

  ORT(d->api->CreateEnv(ORT_LOGGING_LEVEL_WARNING, "ondes", &d->env), "environnement");
  long ncpu = sysconf(_SC_NPROCESSORS_ONLN);
  /* 2 fils au plus (au lieu de tous les cœurs moins un) et pas d'attente active entre deux calculs :
     le téléphone chauffait beaucoup ; la séparation tourne en arrière-plan pendant la lecture, la vitesse compte moins. */
#ifndef ONDES_THREADS
#define ONDES_THREADS 2
#endif
  int threads = ncpu > 2 ? ONDES_THREADS : 1;
  for (int attempt = accel ? 0 : 1; attempt < 2 && !d->sess; attempt++) {
    ORT(d->api->CreateSessionOptions(&so), "options");
    ORT(d->api->SetSessionGraphOptimizationLevel(so, ORT_ENABLE_BASIC), "optimisation");
    ORT(d->api->SetIntraOpNumThreads(so, threads), "fils de calcul");
    ORT(d->api->AddSessionConfigEntry(so, "session.intra_op.allow_spinning", "0"), "attente active");
    ORT(d->api->AddSessionConfigEntry(so, "session.inter_op.allow_spinning", "0"), "attente active");
    ORT(d->api->SessionOptionsSetCustomCreateThreadFn(so, ondes_create_thread), "création des fils");
    ORT(d->api->SessionOptionsSetCustomJoinThreadFn(so, ondes_join_thread), "fin des fils");
    /* Mémoire : sans « arène » ni « plan mémoire », ONNX Runtime rend la mémoire après chaque tranche.
       Avec les réglages par défaut, il garde le pic du 1er passage et en réserve un nouveau bloc au 2e :
       l'iPhone ferme alors l'application pendant la 2e tranche. */
    ORT(d->api->DisableCpuMemArena(so), "arène mémoire");
    ORT(d->api->DisableMemPattern(so), "plan mémoire");
    int coreml = 0;
#if defined(__APPLE__)
    if (attempt == 0) {
      OrtStatus *st = OrtSessionOptionsAppendExecutionProvider_CoreML(so, COREML_FLAG_CREATE_MLPROGRAM);
      if (st) d->api->ReleaseStatus(st); else coreml = 1;
    }
#endif
    if (attempt == 0 && !coreml) { d->api->ReleaseSessionOptions(so); so = NULL; continue; }
    OrtStatus *st = d->api->CreateSession(d->env, model_path, so, &d->sess);
    d->api->ReleaseSessionOptions(so); so = NULL;
    if (st) {
      if (attempt == 0) { d->api->ReleaseStatus(st); d->sess = NULL; continue; } /* Core ML refusé : processeur */
      fail(d->api, st, err, errlen, "ouverture du modèle");
      goto bad;
    }
    snprintf(d->backend, sizeof d->backend, coreml ? "Core ML (puce du téléphone)" : "processeur, %d fils, mode économe", threads);
  }
  if (!d->sess) { snprintf(err, errlen, "modèle impossible à ouvrir"); goto bad; }

  ORT(d->api->GetAllocatorWithDefaultOptions(&alloc), "allocateur");
  size_t nin = 0, nout = 0;
  ORT(d->api->SessionGetInputCount(d->sess, &nin), "entrées");
  ORT(d->api->SessionGetOutputCount(d->sess, &nout), "sorties");
  if (nin < 1 || nin > 2 || nout < 1) { snprintf(err, errlen, "modèle inattendu (%zu entrées, %zu sorties)", nin, nout); goto bad; }
  d->n_in = nin;
  for (size_t i = 0; i < nin; i++) {
    char *nm = NULL; size_t rank = 0;
    ORT(d->api->SessionGetInputName(d->sess, i, alloc, &nm), "nom d'entrée");
    char *copy = strdup(nm);
    OrtStatus *fs = d->api->AllocatorFree(alloc, nm);
    if (fs) d->api->ReleaseStatus(fs);
    /* le son a 3 dimensions [1,2,N], le spectre 4 [1,4,2048,336] ; à défaut, l'ordre du modèle */
    int slot = (int)i;
    if (nin > 1 && !tensor_rank(d->api, d->sess, i, &rank)) slot = rank == 4 ? 1 : 0;
    if (d->in_names[slot]) slot = 1 - slot;
    d->in_names[slot] = copy;
  }
  d->out_names = (char **)calloc(nout, sizeof(char *));
  d->n_out = nout;
  for (size_t i = 0; i < nout; i++) {
    char *nm = NULL;
    ORT(d->api->SessionGetOutputName(d->sess, i, alloc, &nm), "nom de sortie");
    d->out_names[i] = strdup(nm);
    OrtStatus *fs = d->api->AllocatorFree(alloc, nm);
    if (fs) d->api->ReleaseStatus(fs);
  }
  ORT(d->api->CreateCpuMemoryInfo(OrtDeviceAllocator, OrtMemTypeDefault, &d->mem), "mémoire");

  d->segL = falloc(TS); d->segR = falloc(TS); d->pad1 = falloc(TS + 1536 + 1620); d->pad2 = falloc(PADLEN);
  d->specRe = falloc((size_t)NFR * NB); d->specIm = falloc((size_t)NFR * NB);
  d->mag = falloc((size_t)4 * BINS * FRAMES); d->wave = falloc((size_t)2 * TS);
  d->fr = falloc(NFFT); d->fi = falloc(NFFT); d->re = falloc((size_t)PF * PB); d->im = falloc((size_t)PF * PB);
  d->iout = falloc((size_t)(PF - 1) * HOP + NFFT); d->wsum = falloc((size_t)(PF - 1) * HOP + NFFT);
  d->tracks = falloc((size_t)8 * TS);
  if (!d->segL || !d->segR || !d->pad1 || !d->pad2 || !d->specRe || !d->specIm || !d->mag || !d->wave || !d->fr || !d->fi ||
      !d->re || !d->im || !d->iout || !d->wsum || !d->tracks) { snprintf(err, errlen, "mémoire insuffisante"); goto bad; }
  return d;
bad:
  if (so) d->api->ReleaseSessionOptions(so);
  ondes_demucs_close(d);
  return NULL;
}

const char *ondes_demucs_backend(const OndesDemucs *d) { return d ? d->backend : ""; }

/* prépare les entrées d'une tranche (segL/segR déjà remplis) puis exécute le modèle ; résultat dans d->tracks [4][2][TS] */
static int run_segment(OndesDemucs *d, char *err, int errlen) {
  const int pad = (HOP / 2) * 3, le = (TS + HOP - 1) / HOP, padRight = pad + le * HOP - TS, center = NFFT / 2;
  const long BF = (long)BINS * FRAMES;
  OrtValue *in[2] = {NULL, NULL}, **outs = NULL;
  int rc = 1;
  for (int c = 0; c < 2; c++) {
    reflect_pad(c ? d->segR : d->segL, TS, pad, padRight, d->pad1);
    reflect_pad(d->pad1, TS + pad + padRight, center, center, d->pad2);
    stft(d, d->pad2);
    for (int f = 0; f < FRAMES; f++)
      for (int b = 0; b < BINS; b++) {
        long k = (long)(f + 2) * NB + b, o = (long)b * FRAMES + f;
        d->mag[(2 * c) * BF + o] = d->specRe[k];
        d->mag[(2 * c + 1) * BF + o] = d->specIm[k];
      }
  }
  memcpy(d->wave, d->segL, sizeof(float) * TS);
  memcpy(d->wave + TS, d->segR, sizeof(float) * TS);
  const int64_t wshape[3] = {1, 2, TS}, mshape[4] = {1, 4, BINS, FRAMES};
  ORT(d->api->CreateTensorWithDataAsOrtValue(d->mem, d->wave, sizeof(float) * 2 * TS, wshape, 3, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &in[0]), "tenseur son");
  if (d->n_in > 1)
    ORT(d->api->CreateTensorWithDataAsOrtValue(d->mem, d->mag, sizeof(float) * 4 * BF, mshape, 4, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &in[1]), "tenseur spectre");
  outs = (OrtValue **)calloc(d->n_out, sizeof(OrtValue *));
  ORT(d->api->Run(d->sess, NULL, (const char *const *)d->in_names, (const OrtValue *const *)in, d->n_in,
                  (const char *const *)d->out_names, d->n_out, outs), "calcul du modèle");
  const float *timeData = NULL, *freqData = NULL;
  int64_t tdims[8] = {0};
  for (size_t i = 0; i < d->n_out; i++) {
    OrtTensorTypeAndShapeInfo *info = NULL; size_t nd = 0; int64_t dims[8] = {0};
    ORT(d->api->GetTensorTypeAndShape(outs[i], &info), "forme de sortie");
    OrtStatus *st = d->api->GetDimensionsCount(info, &nd);
    if (!st && nd <= 8) st = d->api->GetDimensions(info, dims, nd);
    d->api->ReleaseTensorTypeAndShapeInfo(info);
    if (fail(d->api, st, err, errlen, "dimensions de sortie")) goto bad;
    void *p = NULL;
    ORT(d->api->GetTensorMutableData(outs[i], &p), "données de sortie");
    if (nd == 4 && dims[2] == 2) { timeData = (const float *)p; memcpy(tdims, dims, sizeof dims); }
    else if (nd == 5 && dims[2] == 4) freqData = (const float *)p;
  }
  if (!timeData) { snprintf(err, errlen, "sortie temporelle du modèle introuvable"); goto bad; }
  const long nT = tdims[1], nC = tdims[2], S = tdims[3];
  if (nT != 4 || nC != 2 || S < TS) { snprintf(err, errlen, "sortie temporelle inattendue"); goto bad; }
  for (int t = 0; t < 4; t++) {
    float *L = d->tracks + (long)(2 * t) * TS, *R = d->tracks + (long)(2 * t + 1) * TS;
    memcpy(L, timeData + (long)t * nC * S, sizeof(float) * TS);
    memcpy(R, timeData + (long)t * nC * S + S, sizeof(float) * TS);
    if (freqData) { ispec_add(d, freqData, t, 0, 1, L); ispec_add(d, freqData, t, 2, 3, R); }
  }
  rc = 0;
bad:
  for (int i = 0; i < 2; i++) if (in[i]) d->api->ReleaseValue(in[i]);
  if (outs) { for (size_t i = 0; i < d->n_out; i++) if (outs[i]) d->api->ReleaseValue(outs[i]); free(outs); }
  return rc;
}

int ondes_demucs_separate(OndesDemucs *d, const float *left, const float *right, long n, float *out,
                          ondes_progress_fn progress, void *ctx, char *err, int errlen) {
  if (!d || !d->sess) { snprintf(err, errlen, "modèle non chargé"); return 1; }
  const int stride = (int)(TS * (1 - 0.25));
  float *weights = falloc(n > 0 ? (size_t)n : 1);
  if (!weights) { snprintf(err, errlen, "mémoire insuffisante"); return 1; }
  memset(out, 0, sizeof(float) * 8 * (size_t)n);
  int done = 0, total = (int)((n + stride - 1) / stride); /* nombre exact de tranches de la boucle */
  for (long start = 0; start < n; start += stride) {
    if (progress) progress(done, total, ctx);
    long end = start + TS < n ? start + TS : n, segLen = end - start;
    memset(d->segL, 0, sizeof(float) * TS); memset(d->segR, 0, sizeof(float) * TS);
    memcpy(d->segL, left + start, sizeof(float) * segLen);
    memcpy(d->segR, right + start, sizeof(float) * segLen);
    if (run_segment(d, err, errlen)) { free(weights); return 1; }
    for (long i = 0; i < segLen; i++) {
      float fin = i / (stride * 0.5f), fout = (segLen - i) / (stride * 0.5f);
      if (fin > 1) fin = 1;
      if (fout > 1) fout = 1;
      float w = fin < fout ? fin : fout;
      for (int k = 0; k < 8; k++) out[(long)k * n + start + i] += d->tracks[(long)k * TS + i] * w;
      weights[start + i] += w;
    }
    done++;
  }
  for (long i = 0; i < n; i++)
    if (weights[i] > 0) for (int k = 0; k < 8; k++) out[(long)k * n + i] /= weights[i];
  free(weights);
  if (progress) progress(total, total, ctx);
  return 0;
}

void ondes_demucs_close(OndesDemucs *d) {
  if (!d) return;
  const OrtApi *api = d->api;
  if (api) {
    if (d->mem) api->ReleaseMemoryInfo(d->mem);
    if (d->sess) api->ReleaseSession(d->sess);
    if (d->env) api->ReleaseEnv(d->env);
  }
  for (int i = 0; i < 2; i++) free(d->in_names[i]);
  if (d->out_names) { for (size_t i = 0; i < d->n_out; i++) free(d->out_names[i]); free(d->out_names); }
  free(d->segL); free(d->segR); free(d->pad1); free(d->pad2); free(d->specRe); free(d->specIm); free(d->mag); free(d->wave);
  free(d->fr); free(d->fi); free(d->re); free(d->im); free(d->iout); free(d->wsum); free(d->tracks);
  free(d);
}

long ondes_available_memory_mb(void) {
#if defined(__APPLE__)
  return (long)(os_proc_available_memory() / (1024 * 1024));
#else
  return -1;
#endif
}
