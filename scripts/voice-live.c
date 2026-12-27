// voice-live DIR: speech on stdin (16 kHz, mono, signed 16 bits), text on
// stdout while it is spoken. Two recognisers share the work: a small
// streaming one writes the words as they come, and each finished sentence is
// read again by a larger one, which corrects it.
//
//   r              ready: words can follow
//   p <n> <text>   sentence n so far
//   c <n> <text>   sentence n, corrected (no text: nothing better)
//
// Started ahead of time, it loads both models and waits for sound. The large
// weights are mapped, not copied: what waits is about 250 MB.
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
  c.model_config.transducer.encoder = file("model", "encoder.int8.onnx");
  c.model_config.transducer.decoder = file("model", "decoder.int8.onnx");
  c.model_config.transducer.joiner = file("model", "joiner.int8.onnx");
  c.model_config.tokens = file("model", "tokens.txt");
  c.model_config.model_type = "nemo_transducer";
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
  c.rule2_min_trailing_silence = 0.7f;
  c.rule3_min_utterance_length = 18;
  const SherpaOnnxOnlineRecognizer *rec = SherpaOnnxCreateOnlineRecognizer(&c);
  if (!rec) return 1;
  const SherpaOnnxOnlineStream *st = SherpaOnnxCreateOnlineStream(rec);
  puts("r");
  fflush(stdout);
  pthread_t th;
  fetch("model", "encoder.int8.weights");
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
      if (!started) fetch("model", "encoder.int8.weights"); // maybe dropped while waiting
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
    if (last[0]) {
      job *j = malloc(sizeof *j);
      if (!j) return 1;
      *j = (job){n++, len, seg, NULL};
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
    if (more) SherpaOnnxOnlineStreamReset(rec, st);
  }
  pthread_mutex_lock(&mu);
  finished = 1;
  pthread_cond_signal(&cv);
  pthread_mutex_unlock(&mu);
  pthread_join(th, NULL);
  _exit(0);
}
