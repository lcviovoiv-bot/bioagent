// Drop-in aarch64 replacement for Intel GKL's libgkl_pairhmm.so and libgkl_utils.so.
//
// GATK 4.3 ships those two libraries only as x86 builds, so on aarch64 every HaplotypeCaller
// run silently falls back to the Java PairHMM. GATK still loads them through the JNI names
// below (and honours the USE_LIBRARY_PATH override), so providing the same symbols lets the
// vector PairHMM path run unmodified.
//
// The recurrence is the one in org.broadinstitute.hellbender.utils.pairhmm.LoglessPairHMM, with the
// transition and prior tables built exactly as PairHMMModel / QualityUtils / MathUtils build
// them, so results match the Java implementation to rounding error. Only the memory layout
// differs: two rolling rows instead of the full (R+1) x (H+1) matrices.

#include <jni.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <stdexcept>
#include <vector>

#ifdef _OPENMP
#include <omp.h>
#endif

namespace {

constexpr int kMaxQual = 254;
constexpr double kJacobianStep = 1.0e-4;
constexpr double kJacobianInvStep = 10000.0;
constexpr double kJacobianTolerance = 8.0;
constexpr int kJacobianSize = 80001;
constexpr double kTristate = 3.0;

double g_initial_condition;
double g_initial_condition_log10;
double g_qual_to_error[255];
double g_jacobian[kJacobianSize];
std::vector<double> g_match_to_match;  // triangular table, index (b*(b+1))/2 + a for a <= b
bool g_tables_ready = false;

// MathUtils.fastRound: (int)(x + 0.5) for non-negative x, which is all the table lookup passes in.
inline int fast_round(double x) { return static_cast<int>(x + 0.5); }

double approx_log10_sum_log10(double a, double b) {
  if (a > b) std::swap(a, b);
  // a <= b
  if (std::isinf(a) && a < 0) return b;
  const double diff = b - a;
  if (diff >= kJacobianTolerance) return b;
  return b + g_jacobian[fast_round(diff * kJacobianInvStep)];
}

inline double qual_to_error(int q) { return g_qual_to_error[q & 0xff]; }
inline double qual_to_prob(int q) { return 1.0 - qual_to_error(q); }

void build_tables() {
  if (g_tables_ready) return;
  g_initial_condition = std::pow(2.0, 1020.0);
  g_initial_condition_log10 = std::log10(g_initial_condition);
  for (int i = 0; i < 255; i++) g_qual_to_error[i] = std::pow(10.0, static_cast<double>(i) / -10.0);
  for (int i = 0; i < kJacobianSize; i++) g_jacobian[i] = std::log10(1.0 + std::pow(10.0, -static_cast<double>(i) * kJacobianStep));
  const double ln10 = std::log(10.0);
  const double inv_ln10 = 1.0 / ln10;
  g_match_to_match.assign(32640, 0.0);
  int offset = 0;
  for (int b = 0; b <= kMaxQual; b++) {
    for (int a = 0; a <= b; a++) {
      const double sum = approx_log10_sum_log10(-0.1 * b, -0.1 * a);
      const double log10v = std::log1p(-std::min(1.0, std::pow(10.0, sum))) * inv_ln10;
      g_match_to_match[offset + a] = std::pow(10.0, log10v);
    }
    offset += b + 1;
  }
  g_tables_ready = true;
}

double match_to_match(int q1, int q2) {
  const int lo = std::min(q1, q2);
  const int hi = std::max(q1, q2);
  if (hi > kMaxQual) {
    return 1.0 - std::pow(10.0, approx_log10_sum_log10(-0.1 * lo, -0.1 * hi));
  }
  return g_match_to_match[(hi * (hi + 1)) / 2 + lo];
}

struct Fields {
  jfieldID read_bases, read_quals, ins_gop, del_gop, gcp, hap_bases;
  bool use_double = true;
  int max_threads = 1;
  bool ready = false;
} g_fields;

struct Bytes {
  JNIEnv* env;
  jbyteArray arr;
  jbyte* ptr;
  jsize len;
  Bytes(JNIEnv* e, jobject holder, jfieldID f) : env(e) {
    arr = static_cast<jbyteArray>(env->GetObjectField(holder, f));
    if (!arr) {
      ptr = nullptr;
      len = 0;
      return;
    }
    len = env->GetArrayLength(arr);
    ptr = env->GetByteArrayElements(arr, nullptr);
  }
  ~Bytes() {
    if (arr && ptr) env->ReleaseByteArrayElements(arr, ptr, JNI_ABORT);
    if (arr) env->DeleteLocalRef(arr);
  }
  Bytes(const Bytes&) = delete;
  Bytes& operator=(const Bytes&) = delete;
};

struct Read {
  std::vector<uint8_t> bases, quals, ins, del, gcp;
};

void copy_read(JNIEnv* env, jobject holder, Read& out) {
  auto take = [&](jfieldID f, std::vector<uint8_t>& dst) {
    Bytes b(env, holder, f);
    if (!b.ptr) throw std::invalid_argument("null read array");
    dst.assign(reinterpret_cast<uint8_t*>(b.ptr), reinterpret_cast<uint8_t*>(b.ptr) + b.len);
  };
  take(g_fields.read_bases, out.bases);
  take(g_fields.read_quals, out.quals);
  take(g_fields.ins_gop, out.ins);
  take(g_fields.del_gop, out.del);
  take(g_fields.gcp, out.gcp);
  const size_t n = out.bases.size();
  if (out.quals.size() != n || out.ins.size() != n || out.del.size() != n || out.gcp.size() != n) {
    throw std::invalid_argument("read arrays differ in length");
  }
}

// log10 likelihood of one read given one haplotype, LoglessPairHMM recurrence on two rolling rows.
double read_vs_haplotype(const Read& r, const uint8_t* hap, int hlen, std::vector<double>& m_prev, std::vector<double>& i_prev,
                         std::vector<double>& d_prev, std::vector<double>& m_cur, std::vector<double>& i_cur,
                         std::vector<double>& d_cur) {
  const int rlen = static_cast<int>(r.bases.size());
  const int w = hlen + 1;
  const double init = g_initial_condition / static_cast<double>(hlen);
  std::fill(m_prev.begin(), m_prev.begin() + w, 0.0);
  std::fill(i_prev.begin(), i_prev.begin() + w, 0.0);
  std::fill(d_prev.begin(), d_prev.begin() + w, init);
  for (int i = 1; i <= rlen; i++) {
    const int idx = i - 1;
    const int base = r.bases[idx];
    const int q = r.quals[idx];
    const double t0 = match_to_match(r.ins[idx], r.del[idx]);
    const double t1 = qual_to_prob(r.gcp[idx]);
    const double t2 = qual_to_error(r.ins[idx]);
    const double t4 = qual_to_error(r.del[idx]);
    const double t3 = qual_to_error(r.gcp[idx]);
    const double t5 = t3;
    const double hit = qual_to_prob(q);
    const double miss = qual_to_error(q) / kTristate;
    m_cur[0] = 0.0;
    i_cur[0] = 0.0;
    d_cur[0] = 0.0;
    double m_left = 0.0;
    double d_left = 0.0;
    for (int j = 1; j <= hlen; j++) {
      const int hb = hap[j - 1];
      const double prior = (base == hb || base == 'N' || hb == 'N') ? hit : miss;
      const double m = prior * (m_prev[j - 1] * t0 + i_prev[j - 1] * t1 + d_prev[j - 1] * t1);
      const double ins = m_prev[j] * t2 + i_prev[j] * t3;
      const double del = m_left * t4 + d_left * t5;
      m_cur[j] = m;
      i_cur[j] = ins;
      d_cur[j] = del;
      m_left = m;
      d_left = del;
    }
    m_prev.swap(m_cur);
    i_prev.swap(i_cur);
    d_prev.swap(d_cur);
  }
  double sum = 0.0;
  for (int j = 1; j <= hlen; j++) sum += m_prev[j] + i_prev[j];
  return std::log10(sum) - g_initial_condition_log10;
}

}  // namespace

