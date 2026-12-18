/* Ondes — cœur de la séparation HTDemucs en C (iPhone). Utilise l'API C d'ONNX Runtime.
   Même calcul que demucs-web (licence MIT) et que la version Android. */
#ifndef ONDES_DEMUCS_H
#define ONDES_DEMUCS_H
#ifdef __cplusplus
extern "C" {
#endif

#define ONDES_SR 44100

typedef struct OndesDemucs OndesDemucs;
/* Appelée avant chaque tranche (done = tranches terminées, total) puis une dernière fois avec done == total. */
typedef void (*ondes_progress_fn)(int done, int total, void *ctx);

/* Ouvre le modèle. accel = 1 : essaie Core ML (puce du téléphone), puis le processeur en cas d'échec.
   Renvoie NULL en cas d'erreur (message dans err). */
OndesDemucs *ondes_demucs_open(const char *model_path, int accel, char *err, int errlen);

/* Moteur réellement utilisé, en clair. */
const char *ondes_demucs_backend(const OndesDemucs *d);

/* Sépare n échantillons stéréo à 44,1 kHz. out doit contenir 8 × n flottants :
   pour chaque piste (0 batterie, 1 basse, 2 autres, 3 voix), gauche puis droite.
   Renvoie 0 si tout va bien. */
int ondes_demucs_separate(OndesDemucs *d, const float *left, const float *right, long n, float *out,
                          ondes_progress_fn progress, void *ctx, char *err, int errlen);

void ondes_demucs_close(OndesDemucs *d);

/* Mémoire encore disponible pour l'application avant que le système ne la ferme, en Mo (iPhone) ; -1 ailleurs. */
long ondes_available_memory_mb(void);

#ifdef __cplusplus
}
#endif
#endif
