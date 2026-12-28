// voice-live DIR: speech on stdin (16 kHz, mono, signed 16 bits), text on
// stdout while it is spoken. Two recognisers share the work: a small
// streaming one writes the words as they come, and each finished sentence is
// read again by a larger one, which corrects it.
//
//   r              ready: words can follow
//   p <n> <text>   sentence n so far
//   c <n> <text>   sentence n, corrected (no text: nothing better)
//
// Started ahead of time, it loads both models and waits for sound. It then
// takes about 900 MB.
// It exits when stdin ends and every sentence is corrected. Built by
// scripts/install-voice.sh against the C library of sherpa-onnx.
#define _GNU_SOURCE
#include <fcntl.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/syscall.h>
#include <unistd.h>

#include "sherpa-onnx/c-api/c-api.h"

#define RATE 16000

typedef struct job {
  int n, len;
  float *pcm;
  struct job *next;
} job;

static pthread_mutex_t mu = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t cv = PTHREAD_COND_INITIALIZER;
static job *head, *tail;
static int finished;
static const char *dir;

static char *file(const char *model, const char *name) {
  char *p;
  if (asprintf(&p, "%s/%s/%s", dir, model, name) < 0) exit(1);
  return p;
}

// Has the system read a model from the disk, if it is no longer in memory.
static void fetch(const char *model, const char *name) {
  char *p = file(model, name);
  int fd = open(p, O_RDONLY | O_CLOEXEC);
  if (fd >= 0) {
    posix_fadvise(fd, 0, 0, POSIX_FADV_WILLNEED);
    close(fd);
  }
  free(p);
}

static void say(char kind, int n, const char *text) {
  while (*text == ' ') text++;
  flockfile(stdout);
  printf("%c %d ", kind, n);
  for (; *text; text++) putchar(*text == '\n' || *text == '\r' ? ' ' : *text);
  putchar('\n');
  fflush(stdout);
  funlockfile(stdout);
}

static void *corrector(void *unused) {
  (void)unused;
  setpriority(PRIO_PROCESS, syscall(SYS_gettid), 2); // the live words go first
  SherpaOnnxOfflineRecognizerConfig c;
  memset(&c, 0, sizeof c);
  c.feat_config.sample_rate = RATE;
  c.feat_config.feature_dim = 80;
  c.model_config.cohere_transcribe.encoder = file("corrector", "cohere-encoder.int8.onnx");
  c.model_config.cohere_transcribe.decoder = file("corrector", "cohere-decoder.int8.onnx");
  // Told, not guessed: a model that guesses turns short pieces of French into
  // English. English words and sentences still come out in English.
  c.model_config.cohere_transcribe.language = "fr";
  c.model_config.cohere_transcribe.use_punct = 1;
  c.model_config.cohere_transcribe.use_itn = 1;
  c.model_config.tokens = file("corrector", "tokens.txt");
  c.model_config.provider = "cpu";
  c.model_config.num_threads = 2;
  c.decoding_method = "greedy_search";
  const SherpaOnnxOfflineRecognizer *rec = SherpaOnnxCreateOfflineRecognizer(&c);
  if (!rec) fprintf(stderr, "voice-live: no corrector\n");
  for (;;) {
    pthread_mutex_lock(&mu);
    while (!head && !finished) pthread_cond_wait(&cv, &mu);
    job *j = head;
    if (j && !(head = j->next)) tail = NULL;
    pthread_mutex_unlock(&mu);
    if (!j) return NULL;
    const SherpaOnnxOfflineStream *s = NULL;
    const SherpaOnnxOfflineRecognizerResult *r = NULL;
    if (rec) {
      s = SherpaOnnxCreateOfflineStream(rec);
      SherpaOnnxAcceptWaveformOffline(s, RATE, j->pcm, j->len);
      SherpaOnnxDecodeOfflineStream(rec, s);
      r = SherpaOnnxGetOfflineStreamResult(s);
    }
    say('c', j->n, r && r->text ? r->text : "");
    if (r) SherpaOnnxDestroyOfflineRecognizerResult(r);
    if (s) SherpaOnnxDestroyOfflineStream(s);
    free(j->pcm);
    free(j);
  }
}

// Where to end a sentence: the quietest tenth of a second near its end. The
// words are recognised with a delay, so the next sentence may have begun.
static int quietest(const float *pcm, int len) {
  const int w = RATE / 10, hop = RATE / 100;
  int from = len - RATE * 7 / 4, best = len;
  float low = 1e30f;
  if (from < len / 2) from = len / 2;
  for (int i = from; i + w <= len; i += hop) {
    float e = 0;
    for (int k = 0; k < w; k++) e += pcm[i + k] * pcm[i + k];
    if (e < low) low = e, best = i + w / 2;
  }
  return best;
}