extern "C" {

JNIEXPORT void JNICALL Java_com_intel_gkl_pairhmm_IntelPairHmm_initNative(JNIEnv* env, jclass, jclass read_cls, jclass hap_cls,
                                                                         jboolean use_double, jint max_threads) {
  build_tables();
  g_fields.read_bases = env->GetFieldID(read_cls, "readBases", "[B");
  g_fields.read_quals = env->GetFieldID(read_cls, "readQuals", "[B");
  g_fields.ins_gop = env->GetFieldID(read_cls, "insertionGOP", "[B");
  g_fields.del_gop = env->GetFieldID(read_cls, "deletionGOP", "[B");
  g_fields.gcp = env->GetFieldID(read_cls, "overallGCP", "[B");
  g_fields.hap_bases = env->GetFieldID(hap_cls, "haplotypeBases", "[B");
  g_fields.use_double = use_double != JNI_FALSE;
  g_fields.max_threads = std::max(1, static_cast<int>(max_threads));
  g_fields.ready = g_fields.read_bases && g_fields.read_quals && g_fields.ins_gop && g_fields.del_gop && g_fields.gcp && g_fields.hap_bases;
  if (!g_fields.ready) {
    jclass ex = env->FindClass("java/lang/IllegalStateException");
    if (ex) env->ThrowNew(ex, "PairHMM field lookup failed");
  }
}

JNIEXPORT void JNICALL Java_com_intel_gkl_pairhmm_IntelPairHmm_computeLikelihoodsNative(JNIEnv* env, jobject, jobjectArray reads,
                                                                                       jobjectArray haps, jdoubleArray out) {
  if (!g_fields.ready || !reads || !haps || !out) {
    jclass ex = env->FindClass("java/lang/NullPointerException");
    if (ex) env->ThrowNew(ex, "PairHMM not initialised or null argument");
    return;
  }
  const jsize nr = env->GetArrayLength(reads);
  const jsize nh = env->GetArrayLength(haps);
  if (env->GetArrayLength(out) < nr * nh) {
    jclass ex = env->FindClass("java/lang/IllegalArgumentException");
    if (ex) env->ThrowNew(ex, "result array too small");
    return;
  }
  try {
    std::vector<Read> rd(nr);
    for (jsize i = 0; i < nr; i++) {
      jobject h = env->GetObjectArrayElement(reads, i);
      copy_read(env, h, rd[i]);
      env->DeleteLocalRef(h);
    }
    std::vector<std::vector<uint8_t>> hp(nh);
    int max_h = 0;
    for (jsize j = 0; j < nh; j++) {
      jobject h = env->GetObjectArrayElement(haps, j);
      Bytes b(env, h, g_fields.hap_bases);
      if (!b.ptr) throw std::invalid_argument("null haplotype array");
      hp[j].assign(reinterpret_cast<uint8_t*>(b.ptr), reinterpret_cast<uint8_t*>(b.ptr) + b.len);
      max_h = std::max<int>(max_h, b.len);
      env->DeleteLocalRef(h);
    }
    std::vector<double> result(static_cast<size_t>(nr) * nh);
    const int threads = g_fields.max_threads;
#ifdef _OPENMP
#pragma omp parallel num_threads(threads)
#endif
    {
      std::vector<double> a(max_h + 1), b(max_h + 1), c(max_h + 1), d(max_h + 1), e(max_h + 1), f(max_h + 1);
#ifdef _OPENMP
#pragma omp for schedule(dynamic, 4)
#endif
      for (jsize i = 0; i < nr; i++) {
        for (jsize j = 0; j < nh; j++) {
          result[static_cast<size_t>(i) * nh + j] =
              read_vs_haplotype(rd[i], hp[j].data(), static_cast<int>(hp[j].size()), a, b, c, d, e, f);
        }
      }
    }
    env->SetDoubleArrayRegion(out, 0, nr * nh, result.data());
  } catch (const std::exception& ex) {
    jclass cls = env->FindClass("java/lang/IllegalArgumentException");
    if (cls) env->ThrowNew(cls, ex.what());
  }
}

JNIEXPORT void JNICALL Java_com_intel_gkl_pairhmm_IntelPairHmm_doneNative(JNIEnv*, jobject) {}

// libgkl_utils: GATK asks these before choosing the vector PairHMM. They report the capability
// the replacement provides, not the host's x86 feature flags, which do not exist on aarch64.
JNIEXPORT jboolean JNICALL Java_com_intel_gkl_IntelGKLUtils_isAvxSupportedNative(JNIEnv*, jobject) { return JNI_TRUE; }
JNIEXPORT jboolean JNICALL Java_com_intel_gkl_IntelGKLUtils_isAvx2SupportedNative(JNIEnv*, jobject) { return JNI_TRUE; }
JNIEXPORT jboolean JNICALL Java_com_intel_gkl_IntelGKLUtils_isAvx512SupportedNative(JNIEnv*, jobject) { return JNI_FALSE; }
JNIEXPORT jboolean JNICALL Java_com_intel_gkl_IntelGKLUtils_getFlushToZeroNative(JNIEnv*, jobject) { return JNI_FALSE; }
JNIEXPORT void JNICALL Java_com_intel_gkl_IntelGKLUtils_setFlushToZeroNative(JNIEnv*, jobject, jboolean) {}
JNIEXPORT jint JNICALL Java_com_intel_gkl_IntelGKLUtils_getAvailableOmpThreadsNative(JNIEnv*, jobject) {
#ifdef _OPENMP
  return omp_get_max_threads();
#else
  return 1;
#endif
}

}  // extern "C"