int main(int argc, char **argv) {
  if (argc != 2) {
    fprintf(stderr, "usage: voice-live DIR < pcm\n");
    return 2;
  }
  dir = argv[1];
  SherpaOnnxOnlineRecognizerConfig c;
  memset(&c, 0, sizeof c);
  c.feat_config.sample_rate = RATE;
  c.feat_config.feature_dim = 80;
  c.model_config.transducer.encoder = file("live", "encoder.onnx");
  c.model_config.transducer.decoder = file("live", "decoder.onnx");
  c.model_config.transducer.joiner = file("live", "joiner.onnx");
  c.model_config.tokens = file("live", "tokens.txt");
  c.model_config.provider = "cpu";
  c.model_config.num_threads = 1;
  c.decoding_method = "greedy_search";
  c.enable_endpoint = 1;
  c.rule1_min_trailing_silence = 3;
  // The corrector needs context, but takes about as long as the sound lasts.
  c.rule2_min_trailing_silence = 0.8f;
  c.rule3_min_utterance_length = 13;
  const SherpaOnnxOnlineRecognizer *rec = SherpaOnnxCreateOnlineRecognizer(&c);
  if (!rec) return 1;
  const SherpaOnnxOnlineStream *st = SherpaOnnxCreateOnlineStream(rec);
  puts("r");
  fflush(stdout);
  pthread_t th;
  fetch("corrector", "cohere-encoder.int8.onnx");
  if (pthread_create(&th, NULL, corrector, NULL)) return 1;
  int started = 0;

  static int16_t in[RATE / 10];
  static float pcm[RATE / 10];
  float *seg = NULL;
  int len = 0, cap = 0, n = 0, more = 1;
  char last[8192] = "";
  while (more) {
    size_t got = fread(in, 2, RATE / 10, stdin);
    if (got) {
      started = 1;
      if (len + (int)got > cap && !(seg = realloc(seg, (cap = cap * 2 + RATE * 4) * sizeof *seg))) return 1;
      for (size_t i = 0; i < got; i++) seg[len++] = pcm[i] = in[i] / 32768.f;
      SherpaOnnxOnlineStreamAcceptWaveform(st, RATE, pcm, got);
    } else {
      if (!started) _exit(0);
      more = 0;
      memset(pcm, 0, sizeof pcm); // lets the last word out
      for (int i = 0; i < 8; i++) SherpaOnnxOnlineStreamAcceptWaveform(st, RATE, pcm, RATE / 10);
      SherpaOnnxOnlineStreamInputFinished(st);
    }
    while (SherpaOnnxIsOnlineStreamReady(rec, st)) SherpaOnnxDecodeOnlineStream(rec, st);
    const SherpaOnnxOnlineRecognizerResult *r = SherpaOnnxGetOnlineStreamResult(rec, st);
    if (r && r->text && strncmp(r->text, last, sizeof last - 1)) {
      snprintf(last, sizeof last, "%s", r->text);
      say('p', n, last);
    }
    SherpaOnnxDestroyOnlineRecognizerResult(r);
    if (more && !SherpaOnnxOnlineStreamIsEndpoint(rec, st)) continue;
    // What follows the cut goes to the next sentence, for both models.
    int cut = !more ? len : last[0] ? quietest(seg, len) : len > RATE / 2 ? len - RATE / 2 : 0;
    int rest = len - cut;
    static float keep[RATE * 2];
    if (rest) memcpy(keep, seg + cut, rest * sizeof *keep);
    if (last[0]) {
      job *j = malloc(sizeof *j);
      if (!j) return 1;
      *j = (job){n++, cut, seg, NULL};
      pthread_mutex_lock(&mu);
      if (tail) tail->next = j; else head = j;
      tail = j;
      pthread_cond_signal(&cv);
      pthread_mutex_unlock(&mu);
      seg = NULL;
      cap = 0;
      last[0] = 0;
    }
    len = 0;
    if (!more) break;
    SherpaOnnxOnlineStreamReset(rec, st);
    if (!rest) continue;
    if (rest > cap && !(seg = realloc(seg, (cap = RATE * 4) * sizeof *seg))) return 1;
    memcpy(seg, keep, rest * sizeof *seg);
    len = rest;
    SherpaOnnxOnlineStreamAcceptWaveform(st, RATE, keep, rest);
  }
  pthread_mutex_lock(&mu);
  finished = 1;
  pthread_cond_signal(&cv);
  pthread_mutex_unlock(&mu);
  pthread_join(th, NULL);
  _exit(0);
}
